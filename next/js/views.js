/* The screens. Each one takes { plan, kitchen, me, ui } and returns HTML.
   ui holds what's open and picked: the day, the week, folds and filters. */
import { DAY_FULL, DAY_SHORT, addDays, ago, clock, dayNum, longDate, mondayOf, shortDate, toMin, todayISO, weekdayOf, weekRange } from "./dates.js";
import { AREAS, isNightShift, shiftHours } from "./plan.js";
import { amount } from "./kitchen.js";
import { card, chips, empty, esc, fold, header, heading, icon, iconLink, job, jobs, segments, textLink, whoMark } from "./ui.js";

const CHILD = "Sam";                 // becomes a household setting in step 4
const left = n => n ? n+" left" : "All done";
const count = (n, one, many=one+"s") => n+" "+(n===1 ? one : many);
const list = names => names.length<2 ? names.join("") : names.slice(0,-1).join(", ")+" and "+names[names.length-1];
const shiftTime = s => !s.start ? "time not set" : clock(s.start)+(s.end ? " to "+clock(s.end) : "");

/* ------------------------------ Today ------------------------------ */
export function today({ plan, kitchen, me, ui }){
  const iso = ui.day, isToday = iso===todayISO(), day = weekdayOf(iso);
  const nights = plan.members.filter(m => plan.dayFor(m.id, iso).night).map(m => m.name);
  const workers = plan.members.filter(m => plan.shiftsOn(iso, m.id).length).map(m => m.name);
  const verb = names => names.length>1 ? " work" : " works";
  const sub = nights.length ? list(nights)+verb(nights)+(isToday ? " tonight" : " that night")
    : workers.length ? list(workers)+verb(workers)+(isToday ? " today" : " that day") : "Nobody works"+(isToday ? " today" : " that day");

  const people = plan.members.map(m => personLine(plan, m, iso)).join("");

  /* everything with a time or a part of the day, in order */
  const events = [];
  const at = (min, when, html) => events.push({ min, when, html });
  plan.apptsOn(iso).forEach(a => at(a.time ? toMin(a.time) : 8*60, a.time ? clock(a.time) : "All day",
    jobs([job(plan, { who:a.who, text:a.title||"Appointment", done:plan.apptDone(a, iso) })])));
  plan.shiftsOn(iso).forEach(s => { const m = plan.member(plan.shiftWho(s)); if(m && s.start) at(toMin(s.start), clock(s.start),
    card("c"+m.color, esc(m.name)+(isNightShift(s) ? " leaves for work" : " starts work"), esc([s.label, s.end && "Until "+clock(s.end)].filter(Boolean).join(". ")))); });
  const child = plan.childDay(iso);
  const box = child.box ? esc(child.box.name||"Toy")+" box is out" : "";
  if(child.am) at(9*60, "Morning", card("green", `${CHILD}: ${esc(child.am)}`, box));
  if(child.pm) at(14*60, "Afternoon", card("green", `${CHILD}: ${esc(child.pm)}`, child.am ? "" : box));
  const MEAL = { breakfast:[8*60,"Breakfast"], lunch:[12*60,"Lunch"], dinner:[18*60,"Dinner"], snack:[15*60,"Snack"] };
  kitchen.mealsOn(iso).forEach(m => { const [min, when] = MEAL[m.slot]||MEAL.dinner; at(min, when, card("peach", esc(m.name), stockLine(kitchen, m))); });
  events.sort((a,b) => a.min-b.min);
  const slot = (when, html) => `<section class="slot"><h2>${when}</h2><div>${html}</div></section>`;
  const joined = [];                 // things at the same time share one heading
  events.forEach(e => { const last = joined[joined.length-1]; last && last.when===e.when ? last.html+=e.html : joined.push({ ...e }); });

  const routine = (key, title, sec) => {
    const rows = plan.templates(sec, "daily"); if(!rows.length) return "";
    return fold(key, !!ui.folds[key], title, left(rows.filter(t => !plan.ticked(t.id, iso)).length),
      jobs(rows.map(t => job(plan, { who:t.who, text:t.text, done:plan.ticked(t.id, iso) }))));
  };
  const anytime = [
    ...plan.todosOn(iso).map(t => ({ who:t.who, text:t.text, done:plan.todoDone(t, iso) })),
    ...plan.stepsOn(iso).map(s => ({ who:plan.stepWho(s), text:s.text, done:!!s.done, side:(plan.projects().find(p => p.id===s.projectId)||{}).title })),
    ...[...plan.templates("clean", day), ...plan.templates("each","daily")].map(t => ({ who:t.who, text:t.text, done:plan.ticked(t.id, iso) })),
  ].sort((a,b) => a.done-b.done);
  const runs = isToday ? kitchen.stores().map(s => job(plan, { who:"both", text:s.name ? s.name+" run" : "Shopping", side:count(s.items.length,"item"), href:"#kitchen" })) : [];
  const todo = [...runs, ...anytime.map(t => job(plan, t))];

  const unread = plan.unread(me);
  return header({ title:DAY_FULL[day], sub:(isToday ? "" : longDate(iso)+". ")+esc(sub),
    right:(isToday ? "" : textLink("Today", "#today"))+iconLink("note", unread ? `Notes, ${unread} new` : "Notes", "#notes", unread)+iconLink("settings","Settings","#settings") })
    +`<main><ul class="people">${people}</ul>${routine("morning","Morning routine","morning")}
      <section class="anytime">${heading(isToday ? "Any time today" : "Any time", todo.length ? left(runs.length+anytime.filter(t => !t.done).length) : "")}${jobs(todo) || "<p class=\"quiet\">No jobs for this day.</p>"}</section>
      ${joined.map(e => slot(e.when, e.html)).join("")}${routine("night","Night routine","night")}</main>`;
}
function personLine(plan, m, iso){
  const day = plan.dayFor(m.id, iso), spare = plan.spareTime(m.id, iso), note = plan.dayNote(m.id, iso);
  const head = day.shifts.length ? "works "+list(day.shifts.map(shiftTime)) : day.afterNight ? "is off a night shift" : "has no work";
  const more = [day.shifts.length && day.afterNight && "Off a night shift", day.heavy && "Long day",
    day.early && "Early start tomorrow, "+clock(day.early.start), note, spare && spare.label+": "+spare.text, ...plan.careFor(m.id, iso).map(c => c.text)].filter(Boolean);
  return `<li>${whoMark(plan, m.id)}<div><b>${esc(m.name)} ${esc(head)}</b>${more.map(t => `<span>${esc(t)}</span>`).join("")}</div></li>`;
}
function stockLine(kitchen, meal){
  if(!(meal.ingredients||[]).length) return "";
  const need = kitchen.missing(meal.ingredients);
  return need.length ? "Still need "+esc(list(need.length>3 ? [...need.slice(0,3).map(g => g.name), need.length-3+" more"] : need.map(g => g.name))) : "Everything is in the pantry";
}

