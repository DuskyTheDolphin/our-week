/* Changes to the Week side of the plan.
 *
 * Each function looks at a plan and returns a list of steps, changing nothing
 * itself: { put:doc } saves a whole document, { edit:id, fields } changes some
 * of its fields (undefined removes one), { drop:id } deletes it. The store
 * carries them out, and undoSteps() works out how to take them back. Documents
 * keep the current app's shape (../../app.js), which reads the same plan. */
import { addDays, mondayOf, todayISO, weekdayOf } from "./dates.js";
import { AREAS, MAX_MEMBERS, cleanName, isNightShift, makePlan } from "./plan.js";
import { classify, namedIn, pullDay, stepWho } from "./sorting.js";

export const newId = prefix => prefix+":"+Date.now()+Math.random().toString(36).slice(2,6);
const byOrder = (a,b) => (a.order||0)-(b.order||0);
const nextOrder = list => list.length ? Math.max(...list.map(x => x.order||0))+1 : 0;

/* ---- carrying steps out, and back ---- */
export function applySteps(items, steps){
  const next = { ...items };
  steps.forEach(s => {
    if(s.put) next[s.put.id] = s.put;
    else if(s.drop) delete next[s.drop];
    else if(next[s.edit]){
      const doc = { ...next[s.edit], ...s.fields };
      Object.keys(s.fields).forEach(k => { if(s.fields[k]===undefined) delete doc[k]; });
      next[s.edit] = doc;
    }
  });
  return next;
}
export const undoSteps = (items, steps) => [...steps].reverse().map(s => {
  const id = s.put ? s.put.id : s.drop || s.edit, was = items[id];
  if(!was) return { drop:id };
  if(!s.edit) return { put:was };
  return { edit:id, fields:Object.fromEntries(Object.keys(s.fields).map(k => [k, was[k]])) };
});

/* Starter content is marked gone instead of deleted, or the current app would add it back. */
const fromStarter = t => t.seed || /^(s:|info:|care:|clean:|tpl:)/.test(t.id) || /^toyset:\d+$/.test(t.id);
const remove = t => fromStarter(t) ? { edit:t.id, fields:{ _gone:true, done:true } } : { drop:t.id };
export function removeItem(plan, id){
  const t = plan.items[id]; if(!t) return [];
  return [...(t.kind==="project" ? plan.steps(id).map(s => ({ drop:s.id })) : []), remove(t)];
}

/* ---- ticking ---- */
const mark = (plan, id, doc) => plan.items[id] ? [{ drop:id }] : [{ put:{ id, done:true, ...doc } }];
const flip = (t, me) => [{ edit:t.id, fields:{ done:!t.done, doneBy:t.done ? null : me||null } }];
export function tick(plan, id, iso, me){
  const t = plan.items[id]; if(!t) return [];
  const week = mondayOf(iso), by = me||null;
  if(t.kind==="tpl") return mark(plan, "k:"+week+":"+weekdayOf(iso)+":"+id, { kind:"check", who:t.who||null, by });
  if(t.kind==="todo" && t.repeat) return mark(plan, "tdone:"+id+":"+week, { kind:"tdone", by });
  if(t.kind==="appt" && t.repeat) return mark(plan, "adone:"+id+":"+week, { kind:"adone", by });
  return flip(t, me);
}
export const skipShift = (plan, id, iso) => mark(plan, "shiftskip:"+id+":"+mondayOf(iso), { kind:"shiftskip" });

/* ---- adding and changing ----
   f is what a form holds; id is null for something new. */
const onDay = iso => iso ? { weekKey:mondayOf(iso), day:weekdayOf(iso) } : { weekKey:null, day:null };
const save = (id, fields, fresh) => id ? [{ edit:id, fields }] : [{ put:{ ...fresh, ...fields } }];
const when = f => f.repeat ? { repeat:true, weekKey:null, day:weekdayOf(f.date||todayISO()) } : { repeat:false, ...onDay(f.date) };

export const saveTodo = (plan, id, f) => save(id, { text:f.text, who:f.who, area:AREAS[f.area] ? f.area : "other", ...when(f), ...(id && { autoPlanned:undefined }) },
  { id:newId("c"), kind:"todo", done:false, order:Date.now() });
export const saveAppt = (plan, id, f) => save(id, { title:f.text, who:f.who, date:f.date||todayISO(), time:f.time||"", repeat:!!f.repeat, remind:f.remind||"morning" },
  { id:newId("appt"), kind:"appt", done:false });
