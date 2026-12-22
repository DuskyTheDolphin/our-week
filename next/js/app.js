/* Puts the plan on screen: which page is showing, what's open, and what taps do.
   The buttons themselves are in week-actions.js, kitchen-actions.js and
   settings-actions.js; each gets the app object below to work with. */
import { addDays, mondayOf, todayISO } from "./dates.js";
import { PlanError, say } from "./errors.js";
import { kitchenActions } from "./kitchen-actions.js";
import { undoChange, normalize } from "./kitchen-merge.js";
import * as food from "./kitchen-views.js";
import { makeKitchen } from "./kitchen.js";
import { makePlan } from "./plan.js";
import { reminderState, stopReminders, wanted } from "./reminders.js";
import { settingsActions } from "./settings-actions.js";
import * as setup from "./settings-views.js";
import { closeSheet, sheetMore } from "./sheet.js";
import { changeKitchen, follow, forget, join, readPhoto, savedPlan, saveSteps, session, start } from "./store.js";
import { count } from "./ui.js";
import * as views from "./views.js";
import { weekActions } from "./week-actions.js";
import { addNote, applySteps, fromSiri, newFamily, rollForward, undoSteps } from "./week-edits.js";

const SCREENS = { today:views.today, week:views.week, list:views.todoList, projects:views.projects, child:views.child, notes:views.notes,
  kitchen:food.shop, meals:food.meals, pantry:food.pantry, recipes:food.recipes, spending:food.spending,
  settings:setup.settings, person:setup.person, people:setup.people, stores:setup.stores };
const root = document.getElementById("app"), toastBox = document.getElementById("toast"), paper = document.getElementById("paper");

const START = { folds:{}, serves:{}, who:"all", store:null, find:"", aisles:"", recipes:"all", problem:"", code:"", step:"" };
const ui = { day:todayISO(), week:mondayOf(todayISO()), sort:"smart", person:"", idea:0, busy:false, startedHere:false, reminders:"off", prefs:wanted(), ...START };
ui.sort = views.SORTS.some(([id]) => id===localStorage.getItem("ow-projsort")) ? localStorage.getItem("ow-projsort") : "smart";
let data = null, stop = null, shown = "", seenDay = todayISO(), rolled = "";

function route(){
  const hash = location.hash.slice(1), day = /^day-(\d{4}-\d\d-\d\d)$/.exec(hash), who = /^person-(.+)$/.exec(hash);
  if(day){ ui.day = day[1]; return "today"; }
  if(who && data.plan.member(who[1])){ ui.person = who[1]; return "person"; }
  if(hash==="child" && data.plan.childName) return "child";
  if(SCREENS[hash] && !["today","person","child"].includes(hash)) return hash;
  ui.day = todayISO(); return "today";
}
function setData(items, kitchen){
  const state = normalize(kitchen), plan = makePlan(items);
  plan.copiedAt = items["meta:mk2copy"] && items["meta:mk2copy"].ts;
  ui.startedHere = !!items["meta:mk2home"];
  data = { plan, state, kitchen:makeKitchen(state), raw:kitchen };
}

/* Redraws the whole screen, then puts back what someone was typing and where they were. */
function draw(){
  const at = document.activeElement, inRoot = at && root.contains(at) ? at : null, focus = inRoot ? { id:at.id, ...at.dataset } : {};
  const typed = [...root.querySelectorAll("input[id]")].map(i => [i.id, i.value, i===at ? [i.selectionStart, i.selectionEnd] : null]), same = location.hash===shown;
  if(!session.code) root.innerHTML = setup.welcome({ ui });
  else if(!data) root.innerHTML = setup.loading();
  else if(!data.plan.member(session.me)) root.innerHTML = setup.whoAreYou(data);
  else {
    const screen = route(), top = same ? (root.querySelector("main")||{}).scrollTop||0 : 0;
    root.innerHTML = SCREENS[screen]({ ...data, me:session.me, ui, place:session.place })+views.tabs(screen, data.plan);
    root.querySelector("main").scrollTop = top;
  }
  if(same) typed.forEach(([id, value, caret]) => {
    const i = document.getElementById(id); if(!i) return;
    i.value = value;
    if(caret){ i.focus({ preventScroll:true }); i.setSelectionRange(...caret); }
  });
  if(same && focus.act){
    const again = [...root.querySelectorAll(`[data-act="${focus.act}"]`)].find(b => b.dataset.value===focus.value && b.dataset.by===focus.by);
    if(again) again.focus({ preventScroll:true });
  }
  shown = location.hash;
}

