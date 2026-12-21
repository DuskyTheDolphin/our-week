/* The Kitchen's screens. Each one takes { plan, kitchen, state, ui } and returns HTML. */
import { DAY_SHORT, addDays, clock, dayNum, shortDate, todayISO, weekRange } from "./dates.js";
import { amount } from "./kitchen.js";
import { editKitchen, makeSpending } from "./kitchen-edits.js";
import { SLOTS, writeAmount } from "./groceries.js";
import { addBar, addButton, button, buttons, card, chips, count, does, empty, esc, fold, header, heading, icon, iconButton, iconLink, jobs, segments, sentence, stepper, textLink } from "./ui.js";
import { stockLine, weekNav } from "./views.js";

const KITCHEN_TABS = [["Shop","#kitchen"],["Meals","#meals"],["Pantry","#pantry"],["Recipes","#recipes"]];
const has = (name, find) => String(name||"").toLowerCase().includes(find.trim().toLowerCase());

/* ------------------------------- Shop ------------------------------ */
const shopRow = (i, done) => `<li class="job${done ? " done" : ""}"><button class="tick" ${does("buy", i.id)} role="checkbox" aria-checked="${!!done}" aria-label="${esc(i.name)}">${done ? `<span class="mark done">${icon("check",16,3)}</span>` : '<span class="mark shop"></span>'}</button><button class="what" ${does("shopItem", i.id)}>${esc(i.name)}</button><span class="side">${esc(amount(i))}</span></li>`;
export function shop({ kitchen, state, ui }){
  const stores = kitchen.stores(), total = stores.reduce((n,s) => n+s.items.length, 0);
  const on = stores.find(s => s.key===ui.store) || stores[0];
  const tonight = kitchen.mealsOn(todayISO()).filter(m => (m.slot||"dinner")==="dinner");
  const found = ui.find.trim() ? kitchen.shopping.filter(i => !i.checked && i.name && has(i.name, ui.find)) : [];
  const staples = (state.staples||[]).filter(s => s && !s.deleted), off = staples.filter(s => !kitchen.onList(s.name));
  const list = found.length ? jobs(found.map(i => shopRow(i)))
    : (stores.length ? chips("store", stores.map(s => [s.key, (s.name||"Any store")+" "+s.items.length]), on.key) : "")+(on ? on.aisles.map(a => `<section class="group">${heading(esc(a.name))}${jobs(a.items.map(i => shopRow(i)))}</section>`).join("") : empty("The shopping list is empty", "Type what you need above, or snap a photo of a list."));
  return header({ title:"Kitchen", sub:total ? total+" to buy" : "Nothing to buy", right:iconLink("chart", "Spending", "#spending")+iconButton("camera", "Scan a list or receipt", does("scan", "list")), below:segments(KITCHEN_TABS, "Shop") })
    +`<main>${addBar("shopbar", "Add milk, 2 tortillas", ui.find)}${tonight.map(m => card("peach wide", `<small>Tonight</small>${esc(m.name)}`, stockLine(kitchen, m), does("meal", m.id, { on:todayISO() }))).join("")}${list}${
      staples.length ? fold("staples", !!ui.folds.staples, "Staples", off.length ? off.length+" not on the list" : "All on the list",
        `<div class="chips">${staples.map(s => `<button ${does("staple", s.id)}${off.includes(s) ? "" : " disabled"}>${esc(s.name)}</button>`).join("")}</div>${off.length>1 ? buttons(button("Add them all", does("staple", "all"))) : ""}`) : ""}${
      kitchen.inCart.length ? fold("cart", !!ui.folds.cart, "In the cart", String(kitchen.inCart.length), jobs(kitchen.inCart.map(i => shopRow(i, true)))+buttons(button("Clear the cart", does("clearCart")))) : ""}</main>`;
}

