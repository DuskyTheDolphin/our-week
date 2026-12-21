/* Settings, the pages behind it, and the screens before anyone has joined. */
import { DAY_FULL, addDays, ago, clock, longDate, mondayOf, shortDate, todayISO, weekdayOf } from "./dates.js";
import { LONG_SHIFT_H, MAX_MEMBERS } from "./plan.js";
import { addBar, button, buttons, chips, does, esc, header, heading, icon, line, stepper, textLink, toggle, whoMark } from "./ui.js";
import { dayLines } from "./views.js";

const back = (label="Settings", href="#settings") => textLink(label, href);
const rowButtons = (act, id, i, n) => `<button class="round" ${does(act, id, { by:-1 })} aria-label="Move up"${i===0 ? " disabled" : ""}>${icon("up",18)}</button><button class="round" ${does(act, id, { by:1 })} aria-label="Move down"${i===n-1 ? " disabled" : ""}>${icon("down",18)}</button>`;

const REMINDERS = [["shifts","Shifts","An hour before"],["appts","Appointments","That morning or the day before"],["food","Food going off","At 9 am, so it gets used"],["late","Someone else works late","At noon that day"]];
const REMINDER_HELP = { unsupported:"This browser can't show reminders. On an iPhone, add the app to your Home Screen first and open it from there.", denied:"Reminders are blocked for this app. Allow notifications in the phone's settings, then come back.",
  practice:"Reminders only come from your real plan, not the practice copy." };
export function settings({ plan, state, me, ui, place }){
  const practice = place==="practice", help = practice ? REMINDER_HELP.practice : REMINDER_HELP[ui.reminders], prefs = ui.prefs;
  const pct = Math.round((state.autoListPct||0.1)*100);
  return header({ title:"Settings", sub:"This phone and your household", right:textLink("Done", "#today") })
    +`<main>${heading("This phone is")}${chips("me", plan.members.map(m => [m.id, m.name]), me)}
      ${heading("People")}${plan.members.map(m => line(esc(m.name), "Shifts and day rules", { href:"#person-"+m.id })).join("")}${
        line(plan.childName ? esc(plan.childName) : "Add a child", plan.childName ? "Has a tab of their own" : "Gives them a tab of their own", { attrs:does("childName") })}${line("Names, colors and who's here", "", { href:"#people" })}
      ${heading("Reminders on this phone")}${help ? `<p class="quiet">${help}</p>` : REMINDERS.map(([key, name, sub]) => line(name, sub, { right:toggle(name, ui.reminders==="on" && prefs[key], does("remind", key)) })).join("")}
      ${heading("Kitchen")}${line("Bought items go to the pantry", "", { right:toggle("Bought items go to the pantry", state.autoRestock!==false, does("kitchenSwitch", "autoRestock")) })}${
        line("Low items go on the list", `At ${pct}% left`, { attrs:does("kitchenNumbers"), right:toggle("Low items go on the list", state.autoList!==false, does("kitchenSwitch", "autoList")) })}${
        line("Reorder staples early", `${state.predictLead||3} days before they run out`, { attrs:does("kitchenNumbers"), right:toggle("Reorder staples early", state.predict!==false, does("kitchenSwitch", "predict")) })}${
        line("Stores, aisles and categories", "", { href:"#stores" })}${line("Foods to avoid", state.prefs ? esc(state.prefs) : "Used for recipe ideas", { attrs:does("avoid") })}
      ${heading("Your household")}${line("Invite someone", "Share your household code", { attrs:does("invite") })}${line("Back up or restore", "", { attrs:does("backup") })}${line("Import tasks", "From a list, a file or an AI", { attrs:does("import") })}${line("Leave on this phone", "", { attrs:does("leave") })}
      <section class="group plain">${heading(practice ? "Practice copy" : "Your real plan")}${practice
        ? `<p>Mk 2 is using a copy of your plan, taken ${plan.copiedAt ? ago(plan.copiedAt) : "earlier"}. Try anything: your real plan doesn't change, and changes in the current app don't show up here until you copy it again.</p>
          ${buttons(button(ui.busy ? "Copying your plan…" : "Copy the real plan again", does("refresh")+(ui.busy ? " disabled" : "")), button("Use our real plan", does("place", "real")))}`
        : `<p>Changes here are shared with everyone in your household, in Mk 2 and in the current app.</p>${ui.startedHere ? "" : buttons(button("Go back to the practice copy", does("place", "practice")))}`}
        <a class="btn wide" href="../">Open the current app</a></section></main>`;
}