export const saveShift = (plan, id, f) => save(id, { label:f.text||"", who:f.who, date:f.date||todayISO(), start:f.start||"", end:f.end||"", repeat:!!f.repeat },
  { id:newId("shift"), kind:"shift" });
/* routines and cleaning: sec is morning, night, each or clean; scope is "daily" or a weekday */
export const saveRoutine = (plan, id, f) => save(id, { text:f.text, who:f.who, ...(id ? {} : { sec:f.sec, scope:f.scope, order:nextOrder(plan.templates(f.sec, f.scope)) }) },
  { id:newId("u"), kind:"tpl", check:true });
/* the wording picks who until someone chooses by hand */
export function saveProject(plan, id, f){
  const was = plan.items[id]||{ who:"both" }, byHand = was.whoManual || f.who!==was.who;
  return save(id, { title:f.text, who:byHand ? f.who : classify(f.text, plan).who, ...(byHand && { whoManual:true }) },
    { id:newId("proj"), kind:"project", order:plan.projects().length, ts:Date.now() });
}
export function saveStep(plan, id, f){
  const project = plan.items[f.projectId]||{}, was = plan.items[id]||{ who:project.who||"both" }, byHand = was.whoManual || f.who!==was.who;
  return save(id, { text:f.text, schedISO:f.date||null, who:byHand ? f.who : stepWho(f.text, project.who, plan), ...(byHand && { whoManual:true }), ...(id && { autoPlanned:undefined }) },
    { id:newId("pstep"), kind:"pstep", projectId:f.projectId, done:false, order:nextOrder(plan.steps(f.projectId)) });
}
/* a second item beside this one, when one job turns out to be two */
export function splitItem(plan, id, text){
  const { _gone, seed, autoPlanned, ...t } = plan.items[id];
  return [{ put:{ ...t, id:newId(t.kind==="todo" ? "c" : t.kind==="pstep" ? "pstep" : "u"), text, order:(t.order||0)+0.5, done:false, ...(t.kind==="pstep" && { schedISO:null }) } }];
}
/* What someone's day card says: field is "note" for the line about the day, or
   "furniture" for their spare-time job. These hold for that weekday every week. */
export function saveDayLine(plan, mid, iso, field, text){
  const second = mid==="lindsay", day = weekdayOf(iso);
  const id = field==="furniture" ? "info:"+day+":furniture"+(second ? "" : ":"+mid) : second ? "info:"+day+":headline" : "info:"+day+":note:"+mid;
  if((plan.get(id)||{ text:"" }).text===text) return [];
  return [{ put:{ ...plan.items[id], id, kind:"info", weekday:day, field:field==="note" && second ? "headline" : field, mid:second ? null : mid, text, _gone:false } }];
}
/* the things someone does every week on that day, one per line */
export function saveCareLines(plan, mid, iso, text){
  const was = plan.careFor(mid, iso), now = String(text||"").split("\n").map(s => s.trim()).filter(Boolean), day = weekdayOf(iso), order = nextOrder(plan.templates("care", day));
  return [...now.flatMap((line, i) => !was[i] ? [{ put:{ id:newId("u"), kind:"tpl", sec:"care", scope:day, mid, check:false, icon:"i-paw", text:line, order:order+i } }]
    : was[i].text===line ? [] : [{ edit:was[i].id, fields:{ text:line } }]), ...was.slice(now.length).map(remove)];
}
export function saveRules(plan, mid, f){
  const doc = { ...plan.rules(mid), id:"rules:"+mid, kind:"rules", mid, rowLabel:cleanName(f.rowLabel) };
  ["night","recovery","day","free"].forEach(k => { doc[k] = String(f[k]||"").trim().slice(0,80); });
  [["freeHours", f.freeHours],["longDay", f.longDay]].forEach(([k, v]) => { if(Number(v)>0) doc[k] = Number(v); else delete doc[k]; });
  return [{ put:doc }];
}
/* the start time to offer: their last shift on that weekday, else their last one */
export function usualStart(plan, mid, iso){
  const mine = Object.values(plan.items).filter(t => t.kind==="shift" && !t._gone && t.start && t.date && plan.shiftWho(t)===mid);
  const same = mine.filter(s => weekdayOf(s.date)===weekdayOf(iso));
  const last = (same.length ? same : mine).sort((a,b) => b.date.localeCompare(a.date))[0];
  return last ? last.start : plan.original ? ({ 4:"16:00" }[weekdayOf(iso)] || "17:30") : "09:00";
}
/* up or down among open jobs for the same person in the same section */
export function moveTodo(plan, id, by){
  const t = plan.items[id], group = x => plan.whoOf(x.who)+"|"+(x.area||"other");
  const all = plan.list().filter(x => !x.done && group(x)===group(t));
  const from = all.findIndex(x => x.id===id), to = from+by;
  if(from<0 || to<0 || to>=all.length) return [];
  all.splice(to, 0, all.splice(from, 1)[0]);
  return all.flatMap((x,i) => x.order===i ? [] : [{ edit:x.id, fields:{ order:i } }]);
}