/* ------------------------------- Meals ----------------------------- */
export function meals({ plan, kitchen, state, ui }){
  const week = kitchen.week(ui.week), emptyDays = week.filter(d => !d.meals.some(m => m.slot==="dinner")).length;
  const short = editKitchen(state).shortFor(ui.week).filter(g => !kitchen.onList(g.name)).length;
  const rows = week.map(({ iso, meals }, i) => {
    const works = plan.shiftsOn(iso).map(s => plan.nameOf(plan.shiftWho(s))+" works "+(s.start ? clock(s.start) : "")).map(s => s.trim());
    const main = meals.filter(m => (m.slot||"dinner")==="dinner"), other = meals.filter(m => !main.includes(m));
    const need = main.reduce((n,m) => n+kitchen.missing(m.ingredients).length, 0), known = main.some(m => (m.ingredients||[]).length);
    return `<button class="day meal${iso===todayISO() ? " now" : ""}" ${does("mealDay", iso)}><span class="date">${DAY_SHORT[i]}<b>${dayNum(iso)}</b></span><span class="what"><b class="${main.length ? "" : "warn"}">${main.length ? esc(sentence(main.map(m => m.name))) : "Nothing planned"}</b>${
      [...other.map(m => (SLOTS[m.slot]||"Dinner")+": "+m.name), ...works].map(t => `<span>${esc(t)}</span>`).join("")}</span>${
      known ? `<span class="stock ${need ? "warn" : "ok"}">${need ? "Need "+need : "Ready"}</span>` : ""}</button>`;
  }).join("");
  return header({ title:"Kitchen", sub:"Dinners, "+weekRange(ui.week), right:weekNav(), below:segments(KITCHEN_TABS, "Meals") })
    +`<main>${buttons(emptyDays && kitchen.recipes.length && button("Fill empty days", does("fillWeek"), "main"), short && button(`Add ${short} missing to Shop`, does("shopWeek")))}${rows}${
      week.some(d => d.meals.length) ? buttons(button("Copy this week to next", does("copyWeek"))) : ""}</main>`;
}

/* ------------------------------ Pantry ----------------------------- */
export function pantry({ kitchen, ui }){
  const { soon, low, rest } = kitchen.pantryGroups(), make = kitchen.canMake()[0], finding = ui.find.trim();
  const when = i => { const n = kitchen.daysLeft(i); return n<0 ? "Past its date" : n===0 ? "Use today" : n===1 ? "Use by tomorrow" : "Use by "+shortDate(addDays(todayISO(), n)); };
  const row = (i, note="", tone="") => `<li class="stockrow"><button class="what" ${does("pantryItem", i.id)}>${esc(i.name)}${note ? `<span class="${tone}">${esc(note)}</span>` : ""}</button>${
    stepper(i.name, amount(i), does("nudge", i.id, { by:-1 }), does("nudge", i.id, { by:1 }))}</li>`;
  const group = (name, rows) => rows.length ? `<section class="group">${heading(esc(name))}<ul class="jobs">${rows.join("")}</ul></section>` : "";
  const plain = i => row(i, kitchen.daysLeft(i)==null ? "" : when(i));
  const sub = [soon.length && soon.length+" to use soon", low.length && low.length+" running low"].filter(Boolean).join(", ") || count(kitchen.pantry.length, "item");
  const found = kitchen.pantry.filter(i => has(i.name, finding));
  const body = finding ? group("Found", found.map(plain)) || `<p class="quiet">Not in the pantry. Press Add to put it in.</p>`
    : `${make ? `<a class="card green wide" href="#recipes" ${does("recipe", make.id)}><small>You could make</small><b>${esc(make.name)}</b></a>` : ""}${
      group("Use soon", soon.map(i => row(i, when(i), "warn")))}${group("Running low", low.map(i => kitchen.onList(i.name) ? row(i, "On the shopping list", "ok") : row(i, "Not on the list yet", "warn")))}${
      rest.map(g => group(g.name, g.items.map(plain))).join("")}${
      kitchen.pantry.length ? "" : empty("The pantry is empty", "Add what you have at home, or scan a receipt. Things you tick off in Shop land here too.")}`;
  return header({ title:"Kitchen", sub, right:iconButton("camera", "Scan a receipt", does("scan", "receipt")), below:segments(KITCHEN_TABS, "Pantry") })
    +`<main>${addBar("pantrybar", "Find or add an item", ui.find)}${body}</main>`;
}