/* ---- one person's shifts and day rules ---- */
export function person({ plan, ui }){
  const m = plan.member(ui.person), { weekly, dated } = plan.shiftsOf(m.id), r = plan.rules(m.id)||{};
  const hours = s => s.start ? clock(s.start)+(s.end ? " to "+clock(s.end) : "") : "time not set";
  const free = r.freeHours>0 ? r.freeHours : 4, heavy = r.longDay>0 ? r.longDay : LONG_SHIFT_H;
  /* the next day they work shows the rules best */
  const iso = Array.from({ length:7 }, (_,i) => addDays(todayISO(), i)).find(d => plan.shiftsOn(d, m.id).length) || todayISO(), { head, more } = dayLines(plan, m, iso);
  const label = (plan.spareTime(m.id, iso)||{}).label || r.rowLabel || (plan.original ? "Furniture" : "Spare time");
  const shift = (s, sub) => line(s.repeat ? `${DAY_FULL[weekdayOf(s.date)]}, ${hours(s)}` : `${shortDate(s.date)}, ${hours(s)}`, esc([sub, s.label].filter(Boolean).join(". ")), { attrs:does("edit", s.id) });
  return header({ title:esc(m.name), sub:"Shifts and day rules", right:back("Done") })
    +`<main><div class="card c${m.color} wide"><small>What Today will say on ${iso===todayISO() ? "today's page" : DAY_FULL[weekdayOf(iso)]}</small><b>${esc(m.name)} ${esc(head)}</b>${more.map(t => `<span>${esc(t)}</span>`).join("")}</div>
      ${heading("Work shifts")}${weekly.map(s => shift(s, "Every week")).join("")}${dated.map(s => shift(s, "Just that day")).join("")}${weekly.length+dated.length ? "" : '<p class="quiet">No shifts yet.</p>'}
      ${buttons(button("Add a shift", does("addShift", m.id), "main"), button("Scan a schedule", does("scan", "schedule", { who:m.id })))}
      ${heading("Day rules")}${line("A heavy day starts at", "Hours of work in one day", { right:stepper("hours", heavy+" h", does("rule", "longDay", { by:-0.5 }), does("rule", "longDay", { by:0.5 })) })}${
        line("Time on a free day", esc(label), { right:stepper("hours", free+" h", does("rule", "freeHours", { by:-1 }), does("rule", "freeHours", { by:1 })) })}${
        line("Change the wording", "Name of the spare-time job, and what each kind of day says", { attrs:does("wording", m.id) })}</main>`;
}
export const people = ({ plan }) => header({ title:"People", sub:"Everyone who uses the plan", right:back("Done") })
  +`<main>${plan.members.map(m => `<button class="line-row" ${does("editPerson", m.id)}>${whoMark(plan, m.id)}<span class="what"><b>${esc(m.name)}</b></span>${icon("right",18)}</button>`).join("")}${
    plan.members.length<MAX_MEMBERS ? buttons(button("Add a person", does("editPerson"), "main")) : `<p class="quiet">That's the most a household can have.</p>`}</main>`;

/* ---- stores, the order of their aisles, and what the kitchen remembers ---- */
export function stores({ kitchen, state, ui }){
  const names = state.stores||[], store = names.includes(ui.aisles) ? ui.aisles : names[0], order = store ? kitchen.aisles(store) : [];
  const name = id => (kitchen.categories.find(c => c.id===id)||{}).name;
  const usual = Object.entries(state.itemDefaults||{}).filter(([,d]) => d && !d.deleted).sort(([a],[b]) => a.localeCompare(b));
  const own = kitchen.categories.filter(c => c.id!=="other");
  return header({ title:"Stores", sub:"Aisles and categories", right:back("Done") })
    +`<main>${addBar("storebar", "Add a store")}${names.length ? heading("Aisles, in the order you walk")+chips("aisles", names.map(n => [n, n]), store)
        +`<ul>${order.map((id,i) => `<li class="line-row"><span class="what">${esc(name(id))}</span>${rowButtons("moveAisle", id, i, order.length)}</li>`).join("")}</ul>${buttons(button("Back to the usual order", does("resetAisles", store)))}` : ""}
      ${heading("Categories")}<ul>${own.map((c,i) => `<li class="line-row"><button class="what grow" ${does("category", c.id)}>${esc(c.name)}</button>${rowButtons("moveCategory", c.id, i, own.length)}</li>`).join("")}</ul>${buttons(button("Add a category", does("category")))}
      ${usual.length ? heading("Where things usually come from", String(usual.length))+usual.map(([key, d]) => line(esc(d.name||key), esc([d.store||"Any store", name(d.cat)].filter(Boolean).join(", ")), { attrs:does("usual", key) })).join("") : ""}</main>`;
}

