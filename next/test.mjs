/* Checks Mk 2's rules. Run with:  node next/test.mjs
 *
 * The Week rules are compared with the current app: ../app.js is loaded
 * without a page, given the same made-up households, and both have to give
 * the same answers for four weeks of days. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { addDays, clock, mondayOf, todayISO, weekdayOf, weekRange } from "./js/dates.js";
import { isNightShift, makePlan, shiftHours } from "./js/plan.js";
import { amount, convert, makeKitchen } from "./js/kitchen.js";

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log("ok   "+name); };
const plain = x => JSON.parse(JSON.stringify(x));

/* ---- the current app, without a page ---- */
const live = vm.createContext({ console:{ log(){} }, setTimeout, clearTimeout });
vm.runInContext(readFileSync(new URL("../app.js", import.meta.url), "utf8")+`
  ;globalThis.ask = (data, iso, who, code) => {
    items = data; me = who; household = "x"; applyNames();
    currentMonday = mondayOf(new Date(iso+"T00:00:00")); selDay = weekdayOf(iso);
    return JSON.stringify(eval(code) ?? null);
  };
  globalThis.starter = tuned => {
    items = tuned ? {} : { "meta:names":{ id:"meta:names", kind:"names", ben:"Ana", lindsay:"Raj", noteLabel:"Notes" } };
    household = "x"; me = "ben"; seedTodosIfNeeded(true); seedTemplateIfNeeded(true); seedShiftsIfNeeded(true); seedSamIfNeeded(true);
    return JSON.stringify(items);
  };`, live);
const ask = (data, iso, who, code) => JSON.parse(live.ask(structuredClone(data), iso, who, code));

/* ---- made-up households ---- */
const start = mondayOf(todayISO());
const days = Array.from({ length:28 }, (_,i) => addDays(start, i-7));
let seed = 7;
const rand = n => { seed = (Math.imul(seed, 1103515245)+12345)&0x7fffffff; return (seed>>>12)%n; };
const pick = a => a[rand(a.length)];

function household(kind){
  const items = JSON.parse(live.starter(kind!=="large"));
  const people = kind==="large" ? ["ben","lindsay","p3","p4"] : ["ben","lindsay"];
  const put = d => { items[d.id] = d; };
  if(kind==="large") put({ id:"meta:members", kind:"members", list:[{ id:"ben", name:"Ana", color:3 },{ id:"lindsay", name:"<Raj>", color:9 },
    { id:"P3", name:"", color:0 },{ id:"both", name:"No" },{ id:"p4", name:"Mo" },{ id:"p4", name:"Twice" }, null] });
  people.forEach((who,i) => { if(i!==1 || kind!=="starter") put({ id:"rules:"+who, kind:"rules", rowLabel:pick(["","Study"]), freeHours:pick([0,3,6]), longDay:pick([0,6,10]), night:pick(["","Nap"]), free:"" }); });
  for(let i=0; i<40; i++){
    const iso = pick(days), who = pick([...people, undefined, "gone"]);
    put({ id:"shift:"+i, kind:"shift", who, date:iso, start:pick(["05:30","07:00","08:00","09:00","14:00","17:30","22:00",""]), end:pick(["","13:00","16:30","17:00","23:00","23:30","07:00"]), repeat:rand(4)===0, ...(rand(8)===0 && { _gone:true }) });
    if(rand(2)) put({ id:"shiftskip:shift:"+i+":"+mondayOf(pick(days)), kind:"shiftskip", done:true });
    put({ id:"appt:"+i, kind:"appt", title:"A"+i, who, date:pick(days), time:pick(["","09:15","18:00"]), repeat:rand(4)===0, done:!!rand(2) });
    if(rand(3)===0) put({ id:"adone:appt:"+i+":"+mondayOf(iso), kind:"adone", done:true });
    const planned = pick([null, iso]);
    put({ id:"u:"+i, kind:"todo", text:"T"+i, who, area:pick(["yard","shop",undefined]), done:!!rand(2), order:rand(9), weekKey:planned&&mondayOf(planned), day:planned?weekdayOf(planned):null, repeat:!!planned&&rand(3)===0 });
    if(rand(3)===0) put({ id:"tdone:u:"+i+":"+mondayOf(iso), kind:"tdone", done:true });
    put({ id:"pstep:"+i, kind:"pstep", projectId:"proj:"+rand(6), text:"S"+i, who:pick([who, undefined]), done:!!rand(2), schedISO:pick([null, iso]), order:rand(9) });
    put({ id:"note:"+i, kind:"note", text:"N"+i, by:pick(people), ts:1e12+i, seenBy:pick([null, { who:"ben", ts:1 }, { lindsay:2 }]) });
  }
  for(let i=0; i<6; i++) put({ id:"proj:"+i, kind:"project", title:"P"+i, who:pick(people), order:i, archived:i===5 });
  put({ id:"meta:samboxes", kind:"samboxes", offset:rand(5), ow:start, ovr:{ 2:"toyset:0", 4:"toyset:missing" } });
  return items;
}

