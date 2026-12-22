/* Our Week — reminder sender.
 *
 * Runs on a schedule (GitHub Actions cron, see .github/workflows/reminders.yml),
 * reads each household's shifts, appointments and food dates from Firestore, works out which
 * reminders are due right now, and pushes them to every phone that turned
 * reminders on. Serves one household (HOUSEHOLD_CODE) or several
 * (HOUSEHOLD_CODES, comma-separated). Free: no server to run, no card.
 * Full setup in REMINDERS-SETUP.md.
 *
 * GitHub starts "every 15 minutes" jobs hours apart, so a run can't rely on the
 * next one being on time. If a reminder is coming up in the next few hours, the
 * run stays up and sends it on the minute; if nothing is coming up it ends.
 *
 * All the date logic lives in the pure `dueReminders()` / `nextFireMs()`
 * functions so it can be unit-tested offline (node test.js) with no network.
 */
const webpush = require("web-push");

const CFG = {
  projectId: process.env.FIREBASE_PROJECT_ID,
  apiKey: process.env.FIREBASE_API_KEY,
  // One code (HOUSEHOLD_CODE) or a comma-separated list (HOUSEHOLD_CODES) —
  // every listed household gets its own reminders. Codes are secrets: they
  // are never printed in logs (this repo's Action logs are public).
  households: String(process.env.HOUSEHOLD_CODES || process.env.HOUSEHOLD_CODE || "")
    .split(/[,\s]+/).map((s) => s.trim()).filter(Boolean),
  tz: process.env.TIMEZONE || "America/Edmonton",
  vapidPublic: process.env.VAPID_PUBLIC_KEY,
  vapidPrivate: process.env.VAPID_PRIVATE_KEY,
  vapidSubject: process.env.VAPID_SUBJECT || "mailto:nobody@example.com",
  shiftLeadMin: Number(process.env.SHIFT_LEAD_MIN || 60),   // remind this long before a shift starts
  apptMorningHour: Number(process.env.APPT_MORNING_HOUR || 8),
  apptDayBeforeHour: Number(process.env.APPT_DAYBEFORE_HOUR || 18),
  foodHour: Number(process.env.FOOD_HOUR || 9),             // when to mention food that needs using up
  lateHour: Number(process.env.LATE_HOUR || 12),            // when to tell the others that someone works late
  maxAgeMin: Number(process.env.MAX_AGE_MIN || 180),         // don't fire reminders older than this (missed runs)
  maxWaitMin: Number(process.env.MAX_WAIT_MIN || 0),         // stay up this long for upcoming reminders (0 = check once and exit)
  refreshMin: Number(process.env.REFRESH_MIN || 30),         // while waiting, re-read the plan at least this often
};

/* ------------------------- timezone helpers ------------------------ */
function partsInTZ(ms, tz) {
  const dtf = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p = {};
  for (const part of dtf.formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = part.value;
  return p; // {year,month,day,hour,minute,second} as strings
}
// epoch ms for a wall-clock time (y, mo 1-12, d, h, mi) interpreted in tz
function wallToMs(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0);
  const p = partsInTZ(guess, tz);
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return guess - (asUTC - guess);
}
function localDateStr(ms, tz) { const p = partsInTZ(ms, tz); return `${p.year}-${p.month}-${p.day}`; }
function addDaysISO(iso, n) { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function weekdayMon0(iso) { return (new Date(iso + "T00:00:00Z").getUTCDay() + 6) % 7; }
function mondayISO(iso) { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - weekdayMon0(iso)); return d.toISOString().slice(0, 10); }