/* ---- notes ---- */
export const addNote = (text, me) => [{ put:{ id:newId("note"), kind:"note", text, by:me||"both", ts:Date.now(), seenBy:null } }];
export const seeNote = (plan, id, me) => [{ edit:id, fields:{ seenBy:{ ...plan.seenBy(plan.items[id]), [me]:Date.now() } } }];

/* ---- Plan my week ----
   Undated jobs go on the first day with room, from today. A day holds four jobs
   per person, two if they work, none the day after a night shift. */
const DAY_ROOM = 4, STEPS_A_DAY = 2;
export function placeJobs(items, ids){
  const work = structuredClone(items), plan = makePlan(work), steps = [];
  const jobs = Object.values(work).filter(t => !t._gone && !t.done);
  const room = (mid, iso) => plan.shiftsOn(addDays(iso, -1), mid).some(isNightShift) ? 0 : plan.shiftsOn(iso, mid).length ? DAY_ROOM-2 : DAY_ROOM;
  const load = (mid, iso) => {
    const week = mondayOf(iso), day = weekdayOf(iso), theirs = who => [mid, "both"].includes(who||"both");
    return plan.templates("clean", day).filter(t => theirs(t.who)).length + jobs.filter(t =>
      t.kind==="todo" ? (t.repeat ? t.day===day : t.weekKey===week && t.day===day) && theirs(t.who)
      : t.kind==="pstep" ? !!t.schedISO && plan.stepDay(t)===iso && theirs(t.who||(work[t.projectId]||{}).who)
      : t.kind==="appt" && (t.repeat ? weekdayOf(t.date)===day : t.date===iso) && theirs(t.who)).length;
  };
  const stepsThen = (pid, iso) => jobs.filter(t => t.kind==="pstep" && t.projectId===pid && t.schedISO && plan.stepDay(t)===iso).length;
  ids.map(id => work[id]).forEach(t => {
    const who = t.who || (t.kind==="pstep" && (work[t.projectId]||{}).who) || "both", people = who==="both" ? plan.members.map(m => m.id) : [who];
    for(let i=0, iso=todayISO(); i<400; i++, iso=addDays(iso, 1)){
      if(t.kind==="pstep" && stepsThen(t.projectId, iso)>=STEPS_A_DAY) continue;
      if(!people.every(p => load(p, iso)<room(p, iso))) continue;
      const fields = { ...(t.kind==="pstep" ? { schedISO:iso } : onDay(iso)), autoPlanned:true };
      Object.assign(t, fields); steps.push({ edit:t.id, fields });
      break;
    }
  });
  return steps;
}
export const planWeek = plan => placeJobs(plan.items, plan.unplanned().map(t => t.id));
export const planProject = (plan, pid) => placeJobs(plan.items, plan.steps(pid).filter(s => !s.done && !s.schedISO).map(s => s.id));
export const unplanWeek = plan => plan.autoPlanned().map(t => ({ edit:t.id, fields:{ ...(t.kind==="pstep" ? { schedISO:null } : onDay(null)), autoPlanned:undefined } }));
/* unfinished jobs from past weeks come along to this one */
export const rollForward = plan => Object.values(plan.items)
  .filter(t => t.kind==="todo" && !t._gone && !t.done && !t.repeat && t.weekKey && t.weekKey<mondayOf(todayISO()))
  .map(t => ({ edit:t.id, fields:{ weekKey:mondayOf(todayISO()) } }));

/* ---- things arriving from outside: Siri, an import, a scan, a backup ---- */
const realDay = iso => /^\d{4}-\d\d-\d\d$/.test(iso||"") && !isNaN(new Date(iso+"T00:00:00")) ? iso : null;
export function importTask(plan, o){
  if(typeof o==="string") o = { text:o };
  const raw = String((o && o.text) || "").trim(); if(!raw) return [];
  const { text, iso } = pullDay(raw), auto = classify(text, plan);
  return [{ put:{ id:newId("c"), kind:"todo", text, who:plan.member(o.who) || o.who==="both" ? o.who : auto.who, area:AREAS[o.area] ? o.area : auto.area,
    done:false, ...onDay(realDay(o.date) || iso), order:Date.now() } }];
}
export const importTasks = (plan, list) => (Array.isArray(list) ? list : []).flatMap(o => importTask(plan, o));
export const fromSiri = (plan, data) => String((data && (data.text||data.name)) || "").split(",").flatMap(text => importTask(plan, { ...data, text }));
export const addScannedShifts = (list, who) => list.map(s => ({ put:{ id:newId("shift"), kind:"shift", who, label:s.label||"", date:s.date, start:s.start||"", end:s.end||"", repeat:false } }));
export const restoreItems = items => Object.values(items||{}).filter(d => d && d.id && d.kind && !String(d.id).includes("/")).map(d => ({ put:d }));