let toastTimer, undo = null;
const quiet = () => toastBox.classList.remove("show");
function toast(text, back=null, ms=back ? 8000 : 3500){
  if(!text) return;
  undo = back;
  toastBox.innerHTML = '<span></span>'+(back ? '<button data-act="undo">Undo</button>' : "");
  toastBox.firstChild.textContent = text; toastBox.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(quiet, ms);
}

/* ---- changing things ---- */
const notSaved = e => { console.error(e); toast("That change didn't save. Try again."); };
/* carry out steps on the Week side; said is the message, which comes with Undo */
function week(steps, said){
  if(!steps.length) return;
  const back = undoSteps(data.plan.items, steps);
  setData(applySteps(data.plan.items, steps), data.raw); draw();
  saveSteps(steps, notSaved);
  if(said) toast(said, () => week(back));
}
/* change the kitchen; said can be a message or a function of the result */
function cook(change, said){
  const { before, changes, result, listed } = changeKitchen(change);
  const text = [typeof said==="function" ? said(result) : said, listed.length && `${listed.length>2 ? count(listed.length, "thing") : listed.join(" and ")} ${listed.length>1 ? "are" : "is"} running low and went on the list`].filter(Boolean).join(". ");
  if(text) toast(text, () => changeKitchen(k => undoChange(k.state, before, changes), { tidy:false }));
  return result;
}

/* ---- opening and leaving ---- */
function open(){
  const saved = savedPlan();
  data = null; rolled = "";
  if(saved) setData(saved.items, saved.kitchen);
  draw();
  if(stop) stop();
  stop = follow(now => {
    if(now.error) return toast("Couldn't sync. Showing the last copy on this phone.");
    setData(now.items, now.kitchen);
    if(now.synced && rolled!==todayISO()){ rolled = todayISO(); newDay(); }
    draw();
  }, arrived);
}
/* once a day: bring unfinished jobs along, and keep the clock reminders run on right */
function newDay(){
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone, was = data.plan.items["meta:tz"];
  week([...rollForward(data.plan), ...(zone && (!was || was.tz!==zone) ? [{ put:{ id:"meta:tz", kind:"tz", tz:zone, ts:Date.now() } }] : [])]);
}
/* something told to Siri */
function arrived(kind, said){
  if(kind==="food") cook(k => k.addLine(said.name, Number(said.qty)||1), a => a.length===1 ? `Added ${a[0].name}` : `Added ${a.length} things`);
  else { const steps = fromSiri(data.plan, said); week(steps, `Added ${count(steps.length, "job")}`); }
}
async function leave(){
  closeSheet(); quiet();
  await stopReminders().catch(() => {});
  if(stop) stop();
  stop = null; data = null; session.clear(); forget();
  Object.assign(ui, START, { folds:{}, serves:{}, reminders:"off" });
  history.replaceState(null, "", location.pathname);
  draw();
}

/* ---- the phone itself ---- */
/* resolves to null if nothing is picked */
const choose = accept => new Promise(done => {
  const input = Object.assign(document.createElement("input"), { type:"file", accept, hidden:true });
  input.addEventListener("change", () => { done(input.files[0]||null); input.remove(); });
  input.addEventListener("cancel", () => { done(null); input.remove(); });
  document.body.append(input); input.click();
});
async function photo(){
  const file = await choose("image/*"); if(!file) return null;
  const url = URL.createObjectURL(file), img = new Image();
  try { img.src = url; await img.decode(); } catch(e){ throw new PlanError("Couldn't open that photo."); } finally { URL.revokeObjectURL(url); }
  const scale = Math.min(1, 1600/Math.max(img.naturalWidth, img.naturalHeight)), canvas = document.createElement("canvas");      // small enough to send quickly, sharp enough to read
  canvas.width = Math.round(img.naturalWidth*scale); canvas.height = Math.round(img.naturalHeight*scale);
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  return { image:canvas.toDataURL("image/jpeg", 0.82).split(",")[1], mediaType:"image/jpeg" };
}
async function read(ask){
  const { data, left } = await readPhoto(ask);
  if(left!=null && left<=10) setTimeout(() => toast(`${count(left, "scan")} left this month`), 1500);
  return data;
}