/* ------------------------------ Recipes ---------------------------- */
export function recipes({ kitchen, state, ui }){
  const ready = kitchen.canMake(), money = makeSpending(state), pickable = { all:() => true, ready:r => ready.includes(r), quick:r => r.cookMins>0 && r.cookMins<=20 };
  const shown = kitchen.recipes.filter(r => pickable[ui.recipes](r) && (has(r.name, ui.find) || (r.ingredients||[]).some(g => has(g.name, ui.find))));
  const body = shown.map(r => {
    const ing = r.ingredients||[], key = "recipe-"+r.id, serves = ui.serves[r.id] || Number(r.servings) || 0, times = serves && Number(r.servings)>0 ? serves/r.servings : 1;
    const scaled = ing.map(g => ({ ...g, qty:(parseFloat(g.qty)||1)*times })), need = kitchen.missing(times===1 ? ing : scaled).length, cost = money.recipe(r);
    const meta = [r.cookMins>0 && r.cookMins+" min", r.servings>0 && "Serves "+r.servings, count(ing.length, "ingredient"), cost && (cost.partial ? "over " : "about ")+dollars(cost.total)].filter(Boolean).join(", ");
    return `<section class="project"><button ${does("fold", key)} aria-expanded="${!!ui.folds[key]}"><span class="what"><b>${esc(r.name)}</b><span>${meta}</span></span>${
      ing.length ? `<span class="stock ${need ? "warn" : "ok"}">${need ? "Need "+need : "Ready"}</span>` : ""}${icon("down",18)}</button>${
      ui.folds[key] ? `<div class="recipe">${r.servings>0 ? `<div class="line-row"><span class="what">Servings</span>${stepper("servings", serves, does("serves", r.id, { by:-1 }), does("serves", r.id, { by:1 }))}</div>` : ""}${
        ing.length ? `<ul>${scaled.map(g => `<li>${esc(writeAmount(g))}</li>`).join("")}</ul>` : ""}${
        (r.steps||[]).length ? `<ol>${r.steps.map(s => `<li>${esc(typeof s==="string" ? s : s && s.text)}</li>`).join("")}</ol>` : ""}${
        buttons(button("Put on a day", does("planRecipe", r.id), "main"), ing.length && button("Cook now", does("cookRecipe", r.id), "peach"), need && button("Add missing to Shop", does("shopRecipe", r.id)), button("Edit", does("editRecipe", r.id)))}</div>` : ""}</section>`;
  }).join("");
  return header({ title:"Kitchen", sub:count(kitchen.recipes.length, "recipe"), right:iconButton("plus", "Add a recipe", does("newRecipe")), below:segments(KITCHEN_TABS, "Recipes") })
    +`<main>${addBar("recipebar", "Search recipes", ui.find, "")}${chips("recipes", [["all","All"],["ready","Can make now"],["quick","20 min or less"]], ui.recipes)}${body || empty("No recipes here", kitchen.recipes.length ? "Try another filter or search." : "Add one of your own, a link, a photo, or ideas from an AI.")}</main>`;
}

/* ------------------------------ Spending --------------------------- */
const dollars = n => "$"+(n>=100 ? Math.round(n) : n.toFixed(2));
export function spending({ kitchen, state }){
  const money = makeSpending(state), month = todayISO().slice(0,7), before = addDays(month+"-01", -1).slice(0,7);
  const now = money.inMonth(month), last = money.inMonth(before), most = Math.max(...now.by.map(([,n]) => n), 0);
  const name = m => new Date(m+"-15T12:00:00").toLocaleDateString("en-US", { month:"long" }), aisle = id => (kitchen.categories.find(c => c.id===id)||{ name:"Other" }).name;
  const body = !money.any ? empty("No prices yet", "Scan a receipt from the Pantry and what you spent shows up here.")
    : `<div class="spent"><div><span>${name(month)} so far</span><b>${dollars(now.total)}</b></div><div><span>${name(before)}</span><b>${dollars(last.total)}</b></div></div>
      ${now.by.length ? heading("Where it went")+`<ul class="bars">${now.by.map(([id, n]) => `<li><span>${esc(aisle(id))}</span><div class="progress"><div style="width:${Math.round(n/most*100)}%"></div></div><b>${dollars(n)}</b></li>`).join("")}</ul>` : ""}
      ${heading("Prices to know")}<ul>${money.prices().map(p => `<li class="line-row"><span class="what"><b>${esc(p.name)}</b><span>${p.best ? "Cheapest at "+esc(p.best) : "Usually "+dollars(p.avg)}</span></span>${p.up ? '<span class="stock warn">Gone up</span>' : ""}<b>${price(p)}</b></li>`).join("")}</ul>`;
  return header({ title:"Spending", sub:"From the receipts you scan", right:textLink("Back", "#kitchen") })+`<main>${body}</main>`;
}
/* 0.0114 a gram reads better as 11.40 a kilo */
const price = p => p.unit==="g" ? dollars(p.now*1000)+"/kg" : p.unit==="ml" ? dollars(p.now*1000)+"/L" : dollars(p.now)+(p.unit==="each" ? "" : "/"+esc(p.unit));
