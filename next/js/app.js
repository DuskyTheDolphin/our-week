/* Puts the plan on screen: which page is showing, what's open, and taps. */
import { addDays, mondayOf, todayISO } from "./dates.js";
import { makePlan } from "./plan.js";
import { makeKitchen } from "./kitchen.js";
import { PlanError, follow, forget, join, refreshCopy, savedPlan, session } from "./store.js";
import * as views from "./views.js";

const SCREENS = { today:views.today, week:views.week, list:views.todoList, projects:views.projects, kitchen:views.shop,
  meals:views.meals, pantry:views.pantry, recipes:views.recipes, child:views.child, notes:views.notes, settings:views.settings };
const root = document.getElementById("app"), toastBox = document.getElementById("toast");

const ui = { day:todayISO(), week:mondayOf(todayISO()), folds:{}, who:"all", store:null, recipes:"all", idea:0, busy:false, problem:"", code:session.liveCode };
let data = null, stop = null, shown = "", seenDay = todayISO();

function route(){
  const hash = location.hash.slice(1), day = /^day-(\d{4}-\d\d-\d\d)$/.exec(hash);
  if(day){ ui.day = day[1]; return "today"; }
  if(hash==="today" || !SCREENS[hash]) ui.day = todayISO();
  return SCREENS[hash] ? hash : "today";
}
function setData(items, kitchen){
  const plan = makePlan(items);
  plan.copiedAt = items["meta:mk2copy"] && items["meta:mk2copy"].ts;
  data = { plan, kitchen:makeKitchen(kitchen) };
}
function draw(){
  const typing = document.activeElement && document.activeElement.id==="code" ? document.activeElement.value : null;
  if(typing!=null) ui.code = typing;
  if(!session.code) root.innerHTML = views.join({ ui });
  else if(!data) root.innerHTML = views.loading();
  else if(!data.plan.member(session.me)) root.innerHTML = views.whoAreYou(data);
  else {
    const screen = route(), top = location.hash!==shown ? 0 : (root.querySelector("main")||{}).scrollTop||0;
    const focus = document.activeElement && root.contains(document.activeElement) ? document.activeElement.dataset : {};
    root.innerHTML = SCREENS[screen]({ ...data, me:session.me, ui })+views.tabs(screen);
    root.querySelector("main").scrollTop = top;
    if(focus.act && location.hash===shown){
      const again = [...root.querySelectorAll(`[data-act="${focus.act}"]`)].find(b => b.dataset.value===focus.value);
      if(again) again.focus({ preventScroll:true });
    }
    shown = location.hash;
  }
}
let toastTimer;
function toast(text){
  toastBox.textContent = text; toastBox.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastBox.classList.remove("show"), 3200);
}
const say = e => { if(!(e instanceof PlanError)) console.error(e); return e instanceof PlanError ? e.message : "Something went wrong. Try again."; };

function open(){
  const saved = savedPlan();
  if(saved) setData(saved.items, saved.kitchen);
  draw();
  if(stop) stop();
  stop = follow(session.code, now => {
    if(now.error) return toast("Couldn't sync. Showing the last copy on this phone.");
    setData(now.items, now.kitchen); draw();
  });
}
function leave(){
  if(stop) stop();
  stop = null; data = null; session.clear(); forget();
  Object.assign(ui, { folds:{}, who:"all", store:null, problem:"", code:"" });
  history.replaceState(null, "", location.pathname);
  draw();
}

const actions = {
  later(){ toast("This is a look around for now. Ticking comes in step 2."); },
  fold(value, el){ ui.folds[value] = el.getAttribute("aria-expanded")!=="true"; draw(); },
  who(value){ ui.who = value; draw(); },
  store(value){ ui.store = value; draw(); },
  recipes(value){ ui.recipes = value; draw(); },
  recipe(value){ ui.recipes = "all"; ui.folds["recipe-"+value] = true; },     // the link itself opens Recipes
  week(value){ ui.week = addDays(ui.week, Number(value)); draw(); },
  idea(){ ui.idea++; draw(); },
  me(value){ session.me = value; draw(); },
  leave,
  async refresh(){
    if(ui.busy) return;
    ui.busy = true; draw();
    try { await refreshCopy(session.code); toast("Copied. This matches your real plan again."); } catch(e){ toast(say(e)); }
    ui.busy = false; draw();
  },
};
root.addEventListener("click", e => {
  const el = e.target.closest("[data-act]");
  if(el && el.tagName!=="FORM" && actions[el.dataset.act]) actions[el.dataset.act](el.dataset.value, el);
});
root.addEventListener("submit", async e => {
  e.preventDefault();
  if(ui.busy) return;
  Object.assign(ui, { code:e.target.elements.code.value, problem:"", busy:true }); draw();
  try { session.code = await join(ui.code); ui.busy = false; open(); }
  catch(err){ ui.busy = false; ui.problem = say(err); draw(); }
});
window.addEventListener("hashchange", () => { if(!/^#(week|meals)$/.test(location.hash)) ui.week = mondayOf(todayISO()); draw(); });
/* left open overnight: move on to the new day */
document.addEventListener("visibilitychange", () => {
  if(document.hidden || seenDay===todayISO()) return;
  seenDay = todayISO(); ui.week = mondayOf(seenDay); draw();
});

if(session.code) open(); else draw();
if("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