/* ------------------------------- Week ------------------------------ */
export function week({ plan, kitchen, ui }){
  const monday = ui.week, days = Array.from({ length:7 }, (_,i) => addDays(monday, i));
  const starts = days.flatMap(iso => plan.shiftsOn(iso)).filter(s => s.start).map(s => toMin(s.start)/60);
  const from = Math.min(7, ...starts.map(Math.floor)), span = 24-from;
  const pos = h => (h-from)/span*100;
  const bar = s => {
    const m = plan.member(plan.shiftWho(s)); if(!m) return "";
    if(!s.start) return `<div class="track"><span class="quiet">${esc(m.name)} works, time not set</span></div>`;
    const a = toMin(s.start)/60, b = Math.min(24, a+shiftHours(s)), width = pos(b)-pos(a);
    const text = m.name+" "+clock(s.start)+(s.end ? " to "+clock(s.end) : "");
    /* a label longer than its bar runs on over the empty track, and slides left if it would hit the end */
    const left = `clamp(0px,${pos(a).toFixed(1)}%,100% - ${text.length*7+18}px)`;
    return `<div class="track"><div class="bar c${m.color}${s.end ? "" : " open"}" style="left:${pos(a).toFixed(1)}%;width:${width.toFixed(1)}%"></div><span class="barlabel" style="left:${left}">${esc(text)}</span></div>`;
  };
  const rows = days.map((iso,i) => {
    const shifts = plan.shiftsOn(iso), dinner = kitchen.mealsOn(iso).filter(m => (m.slot||"dinner")==="dinner").map(m => m.name);
    const tags = plan.members.flatMap(m => { const d = plan.dayFor(m.id, iso); return d.afterNight ? [m.name+" tired"] : d.heavy ? ["Long day, "+m.name] : []; });
    return `<a class="day${iso===todayISO() ? " now" : ""}" href="#day-${iso}"><span class="date">${DAY_SHORT[i]}<b>${dayNum(iso)}</b></span><span class="what">${
      shifts.map(bar).join("") || '<div class="track"><span class="quiet">Nobody works</span></div>'}
      <span class="line"><span class="${dinner.length ? "" : "warn"}">${dinner.length ? esc(list(dinner)) : "No dinner planned"}</span>${tags.length ? `<span class="tag">${esc(tags.join(", "))}</span>` : ""}</span>${
      plan.apptsOn(iso).map(a => `<span class="line appt">${a.time ? clock(a.time)+" " : ""}${esc(a.title||"Appointment")}</span>`).join("")}</span></a>`;
  }).join("");
  const mark = (h, label) => h<=from ? "" : `<span style="left:${pos(h).toFixed(1)}%">${label}</span>`;
  return header({ title:monday===mondayOf(todayISO()) ? "This week" : "Week", sub:weekRange(monday), right:weekNav() })
    +`<main><div class="axis" aria-hidden="true"><span></span><div><span class="first">${clock(String(from).padStart(2,"0")+":00")}</span>${mark(12,"noon")}${mark(18,"6 pm")}<span class="last">midnight</span></div></div>${rows}</main>`;
}
const weekNav = () => `<button class="hbtn" data-act="week" data-value="-7" aria-label="Week before">${icon("left")}</button><button class="hbtn" data-act="week" data-value="7" aria-label="Week after">${icon("right")}</button>`;

