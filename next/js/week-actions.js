/* What the buttons on the Week side do: Today, Week, List, projects, notes, the child's tab. */
import { DAY_FULL, addDays, clock, longDate, mondayOf, shortDate, todayISO, weekdayOf } from "./dates.js";
import { AREAS } from "./plan.js";
import { isFood, readAmount } from "./groceries.js";
import { guessAdd } from "./sorting.js";
import * as edits from "./week-edits.js";
import { ask, openSheet } from "./sheet.js";
import { count } from "./ui.js";

const TYPES = [["todo","To-do"],["appt","Appointment"],["shift","Shift"],["shop","Grocery"],["project","Project"],["daily","Every day"],["note","Note"]];
const PARTS = [["morning","Morning"],["each","Any time"],["night","Night"]];
const REMIND = [["morning","That morning"],["dayBefore","The evening before"],["none","No reminder"]];
const areaOptions = Object.entries(AREAS);
const dayName = iso => iso===todayISO() ? "Today" : iso===addDays(todayISO(), 1) ? "Tomorrow" : DAY_FULL[weekdayOf(iso)]+", "+longDate(iso);

export function weekActions(app){
  const { ui, week } = app;
  const whoField = (value, more={}) => ({ name:"who", label:"Who", type:"chips", value, options:[...app.plan.members.map(m => [m.id, m.name]), ["both", app.plan.everyone]], ...more });
  const person = value => ({ ...whoField(value), options:app.plan.members.map(m => [m.id, m.name]) });
  const need = (text, then) => text ? void then() : "Type a name first.";
  const gone = (id, name) => ({ label:"Remove", tone:"danger", run(){ week(edits.removeItem(app.plan, id), `Removed ${name}`); } });
  const split = (id, text) => ({ label:"Split in two", run(){
    openSheet({ title:"Split in two", lead:`"${text}" stays as it is, and this goes beside it.`, focus:"text", fields:[{ name:"text", label:"The second job" }], saveLabel:"Add it",
      save:v => need(v.text, () => week(edits.splitItem(app.plan, id, v.text))) });
  } });

  /* ---- the one Add box ---- */
  const known = name => { const n = readAmount(name).name.toLowerCase(), s = app.state;
    return isFood(n) || !!(s.itemDefaults[n] && !s.itemDefaults[n].deleted) || [...s.pantry, ...s.staples].some(i => !i.deleted && String(i.name).toLowerCase()===n); };
  function goesTo(v){
    const day = v.date ? v.repeat ? "Every "+DAY_FULL[weekdayOf(v.date)] : dayName(v.date) : "", time = v.start ? (v.end && v.type==="shift" ? ` from ${clock(v.start)} to ${clock(v.end)}` : ` at ${clock(v.start)}`) : "";
    return { todo:day || "The List, under "+(AREAS[v.area]||AREAS.other), appt:(day||"Today")+time, shift:`${app.plan.member(v.who) ? app.plan.nameOf(v.who)+"'s" : "Someone's"} shifts. ${day||"Today"}${time}`, shop:"The shopping list",
      project:"A new project", note:"Notes", daily:{ morning:"The morning routine", night:"The night routine", each:"Any time, every day" }[v.part] }[v.type];
  }
  function openAdd(type, { on, who } = {}){
    const touched = new Set(type ? ["type"] : []), stores = app.state.stores;
    let guess = null;
    const work = v => {
      guess = guessAdd(v.text, app.plan, known);
      const now = { ...v }, take = (name, value) => { if(!touched.has(name)) now[name] = value; };
      take("type", v.text ? guess.type : "todo"); take("date", guess.date || on || ""); take("start", guess.start); take("end", guess.end); take("repeat", guess.repeat); take("part", guess.daily||"each"); take("area", guess.area);
      take("who", v.text ? guess.who : "both");
      if(now.type==="shift" && !app.plan.member(now.who) && !touched.has("who")) now.who = who || app.me;
      return now;
    };
    openSheet({ title:"Add", lead:"Say it your way and the app sorts it.", focus:"text", saveLabel:"Add it",
      fields:[{ name:"text", label:"What is it?", placeholder:type==="project" ? "Paint the hallway" : type==="shift" ? "Friday 5:30 pm" : "Dentist Wednesday 2 pm" }, { name:"goes", label:"It will go to", type:"note" },
        { name:"type", label:"Not right? Change it", type:"chips", value:type||"todo", options:TYPES }, whoField(who||"both", { show:v => !["shop","note"].includes(v.type) }),
        { name:"date", label:"Day", type:"date", show:v => ["todo","appt","shift"].includes(v.type) }, { name:"start", label:"Time", type:"time", show:v => ["appt","shift"].includes(v.type) },
        { name:"end", label:"Until", type:"time", show:v => v.type==="shift" }, { name:"repeat", label:"Every week", type:"check", show:v => ["todo","appt","shift"].includes(v.type) },
        { name:"area", label:"Part of the list", type:"select", value:"other", options:areaOptions, show:v => v.type==="todo" }, { name:"part", label:"When", type:"chips", value:"each", options:PARTS, show:v => v.type==="daily" },
        { name:"store", label:"Store", type:"select", value:"", options:[["","The usual one"], ...stores.map(s => [s, s])], show:v => v.type==="shop" && stores.length>0 }],
      onChange(v, name){ if(name && name!=="text") touched.add(name); const now = work(v); return { ...now, goes:goesTo(now) }; },
      save(v){
        if(!v.text && v.type!=="shift") return "Type something first.";
        const text = v.type===guess.type ? guess.text : v.type==="note" || guess.start && v.type!=="appt" ? v.text : guess.text, f = { ...v, text }, done = `Added to ${goesTo(v).replace(/^The /, "the ").replace(/^A new/, "a new")}`;
        if(v.type==="shop") return void app.cook(k => k.addLine(guess.type==="shop" ? guess.text : v.text, 1, v.store || undefined), "Added to the shopping list");
        if(v.type==="shift"){ if(!app.plan.member(v.who)) return "Pick who works."; f.text = ""; f.start = v.start || edits.usualStart(app.plan, v.who, v.date||todayISO()); }
        const steps = { todo:() => edits.saveTodo(app.plan, null, f), appt:() => edits.saveAppt(app.plan, null, { ...f, time:v.start }), shift:() => edits.saveShift(app.plan, null, f),
          project:() => edits.saveProject(app.plan, null, f), note:() => edits.addNote(text, app.me), daily:() => edits.saveRoutine(app.plan, null, { ...f, sec:v.part, scope:"daily" }) }[v.type]();
        if(v.type==="project") ui.folds[steps[0].put.id] = true;
        week(steps, done);
      } });
  }

  /* ---- opening something to change it ---- */
  const forms = {
    todo(t){
      const date = t.repeat ? [...Array(7)].map((_,i) => addDays(todayISO(), i)).find(d => weekdayOf(d)===t.day) : t.weekKey ? addDays(t.weekKey, t.day||0) : "";
      const move = by => ({ label:by<0 ? "Move up" : "Move down", run(){ week(edits.moveTodo(app.plan, t.id, by)); } });
      openSheet({ title:"To-do", fields:[{ name:"text", label:"What", value:t.text }, whoField(app.plan.whoOf(t.who)), { name:"date", label:"Day", type:"date", value:date, hint:"Leave empty to keep it on the List." },
          { name:"repeat", label:"Every week", type:"check", value:t.repeat }, { name:"area", label:"Part of the list", type:"select", value:AREAS[t.area] ? t.area : "other", options:areaOptions }],
        save:v => need(v.text, () => week(edits.saveTodo(app.plan, t.id, v))), more:[...(!date && !t.done ? [move(-1), move(1)] : []), split(t.id, t.text), gone(t.id, t.text)] });
    },
    appt(t){
      openSheet({ title:"Appointment", fields:[{ name:"text", label:"What", value:t.title }, whoField(app.plan.whoOf(t.who)), { name:"date", label:"Day", type:"date", value:t.date }, { name:"time", label:"Time", type:"time", value:t.time },
          { name:"repeat", label:"Every week", type:"check", value:t.repeat }, { name:"remind", label:"Remind us", type:"select", value:t.remind||"none", options:REMIND }],
        save:v => need(v.text, () => week(edits.saveAppt(app.plan, t.id, { ...v, date:v.date||t.date }))), more:[gone(t.id, t.title||"the appointment")] });
    },
    shift(t, on){
      const off = on && app.plan.skipped(t, on);
      openSheet({ title:"Shift", fields:[person(app.plan.shiftWho(t)), { name:"date", label:t.repeat ? "Starting" : "Day", type:"date", value:t.date }, { name:"start", label:"Starts", type:"time", value:t.start }, { name:"end", label:"Ends", type:"time", value:t.end, hint:"Can be left empty." },
          { name:"repeat", label:"Every week", type:"check", value:t.repeat }, { name:"text", label:"Note", value:t.label, placeholder:"Such as Training" }],
        save:v => void week(edits.saveShift(app.plan, t.id, { ...v, date:v.date||t.date })),
        more:[...(t.repeat && on ? [{ label:off ? "Working after all" : "Not this week", run(){ week(edits.skipShift(app.plan, t.id, on), off ? "The shift is back" : "Skipped just this week"); } }] : []), gone(t.id, "the shift")] });
    },
    tpl(t){
      openSheet({ title:{ morning:"Morning routine", night:"Night routine", each:"Every day", clean:"Cleaning, every "+DAY_FULL[t.scope] }[t.sec]||"Every week", fields:[{ name:"text", label:"What", value:t.text }, whoField(app.plan.whoOf(t.who))],
        save:v => need(v.text, () => week(edits.saveRoutine(app.plan, t.id, v))), more:[split(t.id, t.text), gone(t.id, t.text)] });
    },
    project(t){
      openSheet({ title:"Project", fields:[{ name:"text", label:"Name", value:t.title }, whoField(app.plan.whoOf(t.who))], save:v => need(v.text, () => week(edits.saveProject(app.plan, t.id, v))),
        more:[{ ...gone(t.id, `${t.title||"the project"} and its steps`), label:"Remove project" }] });
    },
    pstep(t){ stepForm(t.projectId, t); },
  };
  function stepForm(projectId, t){
    const project = app.plan.get(projectId)||{};
    openSheet({ title:t ? "Step" : "Add a step", lead:project.title||"", focus:t ? "" : "text", fields:[{ name:"text", label:"What", value:t && t.text }, whoField(t ? app.plan.stepWho(t) : app.plan.whoOf(project.who)),
        { name:"date", label:"Day", type:"date", value:t && t.schedISO, hint:"Can be left empty." }],
      saveLabel:t ? "Save" : "Add it", save:v => need(v.text, () => week(edits.saveStep(app.plan, t && t.id, { ...v, projectId }))), more:t ? [split(t.id, t.text), gone(t.id, t.text)] : [] });
  }

  return {
    tick(id, { on }){ week(edits.tick(app.plan, id, on||todayISO(), app.me)); },
    edit(id, { on }){ const t = app.plan.get(id); if(t && forms[t.kind]) forms[t.kind](t, on); },
    add(type, { on, who }){ openAdd(type, { on, who }); },
    addShift(who){ openAdd("shift", { who }); },
    addStep(projectId){ stepForm(projectId); },
    remove(id){ week(edits.removeItem(app.plan, id), "Removed"); },
    clearDone(){ const done = app.plan.list().filter(t => t.done); week(done.flatMap(t => edits.removeItem(app.plan, t.id)), `Cleared ${count(done.length, "job")}`); },
    planWeek(){ const steps = edits.planWeek(app.plan); week(steps, steps.length ? `Planned ${count(steps.length, "job")}` : ""); },
    planProject(id){ const steps = edits.planProject(app.plan, id); week(steps, `Picked days for ${count(steps.length, "step")}`); },
    unplanWeek(){ const steps = edits.unplanWeek(app.plan); week(steps, `${count(steps.length, "job")} back without a day`); },
    seen(id){ week(edits.seeNote(app.plan, id, app.me)); },
    /* what someone's part of Today says */
    person(id, { on }){
      const m = app.plan.member(id), day = DAY_FULL[weekdayOf(on)], spare = app.plan.spareTime(id, on), typed = spare && !spare.auto ? spare.text : "", care = app.plan.careFor(id, on).map(c => c.text).join("\n");
      openSheet({ title:`${m.name} on ${day}s`, lead:"What you write here shows every week on this day.", fields:[{ name:"note", label:"About the day", value:app.plan.dayNote(id, on), placeholder:"Such as Church in the morning" },
          { name:"spare", label:spare ? spare.label : app.plan.original ? "Furniture" : "Spare time", value:typed, placeholder:spare && spare.auto ? spare.text : "", hint:"Leave empty and it follows the day rules." },
          { name:"care", label:"Always on this day, one per line", type:"area", rows:3, value:care }],
        save(v){ week([...edits.saveDayLine(app.plan, id, on, "note", v.note), ...(v.spare===typed ? [] : edits.saveDayLine(app.plan, id, on, "furniture", v.spare)), ...edits.saveCareLines(app.plan, id, on, v.care)]); },
        more:[...app.plan.shiftsOn(on, id).concat(app.plan.skippedOn(on).filter(s => app.plan.shiftWho(s)===id)).map(s => ({ label:"Shift"+(s.start ? ", "+clock(s.start) : ""), run(){ forms.shift(s, on); } })),
          { label:"Add a shift", run(){ openAdd("shift", { who:id, on }); } }, { label:"Day rules", run(){ location.hash = "person-"+id; } }] });
    },
    /* the child's tab */
    childDay(day){
      const d = Number(day), iso = addDays(mondayOf(todayISO()), d), now = app.plan.childDay(iso), boxes = app.plan.toyBoxes();
      openSheet({ title:`${app.plan.childName} on ${DAY_FULL[d]}s`, fields:[{ name:"am", label:"Morning", value:now.am }, { name:"pm", label:"Afternoon", value:now.pm },
          ...(boxes.length ? [{ name:"box", label:"Toy box this "+DAY_FULL[d], type:"select", value:now.box ? now.box.id : "", options:boxes.map(b => [b.id, b.name||"Toy box"]) }] : [])],
        save(v){ week([...edits.saveChildDay(d, v.am, v.pm), ...(v.box && v.box!==(now.box||{}).id ? edits.pinBox(app.plan, d, v.box) : [])]); } });
    },
    toyBox(id){
      const t = app.plan.get(id);
      openSheet({ title:t ? "Toy box" : "Add a box", fields:[{ name:"name", label:"Name", value:t && t.name }, { name:"items", label:"What's in it, one per line", type:"area", rows:6, value:t && (t.items||[]).join("\n") }],
        save:v => need(v.name, () => { ui.folds.boxes = true; week(edits.saveToyBox(app.plan, t && t.id, v.name, v.items)); }), more:t ? [gone(t.id, t.name||"the box")] : [] });
    },
    shuffle(){ week(edits.shuffleBoxes(app.plan), "Shuffled"); },
    childName(){
      const now = app.plan.childName;
      openSheet({ title:now ? "The child's tab" : "Add a child", fields:[{ name:"name", label:"Name", value:now, hint:now ? "Empty hides the tab. What's in it is kept." : "Adds a tab for their days, toy boxes and things to do." }], save(v){ week(edits.saveChildName(v.name)); } });
    },
    /* people and their rules */
    editPerson(id){
      const { members, everyone } = app.plan, m = app.plan.member(id), COLORS = ["Blue","Pink","Green","Gold","Purple","Teal"], free = COLORS.findIndex((_,i) => !members.some(x => x.color===i));
      openSheet({ title:m ? m.name : "Add a person", focus:m ? "" : "name", fields:[{ name:"name", label:"Name", value:m && m.name }, { name:"color", label:"Color", type:"chips", value:String(m ? m.color : Math.max(0, free)), options:COLORS.map((c,i) => [String(i), c]) }],
        save:v => need(v.name, () => { const p = { id:m && m.id, name:v.name, color:Number(v.color) }; week(edits.savePeople(app.plan, m ? members.map(x => x.id===m.id ? p : x) : [...members, p])); }),
        more:m && members.length>2 && m.id!==app.me && !["ben","lindsay"].includes(m.id) ? [{ label:"Remove", tone:"danger", run(){
          ask(`Remove ${m.name}?`, `Their jobs go to ${everyone.toLowerCase()} and their shifts are deleted.`, "Remove", () => week(edits.savePeople(app.plan, members.filter(x => x.id!==m.id)), `Removed ${m.name}`)); } }] : [] });
    },
    rule(key, { by }){
      const r = app.plan.rules(ui.person)||{}, usual = { longDay:8.5, freeHours:4 }[key], now = r[key]>0 ? r[key] : usual;
      week(edits.saveRules(app.plan, ui.person, { ...r, [key]:Math.min(16, Math.max(1, now+Number(by))) }));
    },
    wording(id){
      const r = app.plan.rules(id)||{}, line = (name, label, placeholder) => ({ name, label, placeholder, value:r[name] });
      openSheet({ title:"Change the wording", lead:"Empty lines are worked out from the shifts.", fields:[line("rowLabel", "Name of the spare-time job", app.plan.original ? "Furniture" : "Study, workshop, garden"), line("night", "Before an evening shift", "Rest before work"), line("recovery", "The day after", "Rest"), line("day", "On a day shift", "An hour in the evening"), line("free", "On a free day", "About 4 hours")],
        save(v){ week(edits.saveRules(app.plan, id, { ...r, ...v })); } });
    },
    /* a photo of a work schedule */
    schedule(shifts, who){
      const list = shifts.filter(s => s && /^\d{4}-\d\d-\d\d$/.test(s.date||"")), have = s => app.plan.shiftsOn(s.date, who).some(x => x.start===s.start);
      if(!list.length) return "No shifts found. Try a clearer photo.";
      openSheet({ title:`${app.plan.nameOf(who)}'s shifts`, lead:"Untick anything that's wrong, then add them.", saveLabel:"Add these",
        fields:list.map((s,i) => ({ name:"s"+i, type:"check", value:!have(s), label:`${shortDate(s.date)}, ${clock(s.start)||"time not set"}${s.end ? " to "+clock(s.end) : ""}${s.label ? ", "+s.label : ""}`, hint:have(s) ? "Already there" : "" })),
        save(v){ const pick = list.filter((_,i) => v["s"+i]); if(!pick.length) return "Nothing is ticked."; week(edits.addScannedShifts(pick, who), `Added ${count(pick.length, "shift")}`); } });
    },
  };
}