/* ---------------- pure logic: what's due right now ----------------- */
// Each household names its own people (meta:members, or the older
// meta:names pair). Falls back to the original defaults so reminders
// never say the wrong family's names.
function memberNames(items) {
  const map = {};
  let count = 0;
  const md = items.find((t) => (t._id || t.id) === "meta:members");
  if (md && Array.isArray(md.list)) {
    md.list.forEach((m) => { if (m && m.id && m.name) { map[m.id] = String(m.name); count++; } });
  }
  if (!count) {
    const n = items.find((t) => (t._id || t.id) === "meta:names") || {};
    map.ben = n.ben || "Ben"; map.lindsay = n.lindsay || "Lindsay"; count = 2;
  }
  map.both = count > 2 ? "Everyone" : "Both";
  return map;
}
// Each household lives in its own timezone: the app saves the phone's
// zone as a meta:tz doc, and reminders fire on THAT clock. Falls back
// to the workflow's TIMEZONE setting for households that predate it.
function householdTz(items, fallback) {
  const d = items.find((t) => (t._id || t.id) === "meta:tz");
  if (d && d.tz) {
    try { new Intl.DateTimeFormat("en-CA", { timeZone: d.tz }); return d.tz; }
    catch (e) { /* unknown zone name — use the fallback */ }
  }
  return fallback;
}
// items: array of plain objects (kind, ...). now: epoch ms.
// returns every reminder whose fire-time is in the window [now-maxAge, now];
// the caller filters out ones already sent. Pure — no network, no clock reads.
// kitchen (optional) is the household's Kitchen document, for food dates.
function dueReminders(now, items, cfg, kitchen) {
  return remindersWhere(now, items, cfg, (fireMs) => fireMs <= now && (now - fireMs) < cfg.maxAgeMin * 60000, kitchen);
}
// The earliest reminder still to come before untilMs (epoch ms), or null.
// Only looks as far as tomorrow's shifts and appointments, so keep it to hours.
// wanted (optional) leaves out reminders no phone asked for.
function nextFireMs(now, items, cfg, untilMs, kitchen, wanted = () => true) {
  const ahead = remindersWhere(now, items, cfg, (fireMs) => fireMs > now && fireMs <= untilMs, kitchen).filter(wanted);
  return ahead.length ? Math.min(...ahead.map((r) => r.fireMs)) : null;
}
// A phone picks what it hears about in Mk 2's Settings (prefs). One signed up in
// the current app has no prefs and gets shifts and appointments, as always.
function wants(sub, r) {
  if (r.kind === "late" && (!sub.who || sub.who === r.who)) return false;   // the one working already knows
  return sub.prefs ? !!sub.prefs[r.kind] : r.kind === "shifts" || r.kind === "appts";
}
// Works into the night: past midnight, or until 11 pm or later. With no end
// time, a start from 2 pm counts. Same rule as the app's.
function worksLate(s) {
  const min = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + (m || 0); };
  if (!s.end) return min(s.start) >= 14 * 60;
  return min(s.end) <= min(s.start) || min(s.end) >= 23 * 60;
}
function listOf(names) { return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1]; }
function remindersWhere(now, items, cfg, within, kitchen) {
  const tz = householdTz(items, cfg.tz);
  const names = memberNames(items);
  const out = [];
  const has = (id) => items.some((t) => t._id === id || t.id === id);
  const skipKey = (shiftId, iso) => "shiftskip:" + shiftId + ":" + mondayISO(iso);
  const adoneKey = (apptId, iso) => "adone:" + apptId + ":" + mondayISO(iso);

  // candidate local dates: yesterday / today / tomorrow (covers lead times + missed runs)
  const today = localDateStr(now, tz);
  const dates = [addDaysISO(today, -1), today, addDaysISO(today, 1)];
  const at = (D, hour) => wallToMs(+D.slice(0, 4), +D.slice(5, 7), +D.slice(8, 10), hour, 0, tz);

  for (const t of items) {
    if (t._gone) continue;

    if (t.kind === "shift" && t.start) {
      for (const D of dates) {
        const occurs = t.repeat ? weekdayMon0(D) === weekdayMon0(t.date) : t.date === D;
        if (!occurs) continue;
        if (t.repeat && has(skipKey(t._id || t.id, D))) continue;      // skipped that week
        const [h, m] = String(t.start).split(":").map(Number);
        const startMs = wallToMs(+D.slice(0, 4), +D.slice(5, 7), +D.slice(8, 10), h, m, tz);
        const fireMs = startMs - cfg.shiftLeadMin * 60000;
        const key = "shift:" + (t._id || t.id) + ":" + D;
        if (within(fireMs)) {
          const label = t.label ? " (" + t.label + ")" : "";
          // shifts saved before people-lists carried no owner — they were
          // always the original household's second slot ("lindsay")
          const owner = names[t.who || "lindsay"];
          out.push({ kind: "shifts", page: "today", key, fireMs, title: (owner ? owner + "'s shift" : "Work shift") + label, body: "Starts at " + fmt12(t.start) + " — heads up." });
        }
        const lateMs = at(D, cfg.lateHour ?? 12);
        if (names[t.who || "lindsay"] && worksLate(t) && within(lateMs)) out.push({ kind: "late", who: t.who || "lindsay", page: "today", key: "late:" + (t._id || t.id) + ":" + D, fireMs: lateMs,
          title: names[t.who || "lindsay"] + " works late today", body: "From " + fmt12(t.start) + (t.end ? " to " + fmt12(t.end) : "") + ", so the evening is yours to run." });
      }
    }

    if (t.kind === "appt" && t.remind && t.remind !== "none") {
      for (const D of dates) {
        const occurs = t.repeat ? weekdayMon0(D) === weekdayMon0(t.date) : t.date === D;
        if (!occurs) continue;
        if (t.repeat ? has(adoneKey(t._id || t.id, D)) : t.done) continue;   // already ticked off
        const who = names[t.who] || names.both;
        const timeStr = t.time ? " at " + fmt12(t.time) : "";
        if (t.remind === "morning") {
          const fireMs = wallToMs(+D.slice(0, 4), +D.slice(5, 7), +D.slice(8, 10), cfg.apptMorningHour, 0, tz);
          const key = "appt:" + (t._id || t.id) + ":" + D + ":morning";
          if (within(fireMs)) out.push({ kind: "appts", page: "today", key, fireMs, title: "Today: " + (t.title || "Appointment"), body: who + timeStr + "." });
        } else if (t.remind === "dayBefore") {
          const day = addDaysISO(D, -1);
          const fireMs = wallToMs(+day.slice(0, 4), +day.slice(5, 7), +day.slice(8, 10), cfg.apptDayBeforeHour, 0, tz);
          const key = "appt:" + (t._id || t.id) + ":" + D + ":dayBefore";
          if (within(fireMs)) out.push({ kind: "appts", page: "today", key, fireMs, title: "Tomorrow: " + (t.title || "Appointment"), body: who + timeStr + "." });
        }
      }
    }
  }
  // one message a day about food: what reaches its lead time or its date
  const lead = kitchen && Number(kitchen.notifyLead) > 0 ? Math.round(Number(kitchen.notifyLead)) : 2;
  const dated = ((kitchen && kitchen.pantry) || []).filter((p) => p && !p.deleted && p.name && Number(p.expiresAt) > 0 && Number(p.qty) !== 0)
    .map((p) => ({ name: String(p.name), day: localDateStr(Number(p.expiresAt), tz) }));
  for (const D of dates) {
    const last = dated.filter((p) => p.day === D).map((p) => p.name), soon = dated.filter((p) => addDaysISO(p.day, -lead) === D).map((p) => p.name);
    const fireMs = at(D, cfg.foodHour ?? 9);
    if (!(last.length || soon.length) || !within(fireMs)) continue;
    out.push({ kind: "food", page: "pantry", key: "food:" + D, fireMs, title: last.length ? "Use today: " + listOf(last) : "Use soon: " + listOf(soon),
      body: last.length && soon.length ? "Soon after: " + listOf(soon) + "." : last.length ? "Last day." : "Good for " + lead + (lead === 1 ? " more day." : " more days.") });
  }
  return out;
}
function fmt12(hhmm) {
  let [h, m] = String(hhmm).split(":").map(Number);
  const ap = h < 12 ? "AM" : "PM"; h = h % 12; if (h === 0) h = 12;
  return h + ":" + String(m).padStart(2, "0") + " " + ap;
}