const app = {
  get plan(){ return data.plan; }, get kitchen(){ return data.kitchen; }, get state(){ return data.state; }, get me(){ return session.me; },
  ui, week, cook, draw, toast, quiet, open, leave, photo, read,
  async file(){ const f = await choose(".json,.txt,application/json,text/plain"); return f ? f.text() : null; },
  async copy(text){ try { await navigator.clipboard.writeText(text); return true; } catch(e){ return false; } },
  print(){ paper.innerHTML = setup.paper({ ...data, ui }); window.print(); },
  run:(act, ...args) => actions[act](...args),
};
const pick = key => value => { ui[key] = value; draw(); };
const actions = {
  ...weekActions(app), ...kitchenActions(app), ...settingsActions(app),
  closeSheet, sheetMore,
  undo(){ const back = undo; undo = null; quiet(); if(back) back(); },
  fold(value, more, el){ ui.folds[value] = el.getAttribute("aria-expanded")!=="true"; draw(); },
  who:pick("who"),
  sort(value){ localStorage.setItem("ow-projsort", value); pick("sort")(value); },
  week(value){ ui.week = addDays(ui.week, Number(value)); draw(); },
  idea(){ ui.idea++; draw(); },
  welcome(step){ Object.assign(ui, { step, problem:"", code:ui.code||session.liveCode }); draw(); },
};
document.addEventListener("click", e => {
  const el = e.target.closest("[data-act]"); if(!el) return;
  const { act, value, ...more } = el.dataset;
  Promise.resolve(actions[act](value, more, el)).catch(err => toast(say(err)));
});

/* ---- typing: forms by id ---- */
const enter = async (form, go) => {
  if(ui.busy) return;
  Object.assign(ui, { problem:"", busy:true }); draw();
  try { await go(); Object.assign(ui, { busy:false, step:"" }); open(); }
  catch(err){ Object.assign(ui, { busy:false, problem:say(err) }); draw(); }
};
const forms = {
  join(form){ ui.code = form.elements.code.value; enter(form, () => join(ui.code)); },
  start(form){
    const get = name => form.elements[name].value.trim(), others = get("others").split(/,|\s+and\s+/i).map(s => s.trim()).filter(Boolean);
    if(!get("first") || !others.length){ ui.problem = "Add your name and at least one other person's."; return draw(); }
    const steps = newFamily([get("first"), ...others], get("child"));
    enter(form, async () => { await start(steps); session.me = steps[0].put.list[0].id; toast("Welcome! Invite the others from Settings.", null, 8000); });
  },
  newnote(form){ const text = form.elements.text.value.trim(); if(text){ form.reset(); week(addNote(text, session.me)); } },
  recipebar(){ document.activeElement.blur(); },
};
/* the add bars hand their words to the action with the same name */
const addWith = form => { const text = form.elements.text.value.trim(); if(!text) return; form.elements.text.value = ""; ui.find = ""; actions[form.id](text); draw(); };
document.addEventListener("submit", e => {
  if(!root.contains(e.target)) return;
  e.preventDefault(); (forms[e.target.id]||addWith)(e.target);
});
root.addEventListener("input", e => { if(/^(shop|pantry|recipe)bar-text$/.test(e.target.id)){ ui.find = e.target.value; draw(); } });

window.addEventListener("hashchange", () => { closeSheet(); ui.find = ""; if(!/^#(week|meals)$/.test(location.hash)) ui.week = mondayOf(todayISO()); invited(); draw(); if(data && location.hash==="#settings") checkReminders(); });
const checkReminders = () => reminderState().then(now => { ui.reminders = now; ui.prefs = wanted(); draw(); });
/* an invite link carries the code; it's taken out of the address straight away */
function invited(){
  const code = /^#join=(.+)$/.exec(location.hash); if(!code) return;
  history.replaceState(null, "", location.pathname);
  if(!session.code) Object.assign(ui, { step:"join", code:decodeURIComponent(code[1]) });
}
/* left open overnight: move on to the new day */
document.addEventListener("visibilitychange", () => {
  if(document.hidden || seenDay===todayISO()) return;
  seenDay = todayISO(); ui.week = mondayOf(seenDay); if(data) newDay(); draw();
});

invited();
if(session.code) open(); else draw();
checkReminders();
if("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