/* ---- people ---- */
export function savePeople(plan, people){
  const list = people.filter(p => p.id || cleanName(p.name)).slice(0, MAX_MEMBERS).map((p,i) => ({ id:p.id || "p"+Math.random().toString(36).slice(2,7), name:cleanName(p.name) || "Person "+(i+1), color:p.color }));
  const gone = plan.members.filter(m => !list.some(p => p.id===m.id)).map(m => m.id);
  /* someone removed: their jobs become everyone's and their shifts go */
  const steps = Object.values(plan.items).filter(t => !t._gone).flatMap(t =>
    t.kind==="shift" ? (gone.includes(plan.shiftWho(t)) ? [{ drop:t.id }] : []) : gone.includes(t.who) ? [{ edit:t.id, fields:{ who:"both" } }] : []);
  return [...steps, { put:{ id:"meta:members", kind:"members", list } },
    { put:{ ...plan.items["meta:names"], id:"meta:names", kind:"names", ben:list[0].name, lindsay:list[1].name } }];
}
/* The first documents of a new family, enough for every screen to have something in it. */
export function newFamily(names, child){
  const list = names.map(cleanName).filter(Boolean).slice(0, MAX_MEMBERS).map((name,i) => ({ id:i===0 ? "ben" : i===1 ? "lindsay" : "p"+(i+1), name, color:i }));
  const cleaning = ["Kitchen counters and floor","Bathrooms","Floors","Bedrooms and fresh sheets","Living room","Catch up and outside jobs","Rest day"];
  const docs = [{ id:"meta:members", kind:"members", list }, { id:"meta:names", kind:"names", ben:list[0].name, lindsay:list[1].name, noteLabel:"Notes" },
    { id:"meta:child", kind:"child", name:cleanName(child) },
    ...cleaning.map((text,w) => ({ id:"clean:"+w, kind:"tpl", sec:"clean", scope:w, check:true, who:"both", text, order:0 })),
    { id:"tpl:morning:m0", kind:"tpl", sec:"morning", scope:"daily", check:true, who:"both", text:"Make the beds", order:0 },
    { id:"tpl:night:n0", kind:"tpl", sec:"night", scope:"daily", check:true, who:"both", text:"Tidy the kitchen", order:0 },
    /* these stop the current app adding the first family's starter plan */
    ...["seed:planv1","tpl:tpl2","shiftseed:v1","sam:v1"].map(k => ({ id:"meta:"+k, kind:"meta", done:true }))];
  return docs.map(put => ({ put }));
}

/* ---- children ---- */
const tidy = (s, n) => String(s||"").replace(/[<>]/g, "").trim().slice(0, n);
export const saveChildName = name => [{ put:{ id:"meta:child", kind:"child", name:cleanName(name) } }];
export const saveChildDay = (day, am, pm) => [{ put:{ id:"samplan:"+day, kind:"samplan", day, am:tidy(am,120), pm:tidy(pm,120) } }];
export function saveToyBox(plan, id, name, lines){
  return save(id, { name:tidy(name,28)||"Toy box", items:String(lines||"").split("\n").map(s => tidy(s,60)).filter(Boolean).slice(0,40) },
    { id:newId("toyset"), kind:"toyset", order:nextOrder(plan.toyBoxes()) });
}
const boxes = plan => ({ offset:0, ...plan.get("meta:samboxes"), id:"meta:samboxes", kind:"samboxes" });
export const shuffleBoxes = plan => [{ put:{ ...boxes(plan), offset:(boxes(plan).offset||0)+1, ow:mondayOf(todayISO()), ovr:{} } }];
/* a box chosen by hand for one day of this week */
export function pinBox(plan, day, id){
  const now = boxes(plan), week = mondayOf(todayISO());
  return [{ put:{ ...now, ow:week, ovr:{ ...(now.ow===week ? now.ovr : {}), [day]:id } } }];
}