/* ---------------------- Firestore REST access --------------------- */
const BASE = () => `https://firestore.googleapis.com/v1/projects/${CFG.projectId}/databases/(default)/documents`;
function fval(v) {
  if (v == null) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return v.timestampValue;
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, fval(x)]));
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fval);
  return null;
}
function docToObj(doc) {
  const o = { _id: doc.name.split("/").pop() };
  for (const [k, v] of Object.entries(doc.fields || {})) o[k] = fval(v);
  return o;
}
async function listCollection(hh, coll) {
  const out = [];
  let pageToken = "";
  do {
    const url = `${BASE()}/households/${hh}/${coll}?key=${CFG.apiKey}&pageSize=300` + (pageToken ? `&pageToken=${pageToken}` : "");
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Firestore ${coll} read failed: ${res.status} ${await res.text()}`);
    const j = await res.json();
    (j.documents || []).forEach((d) => out.push(docToObj(d)));
    pageToken = j.nextPageToken || "";
  } while (pageToken);
  return out;
}
// The Kitchen's half of the plan. It tidies the code it's given, so it can sit
// under a slightly different spelling.
async function readKitchen(hh) {
  for (const code of new Set([hh, hh.toLowerCase()])) {
    const res = await fetch(`${BASE()}/households/${code}?key=${CFG.apiKey}`);
    if (res.ok) return docToObj(await res.json());
    if (res.status !== 404) throw new Error(`Firestore kitchen read failed: ${res.status}`);
  }
  return null;
}
async function markSent(hh, key, whenMs) {
  const id = key.replace(/[^A-Za-z0-9_.-]/g, "_");
  const url = `${BASE()}/households/${hh}/sent/${id}?key=${CFG.apiKey}`;
  await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { ts: { integerValue: String(whenMs) } } }) });
}

/* ------------------------------ main ------------------------------ */
// Sends whatever is due, then returns when this household next needs a look
// (epoch ms), or null if nothing is coming up before untilMs.
// alreadySent remembers this run's sends, so a failed markSent can't repeat one.
async function runHousehold(hh, label, untilMs, alreadySent) {
  const now = Date.now();
  const [items, subs, sentDocs] = await Promise.all([listCollection(hh, "items"), listCollection(hh, "push"), listCollection(hh, "sent")]);
  const sentIds = new Set(sentDocs.map((d) => d._id));   // ids are the sanitised reminder keys
  const isSent = (key) => alreadySent.has(key) || sentIds.has(key.replace(/[^A-Za-z0-9_.-]/g, "_"));

  const wanted = (r) => subs.some((s) => wants(s, r));
  // food dates are extra: if they can't be read, the rest still goes out
  const kitchen = subs.some((s) => s.prefs && s.prefs.food) ? await readKitchen(hh).catch((e) => { console.error(`[${label}]`, e.message); return null; }) : null;
  const due = dueReminders(now, items, CFG, kitchen).filter(wanted);
  const fresh = due.filter((r) => !isSent(r.key));

  console.log(`[${label}] ${items.length} items, ${subs.length} subscriptions, ${due.length} due, ${fresh.length} to send`);
  if (!subs.length) { console.log(`[${label}] No phones subscribed yet — nothing to send.`); return null; }

  for (const r of fresh) {
    const payload = JSON.stringify({ title: r.title, body: r.body, tag: r.key, url: "./", page: r.page });
    const phones = subs.filter((s) => wants(s, r));
    let ok = 0;
    for (const s of phones) {
      const sub = { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } };
      try { await webpush.sendNotification(sub, payload); ok++; }
      catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) {
          // subscription gone (app deleted / permission revoked) — clean it up
          await fetch(`${BASE()}/households/${hh}/push/${s._id}?key=${CFG.apiKey}`, { method: "DELETE" }).catch(() => {});
        } else console.error(`[${label}] push failed:`, e.statusCode || e.message);
      }
    }
    alreadySent.add(r.key);
    await markSent(hh, r.key, now);
    console.log(`[${label}] sent "${r.title}" to ${ok}/${phones.length} phones`);
  }
  return nextFireMs(now, items, CFG, untilMs, kitchen, wanted);
}
async function main() {
  const missing = ["projectId", "apiKey", "vapidPublic", "vapidPrivate"].filter((k) => !CFG[k]);
  if (!CFG.households.length) missing.push("HOUSEHOLD_CODES (or HOUSEHOLD_CODE)");
  if (missing.length) { console.error("Missing config:", missing.join(", ")); process.exit(1); }
  webpush.setVapidDetails(CFG.vapidSubject, CFG.vapidPublic, CFG.vapidPrivate);

  // Each family gets its own check; one family's hiccup never blocks another's
  // reminders. Codes stay out of the logs — households are numbered instead.
  const untilMs = Date.now() + CFG.maxWaitMin * 60000;
  const sent = CFG.households.map(() => new Set());
  const failed = new Set();
  for (;;) {
    let next = null;
    for (let i = 0; i < CFG.households.length; i++) {
      const label = `household ${i + 1}/${CFG.households.length}`;
      let at;
      try { at = await runHousehold(CFG.households[i], label, untilMs, sent[i]); failed.delete(i); }
      catch (e) {
        console.error(`[${label}]`, e.message || e);
        failed.add(i);
        at = Date.now() + 5 * 60000;   // likely a blip — try again shortly
      }
      if (at != null && (next == null || at < next)) next = at;
    }
    if (next == null || next > untilMs) break;
    // wake for the next reminder, or sooner to pick up edits to the plan
    const wake = Math.min(next + 1000, Date.now() + CFG.refreshMin * 60000);
    console.log(`Next check at ${new Date(wake).toISOString()}`);
    await new Promise((r) => setTimeout(r, Math.max(1000, wake - Date.now())));
  }
  if (failed.size) process.exit(1);   // red run = something needs a look
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { dueReminders, nextFireMs, wants, memberNames, householdTz, wallToMs, localDateStr, weekdayMon0, mondayISO, fmt12 };