/* ------------------------------- List ------------------------------ */
const LIST_TABS = [["To do","#list"],["Projects","#projects"]];
export function todoList({ plan, ui }){
  const mine = t => ui.who==="all" || plan.whoOf(t.who)===ui.who || plan.whoOf(t.who)==="both";
  const all = plan.list().filter(mine), open = all.filter(t => !t.done), done = all.filter(t => t.done);
  const row = t => job(plan, { who:t.who, text:t.text, done:!!t.done });
  const areas = Object.entries(AREAS).map(([id, name]) => [name, open.filter(t => (AREAS[t.area] ? t.area : "other")===id)]).filter(([,rows]) => rows.length);
  return header({ title:"List", sub:open.length ? open.length+" to do" : "Nothing to do", below:segments(LIST_TABS, "To do") })
    +`<main>${chips("who", [["all","Everyone"], ...plan.members.map(m => [m.id, m.name])], ui.who)}${
      areas.map(([name, rows]) => `<section class="group">${heading(esc(name))}${jobs(rows.map(row))}</section>`).join("") || empty("The list is clear", "Jobs without a day land here.")}${
      done.length ? fold("listdone", !!ui.folds.listdone, "Done", String(done.length), jobs(done.map(row))) : ""}</main>`;
}
export function projects({ plan, ui }){
  const all = plan.projects(), going = all.filter(p => !p.finished).length;
  const first = all[0] && all[0].id;
  const body = all.map(p => {
    const open = ui.folds[p.id] ?? p.id===first, pct = p.steps.length ? Math.round(p.done/p.steps.length*100) : 0;
    const next = p.finished ? "Finished" : p.next ? "Next: "+shortDate(p.next) : p.steps.length ? "No days picked yet" : "No steps yet";
    return `<section class="project"><button data-act="fold" data-value="${esc(p.id)}" aria-expanded="${open}"><span class="what"><b>${esc(p.title||"Untitled project")}</b><span>${esc(plan.nameOf(p.who))}. ${next}</span></span><span class="n">${p.done} of ${p.steps.length}</span>${icon("down",18)}</button><div class="progress"><div style="width:${pct}%"></div></div>${
      open ? jobs(p.steps.map(s => job(plan, { who:plan.stepWho(s), text:s.text, done:!!s.done, side:s.done ? "" : s.schedISO ? shortDate(plan.stepDay(s)) : "" }))) : ""}</section>`;
  }).join("");
  return header({ title:"Projects", sub:going+" on the go", below:segments(LIST_TABS, "Projects") })
    +`<main>${body || empty("No projects yet", "Bigger jobs with several steps show up here.")}</main>`;
}