/* ---- before joining ---- */
const field = (id, label, hint, value="", more="") => `<div><label for="${id}">${label}</label><input id="${id}" name="${id}" value="${esc(value)}" placeholder="${hint}" autocomplete="off" ${more}></div>`;
export function welcome({ ui }){
  const problem = ui.problem ? `<p class="problem" role="alert">${esc(ui.problem)}</p>` : "", off = ui.busy ? " disabled" : "";
  const lead = { join:"Type the code exactly as it was sent to you.", start:"You can change any of this later." }[ui.step] || "One plan for everyone at home: work, dinner, chores and shopping.";
  const step = ui.step==="join" ? `<form id="join">${field("code", "Household code", "The code your family uses", ui.code, 'autocapitalize="none" autocorrect="off" spellcheck="false"'+off)}${problem}<button${off}>${ui.busy ? "Finding your family…" : "Find my family"}</button></form>
      <p class="small">If your family uses the current app, Mk 2 starts with a practice copy and leaves your real plan alone.</p>`
    : ui.step==="start" ? `<form id="start">${field("first", "Your name", "First name", "", off)}${field("others", "Who else is at home?", "Their names, with commas", "", off)}${field("child", "A young child?", "Their name, for a tab of their own", "", off)}${problem}<button${off}>${ui.busy ? "Setting up…" : "Start our week"}</button></form>`
    : `<div class="ways"><button ${does("welcome", "join")}><b>Join my family</b><span>Someone sent you a household code</span></button><button ${does("welcome", "start")}><b>Start a new family</b><span>Get a code, then invite the others</span></button></div>`;
  return `<main class="welcome"><div><h1>Our Week</h1><p>${lead}</p></div>${step}${ui.step ? `<button class="link" ${does("welcome")}>Back</button>` : ""}</main>`;
}
export const whoAreYou = ({ plan }) => `<main class="welcome"><div><h1>Our Week</h1><p>Found them. Which one are you?</p></div>
  <div class="pickme">${plan.members.map(m => `<button class="c${m.color}" ${does("me", m.id)}>${esc(m.name)}</button>`).join("")}</div>
  <button class="link" ${does("leaveNow")}>That's not my family</button></main>`;
export const loading = () => `<main class="welcome"><div><h1>Our Week</h1><p>Opening your plan…</p></div><button class="link" ${does("leaveNow")}>Use a different code</button></main>`;

/* ---- the week on paper ---- */
export function paper({ plan, kitchen, ui }){
  const days = Array.from({ length:7 }, (_,i) => addDays(ui.week, i));
  const tag = who => plan.member(who) ? ` <i>${esc(plan.nameOf(who))}</i>` : "";
  const items = rows => `<ul>${rows.map(([text, who]) => `<li>${esc(text)}${tag(who)}</li>`).join("")}</ul>`;
  const part = (label, html) => html ? `<h3>${label}</h3>${html}` : "";
  const cols = days.map(iso => {
    const work = plan.shiftsOn(iso).map(s => `<p>${esc(plan.nameOf(plan.shiftWho(s)))} ${s.start ? clock(s.start)+(s.end ? " to "+clock(s.end) : "") : ""} ${esc(s.label||"")}</p>`).join("");
    const about = plan.members.map(m => { const spare = plan.spareTime(m.id, iso), bits = [plan.dayNote(m.id, iso), spare && spare.label+": "+spare.text, ...plan.careFor(m.id, iso).map(c => c.text)].filter(Boolean); return bits.length ? `<p><b>${esc(m.name)}</b> ${esc(bits.map(b => b.replace(/\.$/, "")).join(". "))}</p>` : ""; }).join("");
    const child = plan.childDay(iso), meals = kitchen.mealsOn(iso);
    const jobs = [...plan.apptsOn(iso).map(a => [(a.time ? clock(a.time)+" " : "")+(a.title||"Appointment"), a.who]), ...plan.todosOn(iso).filter(t => !plan.todoDone(t, iso)).map(t => [t.text, t.who]),
      ...plan.stepsOn(iso).filter(s => !s.done).map(s => [s.text, plan.stepWho(s)]), ...plan.templates("clean", weekdayOf(iso)).map(t => [t.text, t.who])];
    return `<section><h2>${shortDate(iso)}</h2>${part("Work", work || "<p>Nobody works</p>")}${part("Dinner", meals.filter(m => m.slot==="dinner").map(m => `<p>${esc(m.name)}</p>`).join("") || "<p>&nbsp;</p>")}${
      plan.childName ? part(esc(plan.childName), [child.am, child.pm, child.box && child.box.name+" box"].filter(Boolean).map(t => `<p>${esc(t)}</p>`).join("")) : ""}${part("Jobs", items(jobs))}${part("Also", about)}</section>`;
  }).join("");
  const routine = (label, sec) => { const rows = plan.templates(sec, "daily"); return rows.length ? `<section><h2>${label}</h2>${items(rows.map(t => [t.text, t.who]))}</section>` : ""; };
  return `<h1>Our week <span>${longDate(ui.week)} to ${longDate(addDays(mondayOf(ui.week), 6))}</span></h1><div class="paperweek">${cols}</div><div class="paperdaily">${routine("Every morning","morning")}${routine("Every day","each")}${routine("Every night","night")}</div>`;
}
