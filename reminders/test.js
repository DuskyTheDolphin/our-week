/* Offline unit tests for the reminder due-logic. Run:  node test.js  */
const { dueReminders, nextFireMs, wants, wallToMs } = require("./sender.js");

const cfg = { tz: "America/Edmonton", shiftLeadMin: 60, apptMorningHour: 8, apptDayBeforeHour: 18, maxAgeMin: 180 };
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log("ok   -", name); } else { fail++; console.log("FAIL -", name); } };

// a wall-clock instant in the household's timezone
const on = (y, mo, d) => (h, mi) => wallToMs(y, mo, d, h, mi, cfg.tz);

/* --- one-off shift 5:30pm on Mon 2026-07-13, remind 60 min before (4:30pm) --- */
const at13 = on(2026, 7, 13);
const shift = { _id: "shift:x", kind: "shift", start: "17:30", date: "2026-07-13", repeat: false };
ok("shift due just after fire (4:35pm)",  dueReminders(at13(16, 35), [shift], cfg).some(r => r.title.includes("shift")));
ok("shift NOT due before fire (4:00pm)",  !dueReminders(at13(16, 0), [shift], cfg).length);
ok("shift NOT due hours later (8:00pm)",  !dueReminders(at13(20, 0), [shift], cfg).length);
ok("shift body shows the start time",     (dueReminders(at13(16, 35), [shift], cfg)[0] || {}).body.includes("5:30 PM"));

/* --- repeating Monday shift + skip-this-week --- */
const rep  = { _id: "shift:reg:mon", kind: "shift", start: "17:30", date: "2026-07-06", repeat: true };
const skip = { _id: "shiftskip:shift:reg:mon:2026-07-13", kind: "shiftskip" };
ok("repeating shift fires on a matching Monday", dueReminders(at13(16, 35), [rep], cfg).length === 1);
ok("skip-this-week suppresses it",               dueReminders(at13(16, 35), [rep, skip], cfg).length === 0);

/* --- appointment reminders --- */
const appt = { _id: "appt:1", kind: "appt", title: "Dentist", who: "lindsay", time: "14:30", date: "2026-07-13", remind: "morning" };
ok("appt 'morning' due at 8:10am",   dueReminders(at13(8, 10), [appt], cfg).some(r => r.title.startsWith("Today")));
ok("appt 'morning' not due at 7am",  !dueReminders(at13(7, 0), [appt], cfg).length);
ok("done appt is suppressed",        !dueReminders(at13(8, 10), [{ ...appt, done: true }], cfg).length);

const gym = { _id: "appt:2", kind: "appt", title: "Sam gymnastics", who: "both", time: "10:30", date: "2026-07-13", remind: "dayBefore" };
ok("appt 'dayBefore' due 6:05pm the day before", dueReminders(on(2026, 7, 12)(18, 5), [gym], cfg).some(r => r.title.startsWith("Tomorrow")));

/* --- reminders without a time / no remind set --- */
ok("shift without a start time is ignored", !dueReminders(at13(16, 35), [{ _id: "s", kind: "shift", date: "2026-07-13" }], cfg).length);
ok("appt with remind='none' is ignored",    !dueReminders(at13(8, 10), [{ ...appt, remind: "none" }], cfg).length);

/* --- per-household names: every family hears its own people --- */
const mems = { _id: "meta:members", kind: "members", list: [
  { id: "ben", name: "Dave", color: 0 }, { id: "lindsay", name: "Rosa", color: 1 }, { id: "p3", name: "Gran", color: 2 }] };
ok("shift title uses its owner's name",        dueReminders(at13(16, 35), [mems, { ...shift, who: "p3" }], cfg)[0].title.indexOf("Gran's shift") === 0);
ok("ownerless shift belongs to the 2nd slot",  dueReminders(at13(16, 35), [mems, shift], cfg)[0].title.indexOf("Rosa's shift") === 0);
ok("appt names its person",                    dueReminders(at13(8, 10), [mems, appt], cfg)[0].body.indexOf("Rosa") === 0);
ok("'both' reads Everyone in a 3-person home", dueReminders(at13(8, 10), [mems, { ...appt, who: "both" }], cfg)[0].body.indexOf("Everyone") === 0);
ok("renamed pair still works via meta:names",  dueReminders(at13(16, 35), [{ _id: "meta:names", kind: "names", ben: "Alex", lindsay: "Jamie" }, shift], cfg)[0].title.indexOf("Jamie's shift") === 0);
ok("no names anywhere → original defaults",    dueReminders(at13(16, 35), [shift], cfg)[0].title.indexOf("Lindsay's shift") === 0);