/* ------------------------------ Kitchen ---------------------------- */
const KITCHEN_TABS = [["Shop","#kitchen"],["Meals","#meals"],["Pantry","#pantry"],["Recipes","#recipes"]];
const shopRow = (i, done) => `<li class="job${done ? " done" : ""}"><button class="tick" data-act="later" aria-label="${esc(i.name)}${done ? ", in the cart" : ""}">${done ? `<span class="mark done">${icon("check",16,3)}</span>` : '<span class="mark shop"></span>'}</button><span class="what">${esc(i.name)}</span><span class="side">${esc(amount(i))}</span></li>`;
export function shop({ kitchen, ui }){
  const stores = kitchen.stores(), total = stores.reduce((n,s) => n+s.items.length, 0);
  const on = stores.find(s => s.key===ui.store) || stores[0];
  const tonight = kitchen.mealsOn(todayISO()).filter(m => (m.slot||"dinner")==="dinner");
  return header({ title:"Kitchen", sub:total ? total+" to buy" : "Nothing to buy", below:segments(KITCHEN_TABS, "Shop") })
    +`<main>${tonight.map(m => `<div class="card peach wide"><small>Tonight</small><b>${esc(m.name)}</b><span>${stockLine(kitchen, m)}</span></div>`).join("")}${
      stores.length ? chips("store", stores.map(s => [s.key, (s.name||"Any store")+" "+s.items.length]), on.key) : ""}${
      on ? on.aisles.map(a => `<section class="group">${heading(esc(a.name))}${jobs(a.items.map(i => shopRow(i)))}</section>`).join("") : empty("The shopping list is empty", "Things you need to buy show up here.")}${
      kitchen.inCart.length ? fold("cart", !!ui.folds.cart, "In the cart", String(kitchen.inCart.length), jobs(kitchen.inCart.map(i => shopRow(i, true)))) : ""}</main>`;
}
export function meals({ plan, kitchen, ui }){
  const rows = kitchen.week(ui.week).map(({ iso, meals }, i) => {
    const works = plan.shiftsOn(iso).map(s => plan.nameOf(plan.shiftWho(s))+" works "+(s.start ? clock(s.start) : "")).map(s => s.trim());
    const main = meals.filter(m => (m.slot||"dinner")==="dinner"), other = meals.filter(m => !main.includes(m));
    const need = main.reduce((n,m) => n+kitchen.missing(m.ingredients).length, 0), known = main.some(m => (m.ingredients||[]).length);
    return `<div class="day meal${iso===todayISO() ? " now" : ""}"><span class="date">${DAY_SHORT[i]}<b>${dayNum(iso)}</b></span><span class="what"><b class="${main.length ? "" : "warn"}">${main.length ? esc(list(main.map(m => m.name))) : "Nothing planned"}</b>${
      [...other.map(m => m.slot[0].toUpperCase()+m.slot.slice(1)+": "+m.name), ...works].map(t => `<span>${esc(t)}</span>`).join("")}</span>${
      known ? `<span class="stock ${need ? "warn" : "ok"}">${need ? "Need "+need : "Ready"}</span>` : ""}</div>`;
  }).join("");
  return header({ title:"Kitchen", sub:"Dinners, "+weekRange(ui.week), right:weekNav(), below:segments(KITCHEN_TABS, "Meals") })+`<main>${rows}</main>`;
}
export function pantry({ kitchen }){
  const { soon, low, rest } = kitchen.pantryGroups(), make = kitchen.canMake()[0];
  const when = i => { const n = kitchen.daysLeft(i); return n<0 ? "Past its date" : n===0 ? "Use today" : n===1 ? "Use by tomorrow" : "Use by "+shortDate(addDays(todayISO(), n)); };
  const row = (i, note="", tone="") => `<li class="stockrow"><span class="what">${esc(i.name)}${note ? `<span class="${tone}">${esc(note)}</span>` : ""}</span><b>${esc(amount(i))}</b></li>`;
  const group = (name, rows) => rows.length ? `<section class="group">${heading(esc(name))}<ul class="jobs">${rows.join("")}</ul></section>` : "";
  const sub = [soon.length && soon.length+" to use soon", low.length && low.length+" running low"].filter(Boolean).join(", ") || count(kitchen.pantry.length, "item");
  return header({ title:"Kitchen", sub, below:segments(KITCHEN_TABS, "Pantry") })
    +`<main>${make ? `<a class="card green wide" href="#recipes" data-act="recipe" data-value="${esc(make.id)}"><small>You could make</small><b>${esc(make.name)}</b></a>` : ""}${
      group("Use soon", soon.map(i => row(i, when(i), "warn")))}${group("Running low", low.map(i => kitchen.onList(i.name) ? row(i, "On the shopping list", "ok") : row(i, "Not on the list yet", "warn")))}${
      rest.map(g => group(g.name, g.items.map(i => row(i, kitchen.daysLeft(i)==null ? "" : when(i))))).join("")}${
      kitchen.pantry.length ? "" : empty("The pantry is empty", "What you have at home shows up here.")}</main>`;
}
export function recipes({ kitchen, ui }){
  const ready = kitchen.canMake(), pickable = { all:() => true, ready:r => ready.includes(r), quick:r => r.cookMins>0 && r.cookMins<=20 };
  const shown = kitchen.recipes.filter(pickable[ui.recipes]);
  const body = shown.map(r => {
    const need = kitchen.missing(r.ingredients).length, key = "recipe-"+r.id, ing = r.ingredients||[];
    const meta = [r.cookMins>0 && r.cookMins+" min", r.servings>0 && "Serves "+r.servings, count(ing.length, "ingredient")].filter(Boolean).join(", ");
    return `<section class="project"><button data-act="fold" data-value="${esc(key)}" aria-expanded="${!!ui.folds[key]}"><span class="what"><b>${esc(r.name)}</b><span>${meta}</span></span>${
      ing.length ? `<span class="stock ${need ? "warn" : "ok"}">${need ? "Need "+need : "Ready"}</span>` : ""}${icon("down",18)}</button>${
      ui.folds[key] ? `<div class="recipe">${ing.length ? `<ul>${ing.map(g => `<li>${esc([g.qty, g.unit && g.unit!=="each" ? g.unit : "", g.name].filter(Boolean).join(" "))}</li>`).join("")}</ul>` : ""}${
        (r.steps||[]).length ? `<ol>${r.steps.map(s => `<li>${esc(typeof s==="string" ? s : s && s.text)}</li>`).join("")}</ol>` : ""}</div>` : ""}</section>`;
  }).join("");
  return header({ title:"Kitchen", sub:count(kitchen.recipes.length, "recipe"), below:segments(KITCHEN_TABS, "Recipes") })
    +`<main>${chips("recipes", [["all","All"],["ready","Can make now"],["quick","20 min or less"]], ui.recipes)}${body || empty("No recipes here", kitchen.recipes.length ? "Try another filter." : "Saved recipes show up here.")}</main>`;
}

