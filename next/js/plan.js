/* The Week side of the plan: people, shifts, to-dos, projects, notes, children.
 *
 * makePlan(items) wraps the household's items (id → doc, the same documents
 * the current app saves) and answers questions about them. It never changes
 * anything. The rules are carried over from ../../app.js, and test.mjs checks
 * the two give the same answers on the same data. */
import { addDays, mondayOf, todayISO, toMin, weekdayOf } from "./dates.js";

export const MAX_MEMBERS = 6;
const COLORS = 6;
export const LONG_SHIFT_H = 8.5;            // hours of day shifts that make a heavy day
const EARLY_START_MIN = 8*60;        // a start before 8 am tomorrow means an early night
/* Shifts and care jobs saved before households had people lists carry no owner.
   They have always belonged to the second person. */
const UNOWNED = "lindsay";

export const AREAS = {
  shop:"Shop & furniture", house:"Around the house", cleaning:"Cleaning & tidying",
  kitchen:"Kitchen", laundry:"Laundry & clothes", yard:"Yard & outdoor",
  garage:"Garage & organizing", paint:"Painting & home", selling:"Selling & listing",
  organizing:"Organizing", plants:"Plants", pets:"Pets",
  errands:"Errands & admin", personal:"Personal", other:"Other",
};

export const cleanName = s => String(s||"").replace(/[<>&]/g,"").trim().slice(0,20);
const byOrder = (a,b) => (a.order||0)-(b.order||0);
const byStart = (a,b) => (a.start||"99:99").localeCompare(b.start||"99:99");