for(const kind of ["starter","couple","large"]){
  const items = household(kind), plan = makePlan(items);
  const same = (name, mine, theirs, each=[days[0]]) => test(kind+": "+name, () => each.forEach(iso =>
    assert.deepEqual(plain(mine(iso) ?? null), ask(items, iso, "ben", theirs), name+" on "+iso)));
  const ids = list => list.map(t => t.id);

  same("people", () => plan.members, "members()");
  same("shifts", iso => ids(plan.shiftsOn(iso)), "shiftsForDate(selDayISO()).map(s=>s.id)", days);
  same("appointments", iso => plan.apptsOn(iso).map(a => [a.id, plan.apptDone(a,iso)]), "apptsForDate(selDayISO()).map(a=>[a.id,apptDone(a,selDayISO())])", days);
  same("to-dos", iso => plan.todosOn(iso).map(t => [t.id, plan.todoDone(t,iso)]), "todosForSel().map(t=>[t.id,todoDone(t)])", days);
  same("list", () => ids(plan.list()), "masterTodos().map(t=>t.id)");
  same("project steps", iso => ids(plan.stepsOn(iso)), "scheduledStepsFor(selDayISO()).map(s=>s.id)", days);
  same("project order", () => ids(plan.projects()), "projectsAll().sort(projectCompare('smart')).map(p=>p.id)");
  same("unread notes", () => plan.unread("ben"), "unreadCount()");
  same("toy boxes", iso => plan.boxesForWeek(mondayOf(iso)).map(b => b.id), "samBoxAssignment(curWeekKey())", days);
  same("routines", iso => ["morning","night","each"].flatMap(s => ids(plan.templates(s,"daily"))).concat(ids(plan.templates("clean", weekdayOf(iso)))),
    "['morning','night','each'].flatMap(s=>tplList(s,'daily').map(t=>t.id)).concat(tplList('clean',selDay).map(t=>t.id))", days);
  for(const m of plan.members){
    const id = JSON.stringify(m.id);
    same(m.id+" energy", iso => plan.dayFor(m.id,iso).level || null, `(deriveEnergyFor(${id},selDayISO()).match(/— ([a-z ]+)$/)||[])[1]`, days);
    same(m.id+" situation", iso => plan.dayFor(m.id,iso).situation, `shiftSituation(${id},selDayISO())`, days);
    same(m.id+" spare time", iso => { const s = plan.spareTime(m.id,iso); return s && [s.label,s.text,s.auto]; },
      `(v=>v&&[noteRowLabelFor(${id}),v.text,v.auto])(rowValueFor(${id},selDay,selDayISO()))`, days);
    same(m.id+" care jobs", iso => ids(plan.careFor(m.id,iso)), `careItemsFor(selDay,${id}).map(c=>c.id)`, days);
  }
}

/* ---- dates ---- */
test("clock times", () => assert.deepEqual(["17:30","16:00","00:15","12:00",""].map(clock), ["5:30 pm","4 pm","12:15 am","12 pm",""]));
test("week range", () => { assert.equal(weekRange("2026-12-21"), "December 21 to 27"); assert.equal(weekRange("2026-12-28"), "December 28 to January 3"); });
test("night shifts", () => {
  assert.ok(isNightShift({ start:"17:30" }) && isNightShift({ start:"22:00", end:"06:00" }) && !isNightShift({ start:"14:00", end:"18:00" }));
  assert.equal(shiftHours({ start:"22:00", end:"06:00" }), 8);
});