/* -------------------------------- Sam ------------------------------ */
const IDEAS = [["Outdoor","Sidewalk chalk"],["Moving","Balloon volleyball"],["Creative","Pipe-cleaner crafts"],["Sensory","Ice-cube rescue"],["Learning","Shape hunt"],
  ["Pretend play","Blanket-fort camping"],["Helping","Wash the toy cars"],["Outdoor","Nature scavenger hunt"],["Moving","Animal hops"],["Creative","Sticker books"],
  ["Sensory","Rice bin"],["Learning","Matching cards"],["Pretend play","Doctor kit"],["Helping","Water the plants"],["Outdoor","Bubbles"],["Moving","Dance party"]];
export function child({ plan, ui }){
  const iso = todayISO(), now = plan.childDay(iso), monday = mondayOf(iso);
  const line = (label, text) => `<dt>${label}</dt><dd>${text ? esc(text) : "Nothing planned"}</dd>`;
  const rest = Array.from({ length:7 }, (_,i) => addDays(monday, i)).filter(d => d!==iso).map(d => { const p = plan.childDay(d);
    return `<li><b>${DAY_SHORT[weekdayOf(d)]}</b><span class="what">${esc(p.am||"Nothing planned")}${p.pm ? `<span>${esc(p.pm)}</span>` : ""}</span><span class="box">${p.box ? esc(p.box.name) : ""}</span></li>`; }).join("");
  const [kind, idea] = IDEAS[ui.idea%IDEAS.length];
  const boxes = plan.toyBoxes();
  return header({ title:CHILD+"'s day", sub:DAY_FULL[weekdayOf(iso)]+", "+longDate(iso), tone:"green",
      below:`<dl>${line("Morning", now.am)}${line("Afternoon", now.pm)}${boxes.length ? line("Toy box", now.box && now.box.name) : ""}</dl>` })
    +`<main><div class="card green wide idea"><div><small>Need an idea? ${kind}</small><b>${idea}</b></div><button data-act="idea">Another</button></div>
      ${heading("Rest of the week", boxes.length ? "Toy box" : "")}<ul class="childweek">${rest}</ul>${
      boxes.length ? fold("boxes", !!ui.folds.boxes, "What's in each box", String(boxes.length), `<ul class="boxes">${boxes.map(b => `<li><b>${esc(b.name||"Toy box")}</b><span>${esc((b.items||[]).join(", "))}</span></li>`).join("")}</ul>`) : ""}</main>`;
}