/* --- per-household timezone: each family's reminders fire on THEIR clock --- */
const tzTor = { _id: "meta:tz", kind: "tz", tz: "America/Toronto" };   // 2 h ahead of Edmonton
const at13Tor = (h, mi) => wallToMs(2026, 7, 13, h, mi, "America/Toronto");
ok("household tz overrides the workflow tz", dueReminders(at13Tor(16, 35), [tzTor, shift], cfg).length === 1);
ok("…and the same instant is NOT due on the fallback clock", !dueReminders(at13Tor(16, 35), [shift], cfg).some(r => r.kind === "shifts"));
ok("a junk tz value falls back safely",      dueReminders(at13(16, 35), [{ _id: "meta:tz", kind: "tz", tz: "Not/AZone" }, shift], cfg).length === 1);

/* --- looking ahead: a run waits for what's coming up, and only that --- */
const H = 3600000;
const ahead = (t, items, h) => nextFireMs(t, items, cfg, t + h * H, null, (r) => r.kind !== "late");
ok("next fire is an hour before the shift",     ahead(at13(12, 0), [shift], 5) === at13(16, 30));
ok("nothing to wait for beyond the window",     ahead(at13(10, 0), [shift], 5) === null);
ok("a reminder already due isn't upcoming",     ahead(at13(16, 30), [shift], 5) === null);
ok("the wake-up moment itself counts as due",   dueReminders(at13(16, 30), [shift], cfg).length === 1);
ok("the earliest of several wins",              ahead(at13(6, 0), [shift, appt], 12) === at13(8, 0));
ok("a skipped week isn't waited for",           ahead(at13(12, 0), [rep, skip], 5) === null);
ok("looking ahead crosses midnight",            ahead(on(2026, 7, 12)(23, 0), [{ ...shift, start: "05:00" }], 5.5) === at13(4, 0));

/* --- what Mk 2 adds: someone working late, food dates, and each phone's choices --- */
const kinds = (list) => list.map((r) => r.kind).join();
ok("the others hear at noon about a late shift",  dueReminders(at13(12, 5), [mems, { ...shift, who: "ben" }], cfg).some(r => r.kind === "late" && r.who === "ben" && r.title === "Dave works late today"));
ok("a day shift isn't late",                      !dueReminders(at13(12, 5), [{ ...shift, start: "13:00", end: "18:00" }], cfg).some(r => r.kind === "late"));
ok("a skipped week isn't late either",            !dueReminders(at13(12, 5), [rep, skip], cfg).length);
const food = (day, more) => ({ name: "Spinach", qty: 1, expiresAt: wallToMs(2026, 7, day, 23, 59, cfg.tz), ...more });
const larder = (...pantry) => ({ pantry, notifyLead: 2 });
ok("food is mentioned at 9 am, two days ahead",   dueReminders(at13(9, 5), [], cfg, larder(food(15))).map(r => r.title).join() === "Use soon: Spinach");
ok("and again on its last day, in one message",   dueReminders(at13(9, 5), [], cfg, larder(food(13), food(15, { name: "Milk" }))).map(r => r.title + "/" + r.body).join() === "Use today: Spinach/Soon after: Milk.");
ok("not in between, when gone, or when deleted",  !dueReminders(at13(9, 5), [], cfg, larder(food(14), food(13, { qty: 0 }), food(13, { deleted: true }))).length);
const old = { who: "ben" }, picky = { who: "ben", prefs: { food: true, late: true } };
const all = [{ kind: "shifts" }, { kind: "appts" }, { kind: "food" }, { kind: "late", who: "lindsay" }, { kind: "late", who: "ben" }];
ok("phones from the current app get what they always did", kinds(all.filter(r => wants(old, r))) === "shifts,appts");
ok("other phones get what they picked, never their own late shift", kinds(all.filter(r => wants(picky, r))) === "food,late");
ok("nobody waits for a reminder nobody wants",    nextFireMs(at13(8, 0), [shift], cfg, at13(13, 0), null, (r) => wants(old, r)) === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