/* ---- kitchen ---- */
const inDays = n => new Date(addDays(todayISO(), n)+"T12:00:00").getTime();
const kitchen = makeKitchen({
  shopping:[{ name:"Milk", store:"Superstore", cat:"dairy", qty:8, pack:4, unit:"L" },{ name:"Bananas", store:"Costco", cat:"produce", qty:1 },
    { name:"Nails", store:"", cat:"made-up", qty:1 },{ name:"Beef", store:"costco ", cat:"meat", qty:1 },{ name:"Bread", store:"Costco", checked:true },{ name:"Old", deleted:true }],
  storeAisleOrder:{ Costco:{ order:["meat","produce"] } },
  pantry:[{ name:"Eggs", qty:1, unit:"dozen", full:2, cat:"dairy" },{ name:"Spinach", qty:1, unit:"bag", full:1, cat:"produce", expiresAt:inDays(1) },
    { name:"Coffee", qty:1, unit:"bag", full:4, cat:"beverages" },{ name:"Flour", qty:900, unit:"g", full:1000, cat:"pantry" },{ name:"Rice", qty:50, unit:"g", full:1000, cat:"pantry" }],
  recipes:[{ id:"a", name:"Pancakes", usedAt:9, ingredients:[{ name:"eggs", qty:"3", unit:"each" },{ name:"Flour", qty:"0.5", unit:"kg" }] },
    { id:"b", name:"Frittata", ingredients:[{ name:"Eggs", qty:"6" },{ name:"spinach", qty:"1", unit:"bag" }] },
    { id:"c", name:"Feast", ingredients:[{ name:"Eggs", qty:"13" }] },{ id:"d", name:"No list", ingredients:[] }],
  meals:{ [todayISO()]:[{ name:"Toast", slot:"breakfast" },{ name:"Soup", slot:"dinner" },{ name:"Gone", deleted:true }].reverse() },
});
test("shopping by store, named stores first", () => {
  assert.deepEqual(kitchen.stores().map(s => [s.name, s.items.length]), [["Costco",2],["Superstore",1],["",1]]);
  assert.deepEqual(kitchen.stores()[0].aisles.map(a => a.name), ["Meat & Seafood","Produce"]);
  assert.deepEqual(kitchen.stores()[2].aisles.map(a => a.name), ["Other"]);
  assert.deepEqual(kitchen.inCart.map(i => i.name), ["Bread"]);
});
test("amounts and units", () => {
  assert.equal(amount({ qty:8, pack:4, unit:"L" }), "2 (8 L)"); assert.equal(amount({ qty:3 }), "3");
  assert.equal(convert(1,"dozen","each"), 12); assert.equal(convert(500,"g","kg"), 0.5); assert.equal(convert(1,"bag","g"), null);
});
test("pantry: use soon, running low, the rest", () => {
  const g = kitchen.pantryGroups();
  assert.deepEqual([g.soon, g.low].map(l => l.map(i => i.name)), [["Spinach"],["Eggs","Coffee","Rice"]]);
  assert.deepEqual(g.rest.map(c => c.items.map(i => i.name)), [["Flour"]]);
});
test("recipes the pantry covers, oldest food first", () => assert.deepEqual(kitchen.canMake().map(r => r.name), ["Frittata","Pancakes"]));
test("meals in order", () => assert.deepEqual(kitchen.mealsOn(todayISO()).map(m => m.name), ["Toast","Soup"]));
test("an empty household", () => {
  const k = makeKitchen(null), p = makePlan({});
  assert.deepEqual([k.stores(), k.recipes, k.canMake(), k.mealsOn(todayISO())], [[],[],[],[]]);
  assert.deepEqual([p.todosOn(todayISO()), p.projects(), p.notes(), p.boxesForWeek(start)], [[],[],[],[]]);
});

console.log("\n"+passed+" checks passed");
