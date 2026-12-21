/* The Week side's screens. Each one takes { plan, kitchen, me, ui } and returns
   HTML. ui holds what's open and picked: the day, the week, folds and filters. */
import { DAY_FULL, DAY_SHORT, addDays, ago, clock, dayNum, longDate, mondayOf, shortDate, toMin, todayISO, weekdayOf, weekRange } from "./dates.js";
import { AREAS, isNightShift, shiftHours } from "./plan.js";
import { ALWAYS_OUT, IDEAS, RHYTHM } from "./ideas.js";
import { addBar, addButton, button, buttons, card, chips, count, does, empty, esc, fold, header, heading, icon, iconButton, iconLink, job, jobs, segments, sentence, textLink, whoMark } from "./ui.js";

const left = n => n ? n+" left" : "All done";
const shiftTime = s => !s.start ? "time not set" : clock(s.start)+(s.end ? " to "+clock(s.end) : "");
/* a row for anything on the Week side that can be ticked and opened */
const row = (plan, t, { done, who=t.who, text=t.text, side, on } = {}) => job(plan, { who, text, done, side, tick:does("tick", t.id, { on }), edit:does("edit", t.id, { on }) });

/* ------------------------------ Today ------------------------------ */
export function today({ plan, kitchen, me, ui }){
  const iso = ui.day, isToday = iso===todayISO(), day = weekdayOf(iso);
  const nights = plan.members.filter(m => plan.dayFor(m.id, iso).night).map(m => m.name);
  const workers = plan.members.filter(m => plan.shiftsOn(iso, m.id).length).map(m => m.name);
  const verb = names => names.length>1 ? " work" : " works";
  const sub = nights.length ? sentence(nights)+verb(nights)+(isToday ? " tonight" : " that night")
    : workers.length ? sentence(workers)+verb(workers)+(isToday ? " today" : " that day") : "Nobody works"+(isToday ? " today" : " that day");

  const people = plan.members.map(m => personLine(plan, m, iso)).join("");

  /* everything with a time or a part of the day, in order */
  const events = [];
  const at = (min, when, html) => events.push({ min, when, html });
  plan.apptsOn(iso).forEach(a => at(a.time ? toMin(a.time) : 8*60, a.time ? clock(a.time) : "All day",
    jobs([row(plan, a, { text:a.title||"Appointment", done:plan.apptDone(a, iso), on:iso })])));
  plan.shiftsOn(iso).forEach(s => { const m = plan.member(plan.shiftWho(s)); if(m && s.start) at(toMin(s.start), clock(s.start),
    card("c"+m.color, esc(m.name)+(isNightShift(s) ? " leaves for work" : " starts work"), esc([s.label, s.end && "Until "+clock(s.end)].filter(Boolean).join(". ")), does("edit", s.id, { on:iso }))); });
  const child = plan.childDay(iso), name = esc(plan.childName);
  const box = child.box ? esc(child.box.name||"Toy")+" box is out" : "", open = does("childDay", day);
  if(name && child.am) at(9*60, "Morning", card("green", `${name}: ${esc(child.am)}`, box, open));
  if(name && child.pm) at(14*60, "Afternoon", card("green", `${name}: ${esc(child.pm)}`, child.am ? "" : box, open));
  const MEAL = { breakfast:[8*60,"Breakfast"], lunch:[12*60,"Lunch"], dinner:[18*60,"Dinner"], snack:[15*60,"Snack"] };
  kitchen.mealsOn(iso).forEach(m => { const [min, when] = MEAL[m.slot]||MEAL.dinner; at(min, when, card("peach", esc(m.name), stockLine(kitchen, m), does("meal", m.id, { on:iso }))); });
  events.sort((a,b) => a.min-b.min);
  const slot = (when, html) => `<section class="slot"><h2>${when}</h2><div>${html}</div></section>`;
  const joined = [];                 // things at the same time share one heading
  events.forEach(e => { const last = joined[joined.length-1]; last && last.when===e.when ? last.html+=e.html : joined.push({ ...e }); });

  const routine = (key, title, sec) => {
    const rows = plan.templates(sec, "daily"); if(!rows.length) return "";
    return fold(key, !!ui.folds[key], title, left(rows.filter(t => !plan.ticked(t.id, iso)).length),
      jobs(rows.map(t => row(plan, t, { done:plan.ticked(t.id, iso), on:iso }))));
  };
  const anytime = [
    ...plan.todosOn(iso).map(t => ({ t, done:plan.todoDone(t, iso) })),
    ...plan.stepsOn(iso).map(t => ({ t, who:plan.stepWho(t), done:!!t.done, side:(plan.get(t.projectId)||{}).title })),
    ...[...plan.templates("clean", day), ...plan.templates("each","daily")].map(t => ({ t, done:plan.ticked(t.id, iso) })),
  ].sort((a,b) => a.done-b.done);
  const runs = isToday ? kitchen.stores().map(s => { const text = s.name ? s.name+" run" : "Shopping";
    return job(plan, { who:"both", text, side:count(s.items.length,"item"), href:"#kitchen", tick:does("run", s.key), edit:does("store", s.key) }); }) : [];
  const todo = [...runs, ...anytime.map(({ t, ...how }) => row(plan, t, { ...how, on:iso }))];
  const soon = isToday ? plan.comingUp(iso) : [];

  const unread = plan.unread(me);
  return header({ title:DAY_FULL[day], sub:(isToday ? "" : longDate(iso)+". ")+esc(sub),
    right:(isToday ? "" : textLink("Today", "#today"))+iconLink("note", unread ? `Notes, ${unread} new` : "Notes", "#notes", unread)+(isToday ? iconLink("settings","Settings","#settings") : "")+addButton("", "Add", { on:isToday ? null : iso }) })
    +`<main><ul class="people">${people}</ul>${routine("morning","Morning routine","morning")}
      <section class="anytime">${heading(isToday ? "Any time today" : "Any time", todo.length ? left(runs.length+anytime.filter(t => !t.done).length) : "")}${jobs(todo) || "<p class=\"quiet\">No jobs for this day.</p>"}</section>
      ${joined.map(e => slot(e.when, e.html)).join("")}${routine("night","Night routine","night")}${
      soon.length ? fold("soon", !!ui.folds.soon, "Coming up", String(soon.length), jobs(soon.map(({ iso, appt }) => row(plan, appt, { text:appt.title||"Appointment", done:false, side:shortDate(iso)+(appt.time ? ", "+clock(appt.time) : ""), on:iso })))) : ""}</main>`;
}
/* what a day looks like for someone, as short lines */
export function dayLines(plan, m, iso){
  const day = plan.dayFor(m.id, iso), spare = plan.spareTime(m.id, iso);
  const head = day.shifts.length ? "works "+sentence(day.shifts.map(shiftTime)) : day.afterNight ? "is off a night shift" : "has no work";
  return { head, more:[day.shifts.length && day.afterNight && "Off a night shift", day.heavy && "Long day", ...plan.skippedOn(iso).filter(s => plan.shiftWho(s)===m.id).map(s => "Not working the "+(s.start ? clock(s.start) : "usual")+" shift this week"),
    day.early && "Early start tomorrow, "+clock(day.early.start), plan.dayNote(m.id, iso), spare && spare.label+": "+spare.text, ...plan.careFor(m.id, iso).map(c => c.text)].filter(Boolean) };
}
function personLine(plan, m, iso){
  const { head, more } = dayLines(plan, m, iso);
  return `<li><button ${does("person", m.id, { on:iso })}>${whoMark(plan, m.id)}<span class="what"><b>${esc(m.name)} ${esc(head)}</b>${more.map(t => `<span>${esc(t)}</span>`).join("")}</span></button></li>`;
}
export function stockLine(kitchen, meal){
  if(!(meal.ingredients||[]).length) return "";
  const need = kitchen.missing(meal.ingredients);
  return need.length ? "Still need "+esc(sentence(need.length>3 ? [...need.slice(0,3).map(g => g.name), need.length-3+" more"] : need.map(g => g.name))) : "Everything is in the pantry";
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
      <span class="line"><span class="${dinner.length ? "" : "warn"}">${dinner.length ? esc(sentence(dinner)) : "No dinner planned"}</span>${tags.length ? `<span class="tag">${esc(tags.join(", "))}</span>` : ""}</span>${
      plan.apptsOn(iso).map(a => `<span class="line appt">${a.time ? clock(a.time)+" " : ""}${esc(a.title||"Appointment")}</span>`).join("")}</span></a>`;
  }).join("");
  const mark = (h, label) => h<=from ? "" : `<span style="left:${pos(h).toFixed(1)}%">${label}</span>`;
  const loose = plan.unplanned().length, planned = plan.autoPlanned().length;
  return header({ title:monday===mondayOf(todayISO()) ? "This week" : "Week", sub:weekRange(monday), right:weekNav()+addButton() })
    +`<main><div class="axis" aria-hidden="true"><span></span><div><span class="first">${clock(String(from).padStart(2,"0")+":00")}</span>${mark(12,"noon")}${mark(18,"6 pm")}<span class="last">midnight</span></div></div>${rows}
      <section class="after">${loose ? `<p>${count(loose, "job")} on the List and in Projects ${loose===1 ? "has" : "have"} no day yet. The app can spread them over the days with room, going easy on work days and the day after a night shift.</p>` : ""}${
        buttons(loose && button("Plan my week", does("planWeek"), "main"), planned && button(`Take back ${count(planned, "planned job")}`, does("unplanWeek")), button("Print this week", does("print")))}</section></main>`;
}
export const weekNav = () => iconButton("left", "Week before", does("week", -7))+iconButton("right", "Week after", does("week", 7));

/* ------------------------------- List ------------------------------ */
const LIST_TABS = [["To do","#list"],["Projects","#projects"]];
export function todoList({ plan, ui }){
  const mine = t => ui.who==="all" || plan.whoOf(t.who)===ui.who || plan.whoOf(t.who)==="both";
  const all = plan.list().filter(mine), open = all.filter(t => !t.done), done = all.filter(t => t.done);
  const line = t => row(plan, t, { done:!!t.done });
  const areas = Object.entries(AREAS).map(([id, name]) => [name, open.filter(t => (AREAS[t.area] ? t.area : "other")===id)]).filter(([,rows]) => rows.length);
  return header({ title:"List", sub:open.length ? open.length+" to do" : "Nothing to do", right:addButton("todo"), below:segments(LIST_TABS, "To do") })
    +`<main>${chips("who", [["all","Everyone"], ...plan.members.map(m => [m.id, m.name])], ui.who)}${
      areas.map(([name, rows]) => `<section class="group">${heading(esc(name))}${jobs(rows.map(line))}</section>`).join("") || empty("The list is clear", "Jobs without a day land here.")}${
      done.length ? fold("listdone", !!ui.folds.listdone, "Done", String(done.length), jobs(done.map(line))+buttons(button("Clear finished jobs", does("clearDone")))) : ""}</main>`;
}
export const SORTS = [["smart","What's next"],["progress","Least done"],["name","A to Z"],["recent","Newest"]];
export function projects({ plan, ui }){
  const all = plan.projects(ui.sort), going = all.filter(p => !p.finished).length;
  const first = all[0] && all[0].id;
  const body = all.map(p => {
    const open = ui.folds[p.id] ?? p.id===first, pct = p.steps.length ? Math.round(p.done/p.steps.length*100) : 0;
    const next = p.finished ? "Finished" : p.next ? "Next: "+shortDate(p.next) : p.steps.length ? "No days picked yet" : "No steps yet";
    return `<section class="project"><button ${does("fold", p.id)} aria-expanded="${open}"><span class="what"><b>${esc(p.title||"Untitled project")}</b><span>${esc(plan.nameOf(p.who))}. ${next}</span></span><span class="n">${p.done} of ${p.steps.length}</span>${icon("down",18)}</button><div class="progress"><div style="width:${pct}%"></div></div>${
      open ? jobs(p.steps.map(s => row(plan, s, { who:plan.stepWho(s), done:!!s.done, side:s.done ? "" : s.schedISO ? shortDate(plan.stepDay(s)) : "" })))
        +buttons(button("Add a step", does("addStep", p.id)), p.steps.some(s => !s.done && !s.schedISO) && button("Pick days for me", does("planProject", p.id)), button("Edit project", does("edit", p.id))) : ""}</section>`;
  }).join("");
  return header({ title:"Projects", sub:going+" on the go", right:addButton("project", "New project"), below:segments(LIST_TABS, "Projects") })
    +`<main>${all.length>1 ? chips("sort", SORTS, ui.sort) : ""}${body || empty("No projects yet", "Bigger jobs with several steps go here.")}${buttons(button("New project", does("add", "project")))}</main>`;
}

/* ------------------------------- Child ----------------------------- */
export function child({ plan, ui }){
  const iso = todayISO(), now = plan.childDay(iso), monday = mondayOf(iso);
  const line = (label, text) => `<dt>${label}</dt><dd>${text ? esc(text) : "Nothing planned"}</dd>`;
  const rest = Array.from({ length:7 }, (_,i) => addDays(monday, i)).filter(d => d!==iso).map(d => { const p = plan.childDay(d);
    return `<li><button ${does("childDay", weekdayOf(d))}><b>${DAY_SHORT[weekdayOf(d)]}</b><span class="what">${esc(p.am||"Nothing planned")}${p.pm ? `<span>${esc(p.pm)}</span>` : ""}</span><span class="box">${p.box ? esc(p.box.name) : ""}</span></button></li>`; }).join("");
  const [kind, idea] = IDEAS[ui.idea%IDEAS.length];
  const boxes = plan.toyBoxes(), out = plan.original ? ALWAYS_OUT : [];
  return header({ title:esc(plan.childName)+"'s day", sub:DAY_FULL[weekdayOf(iso)]+", "+longDate(iso), tone:"green", right:`<button class="hbtn text" ${does("childDay", weekdayOf(iso))}>Change</button>`,
      below:`<dl>${line("Morning", now.am)}${line("Afternoon", now.pm)}${boxes.length ? line("Toy box", now.box && now.box.name) : ""}</dl>` })
    +`<main><div class="card green wide idea"><div><small>Need an idea? ${kind}</small><b>${esc(idea)}</b></div><button ${does("idea")}>Another</button></div>
      ${heading("Rest of the week", boxes.length ? "Toy box" : "")}<ul class="childweek">${rest}</ul>
      ${fold("boxes", !!ui.folds.boxes, "Toy boxes", String(boxes.length), `<p class="quiet">${boxes.length ? "A different box comes out each day. Tap a day above to choose its box." : "Sort the toys into a few boxes and a different one comes out each day."}</p><ul class="boxes">${boxes.map(b =>
        `<li><button ${does("toyBox", b.id)}><b>${esc(b.name||"Toy box")}</b><span>${esc((b.items||[]).join(", "))}</span></button></li>`).join("")}</ul>${buttons(button("Add a box", does("toyBox")), boxes.length>1 && button("Shuffle the week", does("shuffle")))}`)}
      ${out.length ? fold("out", !!ui.folds.out, "Always out", "", out.map(t => `<p class="quiet">${esc(t)}</p>`).join("")) : ""}
      ${fold("rhythm", !!ui.folds.rhythm, "A gentle day", "", `<dl class="rhythm">${RHYTHM.map(([when, what]) => `<dt>${when}</dt><dd>${what}</dd>`).join("")}</dl>`)}</main>`;
}

/* ------------------------------- Notes ----------------------------- */
export function notes({ plan, me }){
  const others = plan.members.filter(m => m.id!==me);
  const body = plan.notes().map(n => {
    const mine = n.by===me, m = plan.member(n.by), seen = plan.seenBy(n);
    const who = Object.keys(seen).filter(id => plan.member(id) && id!==n.by).map(plan.nameOf);
    const status = mine ? (who.length ? "Seen by "+sentence(who) : "Not seen yet") : seen[me] ? "You've seen this" : "";
    return `<article class="note ${m ? "c"+m.color : ""}"><p class="by"><b>${mine ? "You" : esc(m ? m.name : "Someone")}</b> ${ago(n.ts)}</p><p>${esc(n.text)}</p><div class="noteend"><p class="by">${esc(status)}</p>${
      mine || seen[me] ? "" : `<button class="btn main" ${does("seen", n.id)}>Got it</button>`}<button class="btn clear" ${does("remove", n.id)}>Remove</button></div></article>`;
  }).join("");
  return header({ title:"Notes", sub:"For each other", right:textLink("Back to today", "#today") })
    +`<main>${addBar("newnote", others.length===1 ? "Leave a note for "+others[0].name : "Leave a note for everyone", "", "Leave it")}${body || empty("No notes yet", "Notes you leave for each other show up here.")}</main>`;
}

const TABS = [["Today","today",["today","notes","settings","person","people","stores","household"]],["Week","week",["week"]],["List","list",["list","projects"]],["Kitchen","kitchen",["kitchen","meals","pantry","recipes","spending"]]];
export const tabs = (screen, plan) => `<nav class="tabs" aria-label="Main">${[...TABS, ...(plan.childName ? [[esc(plan.childName),"child",["child"]]] : [])]
  .map(([label, id, within]) => `<a href="#${id}"${within.includes(screen) ? ' aria-current="page"' : ""}>${icon(id)}<span>${label}</span></a>`).join("")}</nav>`;