/* ------------------------------- Notes ----------------------------- */
export function notes({ plan, me }){
  const body = plan.notes().map(n => {
    const mine = n.by===me, m = plan.member(n.by), seen = plan.seenBy(n);
    const who = Object.keys(seen).filter(id => plan.member(id) && id!==n.by).map(plan.nameOf);
    const status = mine ? (who.length ? "Seen by "+list(who) : "Not seen yet") : seen[me] ? "You've seen this" : "New";
    return `<article class="note ${m ? "c"+m.color : ""}"><p class="by"><b>${mine ? "You" : esc(m ? m.name : "Someone")}</b> ${ago(n.ts)}</p><p>${esc(n.text)}</p><p class="by">${esc(status)}</p></article>`;
  }).join("");
  return header({ title:"Notes", sub:"For each other", right:textLink("Back to today", "#today") })+`<main>${body || empty("No notes yet", "Notes you leave for each other show up here.")}</main>`;
}

/* ------------------------------ Settings --------------------------- */
export function settings({ plan, me, ui }){
  const copied = plan.copiedAt ? ago(plan.copiedAt) : "earlier";
  return header({ title:"Settings", sub:"This phone and the practice copy", right:textLink("Done", "#today") })
    +`<main>${heading("This phone is")}${chips("me", plan.members.map(m => [m.id, m.name]), me)}
      <section class="group plain">${heading("Practice copy")}<p>Mk 2 is showing a copy of your plan, taken ${copied}. Nothing here changes your real plan, and changes you make in the current app don't show up here until you copy it again.</p>
        <button class="wide" data-act="refresh"${ui.busy ? " disabled" : ""}>${ui.busy ? "Copying your plan…" : "Copy the real plan again"}</button></section>
      <section class="group plain">${heading("What works so far")}<p>You can look at everything. Ticking, adding and editing come in step 2, and the rest of Settings in step 4.</p>
        <a class="wide" href="../">Open the current app</a></section>
      <section class="group plain">${heading("Household")}<p>Leaving takes your plan off this phone. The practice copy stays, so you can join again.</p>
        <button class="wide" data-act="leave">Leave on this phone</button></section></main>`;
}

/* ------------------------------ Sign-up ---------------------------- */
export function join({ ui }){
  return `<main class="welcome"><div><h1>Our Week</h1><p>One plan for everyone at home: work, dinner, chores and shopping.</p></div>
    <form data-act="join"><label for="code">Household code</label><input id="code" name="code" value="${esc(ui.code)}" placeholder="The code your family uses" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"${ui.busy ? " disabled" : ""}>
      ${ui.problem ? `<p class="problem" role="alert">${esc(ui.problem)}</p>` : ""}
      <button${ui.busy ? " disabled" : ""}>${ui.busy ? "Finding your family…" : "Find my family"}</button></form>
    <p class="small">This is Mk 2, still being built. It makes a practice copy of your plan and leaves the real one alone. New families can't sign up here yet.</p></main>`;
}
export const whoAreYou = ({ plan }) => `<main class="welcome"><div><h1>Our Week</h1><p>Found them. Which one are you?</p></div>
  <div class="pickme">${plan.members.map(m => `<button class="c${m.color}" data-act="me" data-value="${esc(m.id)}">${esc(m.name)}</button>`).join("")}</div>
  <button class="link" data-act="leave">That's not my family</button></main>`;
export const loading = () => '<main class="welcome"><div><h1>Our Week</h1><p>Opening your plan…</p></div><button class="link" data-act="leave">Use a different code</button></main>';

const TABS = [["Today","today",["today","notes","settings"]],["Week","week",["week"]],["List","list",["list","projects"]],["Kitchen","kitchen",["kitchen","meals","pantry","recipes"]],[CHILD,"child",["child"]]];
export const tabs = screen => `<nav class="tabs" aria-label="Main">${TABS.map(([label, id, within]) => `<a href="#${id}"${within.includes(screen) ? ' aria-current="page"' : ""}>${icon(id)}${label}</a>`).join("")}</nav>`;