function hash(s){ let h=2166136261>>>0; for(const c of String(s)){ h^=c.charCodeAt(0); h=Math.imul(h,16777619); } return h>>>0; }
function rng(seed){ let a=seed>>>0; return () => { a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }

const share = p => p.steps.length ? p.done/p.steps.length : 0;
const PROJECT_SORTS = {
  smart:(a,b) => (a.finished-b.finished) || (a.finished ? 0 : (a.next||"9999").localeCompare(b.next||"9999")),
  progress:(a,b) => share(a)-share(b),
  name:(a,b) => (a.title||"Untitled").localeCompare(b.title||"Untitled", undefined, { sensitivity:"base" }),
  recent:(a,b) => (b.ts||0)-(a.ts||0),
};

/* A night: crosses midnight or ends 11 pm or later. With no end time, a start
   from 2 pm reads as one. */
export function isNightShift(s){
  if(!s || !s.start) return false;
  const start = toMin(s.start);
  if(!s.end) return start >= 14*60;
  const end = toMin(s.end);
  return end <= start || end >= 23*60;
}
/* no end time counts as a full eight hours */
export function shiftHours(s){
  if(!s.start || !s.end) return 8;
  const start = toMin(s.start); let end = toMin(s.end);
  if(end <= start) end += 24*60;
  return (end-start)/60;
}

export function makePlan(items){
  const all = Object.values(items);
  const get = id => { const d = items[id]; return d && !d._gone ? d : null; };
  const ofKind = kind => all.filter(t => t.kind===kind && !t._gone);
  const doneThisWeek = (prefix, id, iso) => !!items[prefix+":"+id+":"+mondayOf(iso)];

  /* ---- people ---- */
  const members = (() => {
    const doc = items["meta:members"];
    if(doc && Array.isArray(doc.list)){
      const seen = new Set(), out = [];
      doc.list.forEach(m => {
        const id = String((m && m.id) || "").toLowerCase();
        if(!/^[a-z][a-z0-9]*$/.test(id) || id==="both" || seen.has(id)) return;
        seen.add(id);
        out.push({ id, name: cleanName(m.name) || "Person "+(out.length+1),
          color: Number.isInteger(m.color) && m.color>=0 && m.color<COLORS ? m.color : out.length%COLORS });
      });
      if(out.length >= 2) return out.slice(0, MAX_MEMBERS);
    }
    const names = items["meta:names"] || {};
    return [
      { id:"ben",     name: cleanName(names.ben)     || "Ben",     color:0 },
      { id:"lindsay", name: cleanName(names.lindsay) || "Lindsay", color:1 },
    ];
  })();
  /* the family the app was first made for: some defaults are their habits */
  const original = !(items["meta:names"] && items["meta:names"].noteLabel==="Notes");
  const member = id => members.find(m => m.id===id) || null;
  const everyone = members.length>2 ? "Everyone" : "Both";
  const whoOf = w => member(w) ? w : "both";       // a removed person's jobs read as shared
  const nameOf = w => { const m = member(w); return m ? m.name : everyone; };

  /* ---- shifts and appointments ---- */
  const occursOn = (t, iso) => t.repeat ? weekdayOf(iso)===weekdayOf(t.date) : t.date===iso;
  const shiftWho = s => s.who || UNOWNED;
  const shiftsOn = (iso, who) => ofKind("shift")
    .filter(s => occursOn(s, iso) && !(s.repeat && doneThisWeek("shiftskip", s.id, iso)) && (!who || shiftWho(s)===who))
    .sort(byStart);
  const skipped = (s, iso) => !!s.repeat && doneThisWeek("shiftskip", s.id, iso);
  const skippedOn = iso => ofKind("shift").filter(s => occursOn(s, iso) && skipped(s, iso)).sort(byStart);
  /* everything someone has coming: weekly shifts by weekday, then dated ones */
  const shiftsOf = who => { const mine = ofKind("shift").filter(s => shiftWho(s)===who); return {
    weekly: mine.filter(s => s.repeat).sort((a,b) => weekdayOf(a.date)-weekdayOf(b.date) || byStart(a,b)),
    dated: mine.filter(s => !s.repeat && s.date>=todayISO()).sort((a,b) => a.date.localeCompare(b.date) || byStart(a,b)) }; };
  const apptsOn = iso => ofKind("appt").filter(a => occursOn(a, iso))
    .sort((a,b) => (a.time||"99:99").localeCompare(b.time||"99:99"));
  const comingUp = (from, days=14) => Array.from({ length:days }, (_,i) => addDays(from, i+1)).flatMap(iso => apptsOn(iso).filter(a => !a.repeat && !apptDone(a, iso)).map(appt => ({ iso, appt })));
  const apptDone = (a, iso) => a.repeat ? doneThisWeek("adone", a.id, iso) : !!a.done;

  /* ---- what a day is like for one person ---- */
  const rules = mid => get("rules:"+mid);
  const heavyFrom = mid => { const r = rules(mid); return r && typeof r.longDay==="number" && r.longDay>0 ? r.longDay : LONG_SHIFT_H; };
  function dayFor(mid, iso){
    const shifts = shiftsOn(iso, mid);
    const afterNight = shiftsOn(addDays(iso,-1), mid).some(isNightShift);
    const night = shifts.some(isNightShift);
    const dayHours = shifts.filter(s => !isNightShift(s)).reduce((n,s) => n+shiftHours(s), 0);
    const early = shiftsOn(addDays(iso,1), mid).filter(s => s.start && toMin(s.start)<EARLY_START_MIN)[0] || null;
    const heavy = dayHours >= heavyFrom(mid);
    const level = afterNight && shifts.length ? "lightest"
      : afterNight || night || heavy ? "light"
      : early ? "early night"
      : shifts.length ? "moderate" : "";
    return { shifts, afterNight, night, heavy, early, level,
      situation: afterNight ? "recovery" : night ? "night" : shifts.length ? "day" : "free" };
  }
  /* the spare-time row ("Furniture"): a note typed on the day wins, then the
     family's own wording, then hours worked out from the shifts */
  function spareTime(mid, iso){
    const names = items["meta:names"], r = rules(mid);
    const label = (r && cleanName(r.rowLabel)) || (names && names.noteLabel) || "Furniture";
    const typed = get("info:"+weekdayOf(iso)+":furniture"+(mid===UNOWNED ? "" : ":"+mid));
    if(typed && typed.text) return { label, text:typed.text, auto:false };
    if(!r) return null;
    const day = dayFor(mid, iso);
    const custom = (r[day.situation]||"").trim();
    if(custom) return { label, text:custom, auto:true };
    const free = typeof r.freeHours==="number" && r.freeHours>0 ? r.freeHours : 4;
    const hours = n => "~"+n+" hr"+(n===1?"":"s");
    let text = hours(free);
    if(day.situation==="recovery") text = "Rest — recovery";
    else if(day.situation==="night") text = "Rest before work";
    else if(day.situation==="day"){
      const worked = day.shifts.reduce((n,s) => n+shiftHours(s), 0);
      text = worked>=heavyFrom(mid) ? "Rest — long day"
        : worked<5 ? hours(Math.max(1, Math.round(free/2))) : hours(1)+" (evening)";
    }
    return { label, text, auto:true };
  }
  const dayNote = (mid, iso) => {
    const w = weekdayOf(iso), d = get(mid===UNOWNED ? "info:"+w+":headline" : "info:"+w+":note:"+mid);
    return d ? d.text||"" : "";
  };
  const careFor = (mid, iso) => templates("care", weekdayOf(iso)).filter(c => (c.mid||UNOWNED)===mid);

  /* ---- to-dos, cleaning and routines ---- */
  const templates = (sec, scope) => ofKind("tpl").filter(t => t.sec===sec && t.scope===scope).sort(byOrder);
  const ticked = (id, iso) => !!items["k:"+mondayOf(iso)+":"+weekdayOf(iso)+":"+id];
  const todoDone = (t, iso) => t.repeat ? doneThisWeek("tdone", t.id, iso) : !!t.done;
  const todosOn = iso => ofKind("todo")
    .filter(t => t.repeat ? t.day===weekdayOf(iso) : t.weekKey===mondayOf(iso) && t.day===weekdayOf(iso))
    .sort((a,b) => (todoDone(a,iso)-todoDone(b,iso)) || byOrder(a,b));
  const list = () => ofKind("todo").filter(t => !t.weekKey && !t.repeat)
    .sort((a,b) => (!!a.done-!!b.done) || byOrder(a,b));

  /* ---- projects ---- */
  const steps = pid => ofKind("pstep").filter(s => s.projectId===pid).sort(byOrder);
  /* an unfinished step whose day has passed drifts to today, never overdue */
  const stepDay = s => !s.schedISO ? null : (!s.done && s.schedISO<todayISO() ? todayISO() : s.schedISO);
  const stepsOn = iso => ofKind("pstep").filter(s => stepDay(s)===iso).sort(byOrder);
  const stepWho = s => { const p = items[s.projectId]; return whoOf(s.who || (p && p.who)); };
  function projects(sort="smart"){
    return ofKind("project").filter(p => !p.archived).sort(byOrder).map(p => {
      const all = steps(p.id), done = all.filter(s => s.done).length;
      const next = all.filter(s => !s.done && s.schedISO).map(stepDay).sort()[0] || null;
      return { ...p, steps:all, done, next, finished: all.length>0 && done===all.length };
    }).sort((a,b) => PROJECT_SORTS[sort](a,b) || byOrder(a,b));
  }

  /* placed by Plan my week, so it can be undone */
  const autoPlanned = () => all.filter(t => !t._gone && !t.done && t.autoPlanned && (t.kind==="pstep" ? t.schedISO : t.kind==="todo" && t.weekKey));
  const unplanned = () => [...ofKind("pstep").filter(s => !s.done && !s.schedISO).sort(byOrder), ...list().filter(t => !t.done)];

  /* ---- notes ---- */
  const seenBy = n => !n.seenBy ? {} : typeof n.seenBy.who==="string" ? { [n.seenBy.who]:n.seenBy.ts||0 } : n.seenBy;
  const notes = () => ofKind("note").sort((a,b) => b.ts-a.ts);
  const unread = me => notes().filter(n => n.by!==me && !seenBy(n)[me]).length;

  /* ---- children ---- */
  /* The tab's name. Families started in Mk 2 choose it; the first family's is Sam. */
  const childName = (() => {
    const doc = get("meta:child");
    if(doc) return cleanName(doc.name);
    return original ? "Sam" : ofKind("toyset").length || ofKind("samplan").length ? "Kids" : "";
  })();
  const toyBoxes = () => ofKind("toyset").sort(byOrder);
  /* Which box comes out each day. The shuffle is worked out from the week, so
     every phone (and the current app) lands on the same answer. */
  function boxesForWeek(monday){
    const ids = toyBoxes().map(b => b.id);
    if(!ids.length) return [];
    const doc = get("meta:samboxes");
    const start = hash(monday)%ids.length;
    const week = Array.from({ length:7 }, (_,i) => ids[(i+start)%ids.length]);
    const random = rng((hash(monday)^Math.imul(((doc&&doc.offset)||0)+1, 2654435761))>>>0);
    for(let i=6; i>0; i--){ const j = Math.floor(random()*(i+1)); [week[i],week[j]] = [week[j],week[i]]; }
    if(doc && doc.ow===monday && doc.ovr) Object.entries(doc.ovr).forEach(([day,id]) => {
      if(+day>=0 && +day<7 && get(id) && items[id].kind==="toyset") week[+day] = id;
    });
    return week.map(id => items[id]);
  }
  const childDay = iso => {
    const p = get("samplan:"+weekdayOf(iso)) || {};
    return { am:p.am||"", pm:p.pm||"", box:boxesForWeek(mondayOf(iso))[weekdayOf(iso)] || null };
  };

  return { items, get, members, member, original, everyone, whoOf, nameOf, shiftWho, shiftsOn, skipped, skippedOn, shiftsOf, apptsOn, apptDone, comingUp, dayFor, spareTime,
    dayNote, careFor, templates, ticked, todoDone, todosOn, list, projects, steps, stepDay, stepsOn, stepWho, autoPlanned, unplanned, rules,
    notes, seenBy, unread, childName, toyBoxes, boxesForWeek, childDay };
}
