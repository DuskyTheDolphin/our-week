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
import { amount, makeKitchen } from "./js/kitchen.js";
import { convert, guessAisle, keepsFor } from "./js/groceries.js";
import * as edits from "./js/week-edits.js";
import { classify, guessAdd, pullDay, readWhen, stepWho } from "./js/sorting.js";
import { editKitchen, makeSpending, packOf, readRecipes, recipePrompt } from "./js/kitchen-edits.js";
import { addChanges, changesBetween, merge, normalize, undoChange } from "./js/kitchen-merge.js";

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
  globalThis.after = (data, iso, who, code) => { render = openEditor = showToast = () => {}; ask(data, iso, who, "("+code+",0)"); return JSON.stringify(items); };
  globalThis.starter = tuned => {
    items = tuned ? {} : { "meta:names":{ id:"meta:names", kind:"names", ben:"Ana", lindsay:"Raj", noteLabel:"Notes" } };
    household = "x"; me = "ben"; seedTodosIfNeeded(true); seedTemplateIfNeeded(true); seedShiftsIfNeeded(true); seedSamIfNeeded(true);
    return JSON.stringify(items);
  };`, live);
const ask = (data, iso, who, code) => JSON.parse(live.ask(structuredClone(data), iso, who, code));
const after = (data, iso, who, code) => JSON.parse(live.after(structuredClone(data), iso, who, code));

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

/* ---- changing the week: the same change in both apps leaves the same documents ---- */
/* new ids, and orders and times taken from the clock, differ every run */
const settle = items => Object.fromEntries(Object.values(items).map(d => {
  const id = d.id.replace(/^(c|note|appt|shift|proj|pstep|u):\d{13}[a-z0-9]+$/, "$1:new");
  const out = { ...d, id }; ["order","ts"].forEach(k => { if(out[k]>1.6e12) out[k] = "now"; });
  return [id, out];
}).sort(([a],[b]) => a<b ? -1 : 1));
for(const kind of ["couple","large"]){
  const items = household(kind), plan = makePlan(items), iso = todayISO();
  const change = (name, steps, code, day=iso, me="ben") => {
    const mine = edits.applySteps(items, steps);
    assert.deepEqual(settle(plain(mine)), settle(after(items, day, me, code)), name);
    assert.deepEqual(plain(edits.applySteps(mine, edits.undoSteps(items, steps))), plain(items), "undo "+name);
  };
  const some = (k, n=12) => Object.values(items).filter(t => t.kind===k && !t._gone).slice(0, n);
  test(kind+": ticking, and unticking", () => {
    for(const day of days.slice(5,12)){
      some("tpl", 99).filter(t => t.check).forEach(t => change("tick "+t.id, edits.tick(plan, t.id, day, "ben"), `toggleTpl("${t.id}")`, day));
      some("todo",40).forEach(t => change("tick "+t.id, edits.tick(plan, t.id, day, "ben"), `toggleTodo("${t.id}")`, day));
      some("appt",40).forEach(t => change("tick "+t.id, edits.tick(plan, t.id, day, "ben"), `toggleAppt("${t.id}","${day}")`, day));
      some("shift",40).forEach(t => change("skip "+t.id, edits.skipShift(plan, t.id, day), `toggleShiftSkip("${t.id}")`, day));
    }
    some("pstep",40).forEach(t => change("tick "+t.id, edits.tick(plan, t.id, iso, "ben"), `toggleStep("${t.id}")`));
  });
  test(kind+": plan my week and take it back", () => {
    change("plan", edits.planWeek(plan), "planWeek()");
    const planned = edits.applySteps(items, edits.planWeek(plan));
    assert.ok(edits.planWeek(plan).length>5);
    assert.deepEqual(plain(edits.applySteps(planned, edits.unplanWeek(makePlan(planned)))), after(planned, iso, "ben", "unplanWeek()"));
    plan.projects().forEach(p => change("project", edits.planProject(plan, p.id), `autoScheduleProject("${p.id}")`));
    change("roll", edits.rollForward(plan), "autoRoll()");
  });
  test(kind+": moving, deleting, notes", () => {
    plan.list().forEach(t => [1,-1].forEach(by => change("move", edits.moveTodo(plan, t.id, by), `moveMasterTodo("${t.id}",${by})`)));
    [...some("tpl",3), ...some("pstep"), ...some("todo", 99), ...some("shift")].forEach(t => change("delete "+t.id, edits.removeItem(plan, t.id), `deleteSilently("${t.id}")`));
    change("note", edits.addNote("Hi", "ben"), `addNote("Hi")`);
  });
  test(kind+": importing and restoring", () => {
    const list = ["Mow the lawn", { text:"Clean bathroom on thursday" }, { text:"Dentist forms", who:"ben", area:"errands", date:iso }, { text:"" }, 7, { text:"Bad day", date:"soon" }];
    for(const o of list.filter(o => typeof o!=="number")) change("import", edits.importTask(plan, o), `importMany([${JSON.stringify(o)}])`);
    const backup = { a:{ id:"a", kind:"todo", text:"A" }, b:{ id:"b" }, c:null };
    change("restore", edits.restoreItems(backup), `restoreBackup({items:${JSON.stringify(backup)}})`);
  });
  test(kind+": sorting words", () => {
    ["Fold laundry","Mow the lawn","Clean out fridge","List dresser on marketplace","Buy tires","Call bank with Ana","Water plants","Walk the dog","We should paint the fence","Nothing much","Ben fix shelf","Oil change for Lindsay"].forEach(text => {
      assert.deepEqual(plain(classify(text, plan)), ask(items, iso, "ben", `classify(${JSON.stringify(text)})`), text);
      assert.equal(stepWho(text, "ben", plan), ask(items, iso, "ben", `classifyWho(${JSON.stringify(text)},"ben")`), text);
    });
    ["A on friday","B tomorrow","C today","tomorrow never dies","Go for sunday lunch"].forEach(t => assert.deepEqual(plain(pullDay(t)), ask(items, iso, "ben", `extractDay(${JSON.stringify(t)})`), t));
    plan.members.forEach(m => days.forEach(d => assert.equal(edits.usualStart(plan, m.id, d), ask(items, d, "ben", `defaultShiftStart(selDay,"${m.id}")`))));
  });
}
test("planning a project leaves breathing room", () => {
  const steps = Array.from({ length:5 }, (_,i) => ({ id:"pstep:"+i, kind:"pstep", projectId:"p", text:"S", who:"ben", order:i })), plan = makePlan(edits.applySteps({}, steps.map(put => ({ put }))));
  assert.deepEqual(edits.planProject(plan, "p").map(s => s.fields.schedISO), [0,0,1,1,2].map(n => addDays(todayISO(), n)));
});
test("someone leaving: their jobs are shared and their shifts go", () => {
  const items = household("large"), plan = makePlan(items);
  const next = makePlan(edits.applySteps(items, edits.savePeople(plan, plan.members.filter(m => m.id!=="p4"))));
  assert.ok(!Object.values(next.items).some(t => t.who==="p4" && !t._gone));
  assert.deepEqual(next.members.map(m => m.id), plan.members.map(m => m.id).filter(id => id!=="p4"));
});
test("a new family", () => {
  const items = edits.applySteps({}, edits.newFamily(["Ana","Raj","Mo"], "Lu")), plan = makePlan(items);
  assert.deepEqual(plan.members.map(m => m.name), ["Ana","Raj","Mo"]);
  assert.deepEqual([plan.original, plan.childName, plan.templates("clean",2).length], [false, "Lu", 1]);
  const added = Object.keys(after(items, todayISO(), "ben", "pendingJoin=pendingSetup=()=>null,runSeeders()")).filter(id => !items[id] && !id.startsWith("meta:mig:"));
  assert.deepEqual(added, [], "the current app adds no starter plan to it");
});
test("the Add box", () => {
  const plan = makePlan({ "meta:names":{ ben:"Ana", lindsay:"Raj", noteLabel:"Notes" } });
  const guess = text => guessAdd(text, plan, f => ["milk","eggs"].includes(f.toLowerCase()));
  const has = (text, want) => { const g = guess(text); assert.deepEqual(Object.fromEntries(Object.keys(want).map(k => [k, g[k]])), want, text); };
  const next = day => { let d = todayISO(); while(weekdayOf(d)!==day) d = addDays(d, 1); return d; };
  has("Dentist Wednesday 2 pm", { type:"appt", text:"Dentist", date:next(2), start:"14:00" });
  has("Raj works Friday 5:30 pm to 11 pm", { type:"shift", who:"lindsay", date:next(4), start:"17:30", end:"23:00" });
  has("Ana works 8 to 5 tomorrow", { type:"shift", who:"ben", date:addDays(todayISO(),1), start:"08:00", end:"17:00" });
  has("milk and eggs", { type:"shop", text:"Milk and eggs" });
  has("Mow the lawn", { type:"todo", area:"yard", date:null });
  has("note: call your mom", { type:"note", text:"Call your mom" });
  has("Swimming every tuesday at 4", { type:"appt", repeat:true, date:next(1), start:"16:00", text:"Swimming" });
  has("Feed the cat every morning", { type:"daily", daily:"morning", text:"Feed the cat" });
  has("Take 2 to 3 boxes out", { type:"todo", text:"Take 2 to 3 boxes out" });
  assert.deepEqual(readWhen("Party at noon"), { text:"Party", date:null, start:"12:00", end:"", repeat:false, daily:"" });
  assert.equal(readWhen("Trip March 3").date.slice(5), "03-03");
  assert.equal(readWhen("Fix step 14").text, "Fix step 14");
});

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

/* ---- changing the kitchen: the same change in both apps, in order ---- */
const page = readFileSync(new URL("../kitchen/index.html", import.meta.url), "utf8");
const script = page.slice(page.indexOf("<script>")+8, page.lastIndexOf("</script>"));
/* stands in for every element and browser object the page's script touches */
const nothing = new Proxy(function(){}, { get:(_, k) => k===Symbol.toPrimitive ? () => "" : k===Symbol.iterator ? function*(){} : k==="length" ? 0 : k==="then" ? undefined : nothing,
  apply:() => nothing, set:() => true, construct:() => nothing });
const oldKitchen = vm.createContext({ console:{ log(){}, error(){} }, setTimeout(){}, clearTimeout(){}, setInterval(){}, document:nothing, window:nothing, navigator:nothing,
  localStorage:{ getItem:() => null, setItem(){}, removeItem(){} }, location:nothing, fetch:nothing, Intl });
vm.runInContext(script.replace(/^\s*init\(\);?\s*$/m, "")+`
  ;globalThis.run = (doc, monday, code) => {
    renderActive = updateBadges = toast = renderMeals = closeMeal = () => {}; DB.save = () => {};
    state = normalize(doc); rebuildCats(); weekStart = new Date(monday+"T00:00:00");
    const out = eval(code); return JSON.stringify([state, typeof out==="object" || typeof out==="function" ? null : out ?? null]);
  };
  globalThis.askKitchen = (doc, code) => { state = normalize(doc); rebuildCats(); return JSON.stringify(eval(code) ?? null); };`, oldKitchen);
const askKitchen = (doc, code) => JSON.parse(oldKitchen.askKitchen(structuredClone(doc), code));

const FOOD = ["Milk","eggs","Chicken","Spinach","Rice","Coffee","Dish soap","Tortillas","Mystery","Green Onions","Frozen peas"];
function pantryAndMore(){
  const amount = () => pick([0, 0.5, 1, 2, 3, 6, 250, 1000]), unit = () => pick(["each","g","kg","ml","L","pack","dozen","bag",undefined]), ago = () => Date.now()-rand(40)*864e5;
  const some = (n, fn) => Array.from({ length:n }, (_,i) => fn(i)), ings = () => some(rand(5), () => ({ name:pick(FOOD), qty:pick([1,"2",0.5,200]), unit:unit(), cat:pick(["produce","meat","other"]) }));
  return {
    shopping:some(14, i => ({ id:"s"+i, name:pick(FOOD), qty:amount(), cat:pick(["produce","dairy","gone"]), store:pick(["","Costco","Superstore"]), unit:unit(), checked:!!rand(2), updatedAt:ago(), deleted:rand(6)===0 })),
    pantry:some(9, i => ({ id:"p"+i, name:FOOD[i], qty:amount(), full:amount(), cat:"other", unit:unit(), low:!!rand(2), updatedAt:ago(), ...(rand(2) && { lastSeenAt:ago(), lastSeenQty:amount(), lastRestockAt:ago(), restockGap:rand(9), burnRate:rand(3), rateN:rand(4) }),
      everyday:!!rand(2), daysPerPack:rand(10), autoListed:!!rand(2), ...(rand(3)===0 && { expiresAt:Date.now()+rand(9)*864e5 }) })),
    staples:some(3, i => ({ id:"t"+i, name:FOOD[i], store:"", cat:"dairy", unit:"each", updatedAt:ago() })),
    recipes:some(8, i => ({ id:"r"+i, name:"Recipe "+i, slot:"dinner", ingredients:ings(), steps:["Cook"], cookMins:pick([0,15,30,60]), usedAt:1e12+rand(1e6)*1000+i, updatedAt:ago() })),
    meals:Object.fromEntries(some(9, i => [addDays(start, rand(16)-7), some(1+rand(2), k => ({ id:"m"+i+k, name:pick(["Recipe 1","Recipe 2","Soup"]), slot:pick(["dinner","lunch"]), ingredients:ings(), steps:[], updatedAt:ago(), deleted:rand(5)===0 }))])),
    purchases:some(12, i => ({ id:"b"+i, name:pick(FOOD), price:1+rand(20), qty:pick([1,2,500]), unit:pick(["each","g"]), cat:"dairy", store:pick(["Costco",""]), date:pick(days), updatedAt:ago()+i })),
    itemDefaults:{ milk:{ name:"Milk", store:"Costco", cat:"dairy", unit:"each", updatedAt:ago() }, rice:{ name:"Rice", store:"", cat:"pantry", unit:"kg", updatedAt:ago(), deleted:true } },
    packs:{ coffee:{ per:900, unit:"g", src:"user", updatedAt:ago() } }, stores:["Costco","Superstore"], storeAisleOrder:{}, autoListPct:pick([0.1,0.25]), predictLead:3,
  };
}
/* ids and time stamps are made fresh in each app; order within a list doesn't matter */
const byText = (a,b) => JSON.stringify(a)<JSON.stringify(b) ? -1 : 1;
const bare = doc => {
  const strip = (v, k) => Array.isArray(v) ? v.map(x => strip(x)) : v && typeof v==="object" ? Object.fromEntries(Object.entries(v).filter(([k,x]) => !["id","updatedAt"].includes(k) && x!==undefined && x!==false).map(([k,x]) => [k, strip(x, k)]).sort(([a],[b]) => a<b ? -1 : 1))
    : typeof v==="number" && v>1e12 ? "about "+Math.round(v/6e4) : typeof v==="number" ? +v.toPrecision(6) : v;
  const d = strip(plain(doc)); ["shopping","pantry","recipes","purchases","staples"].forEach(k => d[k].sort(byText));
  Object.values(d.meals).forEach(m => m.sort(byText));
  return d;
};
const both = (name, doc, mine, code) => {
  const state = normalize(structuredClone(doc)), kit = editKitchen(state);
  mine(kit); assert.deepEqual(bare(state), bare(JSON.parse(oldKitchen.run(structuredClone(doc), start, code))[0]), name);
};
const kitchens = Array.from({ length:20 }, pantryAndMore);
test("kitchen: a full document reads the same", () => kitchens.forEach(d => both("normalize", d, () => {}, "0")));
test("kitchen: adding, ticking and restocking", () => kitchens.forEach(d => {
  FOOD.forEach(f => both("add "+f, d, k => k.add(f, { store:"", cat:"dairy", unit:"each" }), `addShopUnit(${JSON.stringify(f)},"dairy","","each")`));
  d.shopping.filter(i => !i.deleted).forEach(i => both("tick "+i.id, d, k => k.tick(i.id), `(i=>{i.checked=!i.checked;touch(i);handleRestock(i)})(findItem("shopping","${i.id}"))`));
  FOOD.forEach(f => both("pantry "+f, d, k => k.addPantry(f, { cat:"dairy", unit:"each" }), `addPantry(${JSON.stringify(f)},"dairy","each")`.replace("addPantry(", "commit=()=>{},addPantry(")));
}));
test("kitchen: dates, usage and running low", () => kitchens.forEach(d => both("tidy up", d, k => k.tidyUp(), "seedExpiry(),learnUsage(),sweepAutoList(),sweepPredict()")));
test("kitchen: meals to the list, next week, and filled in", () => kitchens.forEach(d => {
  both("to list", d, k => k.shopForWeek(start), "commit=()=>{},planWeekToList()");
  both("copy", d, k => k.copyWeek(start), "commit=()=>{},copyWeekToNext()");
  for(const veg of [false,true]) for(const quick of [false,true]) for(const every of [1,2,3]) both("fill", d, k => k.fillWeek(start, { veg, quick, every }), `planWeek(${veg},${every},${quick})`);
}));
test("kitchen: words, packs and prices", () => {
  [...FOOD, "Berries","Cherry tomatoes","sweet potatoes","Peanut butter","bagels",""].forEach(f => { assert.equal(guessAisle(f)||"other", askKitchen({}, `guessCat(${JSON.stringify(f)})||"other"`), f); assert.equal(keepsFor(f) ?? null, askKitchen({}, `vegShelfLife(${JSON.stringify(f)})`), f); });
  kitchens.forEach(d => { const state = normalize(structuredClone(d)), money = makeSpending(state);
    FOOD.forEach(f => { assert.deepEqual(plain(packOf(state, f)), askKitchen(d, `(p=>p&&{per:p.per,unit:p.unit})(packFor(${JSON.stringify(f)}))`), f);
      const mine = money.price(f), old = askKitchen(d, `latestUnitPrice(${JSON.stringify(f)})`); assert.ok(Math.abs((mine ? mine.now : 0)-(old||0))<1e-9, "price of "+f); });
  });
});
test("kitchen: recipes from an AI", () => {
  const recipe = { name:"Tacos", slot:"dinner", cookMins:"20", servings:4, ingredients:[{ name:"beef", qty:"500", unit:"g", cat:"meat" },{ name:"", qty:1 }], steps:["Fry"," "], day:"Tuesday" };
  const text = "Here you go!\n```json\n"+JSON.stringify([recipe])+"\n```\nEnjoy";
  assert.deepEqual([readRecipes(text), readRecipes("say [\""+"x\"] ok"), readRecipes("no")], [[recipe], ["x"], null]);
  const k = editKitchen(normalize({}));
  assert.deepEqual(k.importRecipes(readRecipes(text), start), { added:1, updated:0, placed:1 });
  assert.deepEqual(k.importRecipes(readRecipes(text), start), { added:0, updated:1, placed:0 });
  assert.equal(makeKitchen(k.state).mealsOn(addDays(start,1))[0].ingredients.length, 1);
  assert.match(recipePrompt(normalize(kitchens[0])), /MY PANTRY:\n- /);
});
test("kitchen: spoken groceries", () => {
  const k = editKitchen(normalize({ stores:["Costco"], itemDefaults:{ salsa:{ name:"Salsa", store:"Costco", cat:"snacks", unit:"each" } } }));
  k.addLine("potatoes in costco produce, salsa and paper towels in the hallway");
  assert.deepEqual(k.state.shopping.map(i => [i.name, i.store, i.cat]), [["potatoes","Costco","produce"],["salsa","Costco","snacks"],["paper towels in the hallway","","other"]]);
});

/* ---- two phones ---- */
test("two phones: both sets of offline changes survive, in either order", () => kitchens.forEach(doc => {
  const base = normalize(doc), phone = fn => { const s = normalize(structuredClone(base)); fn(editKitchen(s)); return changesBetween(base, s); };
  const a = phone(k => { k.add("Apples"); k.addPantry("Oats"); k.setting("prefsAt", { prefs:"no nuts" }); }), b = phone(k => { k.add("Pears"); k.putMeal(todayISO(), { name:"Stew", slot:"dinner" }); k.addStore("Aldi"); });
  for(const order of [[a,b],[b,a]]){
    const out = order.reduce((d,c) => merge(d, c), base), names = out.shopping.map(i => i.name);
    assert.ok(names.includes("Apples") && names.includes("Pears") && out.stores.includes("Aldi") && out.prefs==="no nuts" && out.meals[todayISO()].some(m => m.name==="Stew") && out.pantry.some(p => p.name==="Oats"));
    assert.equal(out.shopping.length, base.shopping.length+2);
  }
  /* something changed here long ago never replaces what the other phone did since */
  const item = base.pantry.find(p => !p.deleted); if(item){
    const old = { ...item, qty:99, updatedAt:(item.updatedAt||0)-1 }, late = { ...changesBetween(base, base), pantry:[old] };
    assert.equal(merge(base, late).pantry.find(p => p.id===item.id).qty, item.qty);
  }
  assert.deepEqual(plain(merge(base, addChanges(a, b))), plain(merge(merge(base, a), b)));
  const s = normalize(structuredClone(merge(base, b))), before = normalize(structuredClone(base));
  undoChange(s, before, b); assert.ok(!makeKitchen(s).shopping.some(i => i.name==="Pears"));
}));

console.log("\n"+passed+" checks passed");
