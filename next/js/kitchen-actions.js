/* What the Kitchen's buttons do. */
import { DAY_FULL, addDays, isoOf, longDate, shortDate, todayISO, weekdayOf } from "./dates.js";
import { SLOTS, UNITS, guessAisle, readAmount, writeAmount } from "./groceries.js";
import { packOf, readRecipes, recipePrompt } from "./kitchen-edits.js";
import { say } from "./errors.js";
import { ask, closeSheet, openSheet } from "./sheet.js";
import { button, buttons, card, count, does, esc, heading } from "./ui.js";
import { stockLine } from "./views.js";

const units = Object.keys(UNITS).map(u => [u, u==="each" ? "each (no unit)" : u]);
const slots = Object.entries(SLOTS);
const plainDay = iso => iso===todayISO() ? "today" : DAY_FULL[weekdayOf(iso)];

export function kitchenActions(app){
  const { ui, cook } = app;
  const aisles = () => app.kitchen.categories.map(c => [c.id, c.name]);
  const storeFields = value => [{ name:"store", label:"Store", type:"select", value:value||"", options:[["","Any store"], ...app.state.stores.map(s => [s, s]), ["+","A new store"]] }, { name:"newStore", label:"Name of the store", show:v => v.store==="+" }];
  const storeOf = (k, v) => v.store==="+" ? k.addStore(v.newStore)||"" : v.store;
  const need = (text, then) => text ? void then() : "Type a name first.";
  const gone = (list, i) => ({ label:"Remove", tone:"danger", run(){ cook(k => k.removeFrom(list, i.id), `Removed ${i.name}`); } });
  const recipe = id => app.kitchen.recipes.find(r => r.id===id);
  const cooked = (ingredients, name) => cook(k => k.cook(ingredients), r => `Enjoy the ${name}. ${r.short ? count(r.short, "thing")+" ran short and went on the list" : "The pantry is up to date"}`);

  /* ---- ingredients are typed one per line; an aisle already known is kept ---- */
  const toLines = list => (list||[]).map(g => writeAmount({ ...g, qty:g.qty ?? 1 })).join("\n");
  function fromLines(text, was=[]){
    return String(text||"").split("\n").map(s => s.replace(/^[-*•]\s*/, "").trim()).filter(Boolean).map(line => {
      const { name, qty, unit } = readAmount(line), same = was.find(g => g.name.toLowerCase()===name.toLowerCase()), d = app.state.itemDefaults[name.toLowerCase()];
      return { name, qty:qty||1, unit:unit||"each", cat:(same && same.cat) || (d && !d.deleted && d.cat) || guessAisle(name) || "other" };
    });
  }
  const mealFields = m => [{ name:"name", label:"Name", value:m.name }, { name:"slot", label:"Meal", type:"chips", value:SLOTS[m.slot] ? m.slot : "dinner", options:slots },
    { name:"ingredients", label:"Ingredients, one per line", type:"area", rows:5, value:toLines(m.ingredients), placeholder:"500 g beef\n8 tortillas" }, { name:"steps", label:"Steps, one per line", type:"area", rows:4, value:(m.steps||[]).map(s => typeof s==="string" ? s : s && s.text).join("\n") }];
  const readMeal = (v, was) => ({ name:v.name, slot:v.slot, ingredients:fromLines(v.ingredients, was.ingredients), steps:v.steps.split("\n").map(s => s.trim()).filter(Boolean), cookMins:v.cookMins, servings:v.servings });

  function mealForm(iso, m={}, back){
    const days = Array.from({ length:7 }, (_,i) => addDays(iso, i+1));
    openSheet({ title:m.id ? m.name : "New meal", lead:longDate(iso), fields:[...mealFields(m), { name:"also", label:"Also on", type:"days", options:days.map(d => [d, shortDate(d)]), extra:true }], extraLabel:"Put it on other days too",
      save:v => need(v.name, () => cook(k => k.saveMeal(iso, m.id, readMeal(v, m), v.also), v.also.length ? `${v.name} is on ${v.also.length+1} days` : "")),
      more:m.id ? [{ label:"Cooked it", tone:"peach", run(){ cooked(m.ingredients||[], m.name); } }, { label:"Add missing to Shop", run(){ buyMissing(m); } }, { label:"Remove", tone:"danger", run(){ cook(k => k.removeMeal(iso, m.id), `Removed ${m.name}`); } }]
        : [{ label:"From a link or photo", run(){ fetchRecipe(r => mealForm(iso, r)); } }] });
  }
  function recipeForm(r={}){
    openSheet({ title:r.id ? r.name : "New recipe", fields:[...mealFields(r), { name:"cookMins", label:"Minutes to cook", type:"number", value:r.cookMins||"" }, { name:"servings", label:"Serves", type:"number", value:r.servings||"" }],
      save:v => need(v.name, () => { const saved = cook(k => k.saveRecipe(r.id, readMeal(v, r)), "Saved"); ui.folds["recipe-"+saved.id] = true; }),
      more:r.id ? [gone("recipes", r)] : [] });
  }
  const buyMissing = m => {
    const short = app.kitchen.missing(m.ingredients).filter(g => !app.kitchen.onList(g.name));
    cook(k => k.buyAll(short), short.length ? `Added ${count(short.length, "thing")} to Shop` : "Nothing is missing");
  };
  /* a recipe read from a web link or a photo of a page */
  function fetchRecipe(then){
    const open = async (ask, form) => { const r = await app.read({ mode:"recipe", ...ask }); if(!r || !r.name && !(r.ingredients||[]).length) return "No recipe found there. Try a photo of it."; then({ ...r, id:undefined }); };
    openSheet({ title:"Get a recipe", fields:[{ name:"url", label:"Link", placeholder:"https://" }], saveLabel:"Read the link",
      save:v => /^https?:\/\//i.test(v.url) ? open({ url:v.url }) : "Paste a link that starts with https.", more:[{ label:"Use a photo", async run(){ const image = await app.photo(); return image ? open(image) : ""; } }] });
  }
  /* scanned rows, checked before they go anywhere */
  function review(kind, data){
    const rows = (Array.isArray(data) ? data : (data && data.items)||[]).map(r => ({ name:String((r && r.name)||"").trim(), qty:Number(r && r.qty)>0 ? r.qty : 1, unit:UNITS[r && r.unit] ? r.unit : "each", cat:app.kitchen.categories.some(c => c.id===(r && r.cat)) ? r.cat : "other", price:Number(r && r.price)||0 })).filter(r => r.name);
    if(!rows.length) return "Nothing found. Try a clearer photo.";
    const pick = (name, options, value, label) => `<select name="${name}" aria-label="${label}">${options.map(([v,l]) => `<option value="${esc(v)}"${v===value ? " selected" : ""}>${esc(v==="each" ? "each" : l)}</option>`).join("")}</select>`;
    openSheet({ title:kind==="receipt" ? "Your receipt" : "Your list", lead:"Untick what you don't want and fix anything that's wrong.", saveLabel:"Add these",
      fields:[{ name:"to", label:"Put them in", type:"chips", value:kind==="receipt" ? "pantry" : "shopping", options:[["pantry","The pantry"],["shopping","The shopping list"]] }, ...(kind==="receipt" ? storeFields("") : [])],
      html:`<ul class="scanned">${rows.map((r,i) => `<li><label class="check"><input type="checkbox" name="keep${i}" checked aria-label="Keep ${esc(r.name)}"></label><input name="name${i}" value="${esc(r.name)}" aria-label="Name">${r.price ? `<b>$${r.price.toFixed(2)}</b>` : ""}<div><input name="qty${i}" value="${esc(r.qty)}" inputmode="decimal" aria-label="Amount">${pick("unit"+i, units, r.unit, "Unit")}${pick("cat"+i, aisles(), r.cat, "Aisle")}</div></li>`).join("")}</ul>`,
      save(v, form){
        const get = (name, i) => form.elements[name+i].value, keep = rows.map((r,i) => ({ name:get("name", i), qty:get("qty", i), unit:get("unit", i), cat:get("cat", i), price:r.price, keep:form.elements["keep"+i].checked })).filter(r => r.keep && r.name.trim());
        if(!keep.length) return "Nothing is ticked.";
        cook(k => k.addScanned(keep, { to:v.to, store:v.store===undefined ? "" : storeOf(k, v) }), `Added ${count(keep.length, "thing")}`); location.hash = v.to==="pantry" ? "pantry" : "kitchen";
      } });
  }
  async function scan(kind, who){
    const image = await app.photo(); if(!image) return;
    app.toast("Reading the photo…", null, 60000);
    try {
      const data = await app.read({ ...image, ...(kind==="receipt" ? {} : { mode:kind }), ...(kind==="schedule" && { today:todayISO() }) }); app.quiet();
      const problem = kind==="schedule" ? app.run("schedule", Array.isArray(data) ? data : [], who) : review(kind, data);
      if(problem) app.toast(problem);
    } catch(e){ app.toast(say(e)); }
  }

  return {
    /* ---- shopping ---- */
    store(key){ ui.store = key; app.draw(); },
    buy(id){ cook(k => k.tick(id)); },
    run(key){ const s = app.kitchen.stores().find(x => x.key===key); if(s) cook(k => k.boughtAll(key), `${s.name||"Shopping"}: ${count(s.items.length, "thing")} bought`); },
    shopbar(text){ const added = cook(k => k.addLine(text), a => a.length===1 ? `Added ${a[0].name}` : `Added ${a.length} things`); if(added[0]) ui.store = String(added[0].store||"").trim().toLowerCase(); },
    clearCart(){ cook(k => k.clearCart(), "Cart cleared"); },
    staple(id){ cook(k => k.state.staples.filter(s => !s.deleted && (id==="all" ? !app.kitchen.onList(s.name) : s.id===id)).forEach(s => k.addStaple(s)), id==="all" ? "Staples added" : ""); },
    shopItem(id){
      const i = app.kitchen.shopping.find(x => x.id===id); if(!i) return;
      const kept = app.state.staples.some(s => !s.deleted && s.name.toLowerCase()===i.name.toLowerCase());
      openSheet({ title:i.name, fields:[{ name:"name", label:"Name", value:i.name }, { name:"qty", label:"Amount", type:"number", value:i.qty }, { name:"unit", label:"Unit", type:"select", value:i.unit||"each", options:units }, ...storeFields(i.store),
          { name:"cat", label:"Aisle", type:"select", value:app.kitchen.categoryOf(i), options:aisles() }, { name:"staple", label:"Something we always buy", type:"check", value:kept, hint:"Keeps it under Staples, one tap from the list." }],
        save:v => need(v.name, () => cook(k => { k.saveShopItem(id, { ...v, store:storeOf(k, v) }); if(v.staple!==kept) k.toggleStaple(k.find("shopping", id)); })),
        more:[...(i.checked ? [] : [-1,1].map(by => ({ label:by<0 ? "Move up" : "Move down", run(){ cook(k => k.move("shopping", id, by)); } }))), gone("shopping", i)] });
    },
    /* ---- pantry ---- */
    pantrybar(text){ cook(k => text.split(",").forEach(t => k.addPantry(t)), "Added to the pantry"); },
    nudge(id, { by }){ cook(k => k.nudge("pantry", id, Number(by))); },
    pantryItem(id){
      const i = app.kitchen.pantry.find(x => x.id===id); if(!i) return;
      const pack = packOf(app.state, i.name), date = i.expiresAt ? isoOf(new Date(i.expiresAt)) : "", num = (name, label, value, more) => ({ name, label, type:"number", value:value||"", extra:true, ...more });
      openSheet({ title:i.name, extraLabel:"Packs, prices and running out", fields:[{ name:"name", label:"Name", value:i.name }, { name:"qty", label:"How much is left", type:"number", value:i.qty ?? 0 }, { name:"unit", label:"Unit", type:"select", value:i.unit||"each", options:units },
          { name:"cat", label:"Aisle", type:"select", value:app.kitchen.categoryOf(i), options:aisles() }, { name:"expires", label:"Use by", type:"date", value:date }, { name:"everyday", label:"We use this all the time", type:"check", value:i.everyday, hint:"Goes on the list a few days before it runs out." },
          num("full", "A full amount", i.full), num("lowAt", "Running low at", i.lowAt, { hint:"Empty uses the setting for everything." }), num("daysPerPack", "Days a full amount lasts", i.daysPerPack, { hint:"Empty learns it from how fast you use it." }),
          num("packPer", "One pack holds", pack && pack.per), { name:"packUnit", label:"Pack unit", type:"select", value:pack ? pack.unit : "each", options:units, extra:true }, num("price", "Price for one", i.price)],
        save:v => need(v.name, () => cook(k => k.savePantryItem(id, v))),
        more:[{ label:"Add to Shop", run(){ cook(k => k.add(i.name), `${i.name} is on the list`); } }, { label:i.low ? "Not running low" : "Mark as low", run(){ cook(k => k.toggleLow(id)); } }, gone("pantry", i)] });
    },
    /* ---- meals ---- */
    meal(id, { on }){ const m = app.kitchen.mealsOn(on).find(x => x.id===id); if(m) mealForm(on, m); },
    newMeal(iso){ mealForm(iso); },
    mealDay(iso){
      const now = app.kitchen.mealsOn(iso), ready = app.kitchen.canMake(), list = [...ready, ...app.kitchen.recipes.filter(r => !ready.includes(r))];
      openSheet({ title:plainDay(iso)==="today" ? "Today" : `${plainDay(iso)}, ${longDate(iso)}`, html:`${now.map(m => card("peach", `<small>${SLOTS[m.slot]||"Dinner"}</small>${esc(m.name)}`, stockLine(app.kitchen, m), does("meal", m.id, { on:iso }))).join("")}
        ${buttons(button(now.length ? "Add another meal" : "Type a meal", does("newMeal", iso), "main"))}${list.length ? heading("Or pick a recipe")+`<div class="picks">${list.map(r => `<button ${does("useRecipe", r.id, { on:iso })}><b>${esc(r.name)}</b><span class="${ready.includes(r) ? "ok" : ""}">${ready.includes(r) ? "Ready" : r.cookMins>0 ? r.cookMins+" min" : ""}</span></button>`).join("")}</div>` : ""}` });
    },
    useRecipe(id, { on }){ const r = recipe(id); closeSheet(); if(r) cook(k => { k.putMeal(on, r); k.find("recipes", id).usedAt = Date.now(); }, `${r.name} is on ${plainDay(on)}`); },
    fillWeek(){
      openSheet({ title:"Fill empty days", lead:"Picks dinners from your recipes, using up what goes off first.", saveLabel:"Fill them",
        fields:[{ name:"every", label:"Cook", type:"chips", value:"2", options:[["1","Every day"],["2","Every other day"],["3","Every third day"]] }, { name:"veg", label:"No meat", type:"check" }, { name:"quick", label:"30 minutes or less", type:"check" }],
        save(v){
          const n = cook(k => k.fillWeek(ui.week, { ...v, every:Number(v.every) }), n => n>0 ? `Planned ${count(n, "dinner")}` : "");
          if(n<0) return v.veg || v.quick ? "No saved recipe fits that. Try fewer limits." : "Save a recipe or two first.";
        } });
    },
    shopWeek(){ cook(k => k.shopForWeek(ui.week), n => `Added ${count(n, "thing")} to Shop`); },
    copyWeek(){ const n = cook(k => k.copyWeek(ui.week), n => `Copied ${count(n, "meal")}`); if(n){ ui.week = addDays(ui.week, 7); app.draw(); } },
    /* ---- recipes ---- */
    recipes(value){ ui.recipes = value; app.draw(); },
    recipe(id){ ui.recipes = "all"; ui.find = ""; ui.folds["recipe-"+id] = true; },     // the link itself opens Recipes
    serves(id, { by }){ const r = recipe(id); ui.serves[id] = Math.min(50, Math.max(1, (ui.serves[id]||Number(r.servings))+Number(by))); app.draw(); },
    editRecipe(id){ const r = recipe(id); if(r) recipeForm(r); },
    planRecipe(id){
      const r = recipe(id), days = Array.from({ length:14 }, (_,i) => addDays(todayISO(), i));
      openSheet({ title:r.name, fields:[{ name:"days", label:"Which days?", type:"days", options:days.map(d => [d, d===todayISO() ? "Today" : shortDate(d)]) }, { name:"slot", label:"Meal", type:"chips", value:SLOTS[r.slot] ? r.slot : "dinner", options:slots }], saveLabel:"Put it on",
        save(v){ if(!v.days.length) return "Pick a day."; cook(k => { v.days.forEach(d => k.putMeal(d, { ...scaled(r), slot:v.slot })); k.find("recipes", id).usedAt = Date.now(); }, `${r.name} is on ${v.days.length===1 ? plainDay(v.days[0]) : v.days.length+" days"}`); } });
    },
    cookRecipe(id){ const r = scaled(recipe(id)); ask(`Cook ${r.name}?`, "Takes the ingredients out of the pantry. What runs short goes on the shopping list.", "Cook it", () => { cooked(r.ingredients, r.name); }); },
    shopRecipe(id){ buyMissing(scaled(recipe(id))); },
    newRecipe(){
      openSheet({ title:"Add a recipe", more:[{ label:"Type it in", tone:"main", run(){ recipeForm(); } }, { label:"From a link or photo", run(){ fetchRecipe(recipeForm); } }, { label:"Ideas from an AI", run(){ ideas(); } }] });
    },
    scan(kind, { who }){
      if(kind!=="list") return scan(kind, who);
      openSheet({ title:"Scan a photo", more:[{ label:"A shopping list", tone:"main", run(){ closeSheet(); scan("list"); } }, { label:"A receipt", run(){ closeSheet(); scan("receipt"); } }] });
    },
    /* ---- settings for the kitchen ---- */
    kitchenSwitch(key){ cook(k => k.setting({ autoRestock:"autoRestockAt", autoList:"autoListAt", predict:"predictAt" }[key], { [key]:k.state[key]===false })); },
    kitchenNumbers(){
      const s = app.state;
      openSheet({ title:"When to restock", fields:[{ name:"pct", label:"Running low means this much is left (%)", type:"number", value:Math.round(s.autoListPct*100) }, { name:"lead", label:"List staples this many days early", type:"number", value:s.predictLead }],
        save(v){ const within = (x, most, usual) => Math.min(most, Math.max(1, Math.round(parseFloat(x)||usual))); cook(k => { k.setting("autoListAt", { autoListPct:within(v.pct, 100, 10)/100 }); k.setting("predictAt", { predictLead:within(v.lead, 14, 3) }); }); } });
    },
    avoid(){ openSheet({ title:"Foods to avoid", lead:"Goes along when you ask an AI for recipe ideas.", fields:[{ name:"prefs", label:"Foods and tastes", type:"area", rows:3, value:app.state.prefs, placeholder:"No mushrooms, not too spicy" }], save(v){ cook(k => k.setting("prefsAt", { prefs:v.prefs })); } }); },
    /* ---- stores and aisles ---- */
    aisles(name){ ui.aisles = name; app.draw(); },
    storebar(name){ ui.aisles = cook(k => k.addStore(name)); app.draw(); },
    moveAisle(id, { by }){ const store = app.state.stores.includes(ui.aisles) ? ui.aisles : app.state.stores[0], order = shift(app.kitchen.aisles(store), id, by); cook(k => k.setAisles(store, order)); },
    resetAisles(store){ cook(k => k.setAisles(store, null), "Back to the usual order"); },
    moveCategory(id, { by }){ const list = app.kitchen.categories.filter(c => c.id!=="other"), order = shift(list.map(c => c.id), id, by); cook(k => k.saveCategories(order.map(x => list.find(c => c.id===x)))); },
    category(id){
      const list = app.kitchen.categories.filter(c => c.id!=="other"), c = list.find(x => x.id===id);
      openSheet({ title:c ? c.name : "Add a category", focus:c ? "" : "name", fields:[{ name:"name", label:"Name", value:c && c.name }],
        save:v => need(v.name, () => cook(k => k.saveCategories(c ? list.map(x => x.id===id ? { ...x, name:v.name } : x) : [...list, { name:v.name }]))),
        more:c ? [{ label:"Remove", tone:"danger", run(){ cook(k => k.saveCategories(list.filter(x => x.id!==id)), `Removed ${c.name}. Its things are under Other`); } }] : [] });
    },
    usual(key){
      const d = app.state.itemDefaults[key];
      openSheet({ title:d.name||key, fields:storeFields(d.store), save(v){ cook(k => k.setDefaultStore(key, storeOf(k, v))); }, more:[{ label:"Forget it", tone:"danger", run(){ cook(k => k.forget(key), "Forgotten"); } }] });
    },
  };

  /* with the servings picked on screen */
  function scaled(r){ const times = ui.serves[r.id] && Number(r.servings)>0 ? ui.serves[r.id]/r.servings : 1; return times===1 ? r : { ...r, ingredients:(r.ingredients||[]).map(g => ({ ...g, qty:Math.round((parseFloat(g.qty)||1)*times*1000)/1000 })) }; }
  function shift(list, id, by){ const from = list.indexOf(id), to = from+Number(by); if(to>=0 && to<list.length) list.splice(to, 0, list.splice(from, 1)[0]); return list; }
  function ideas(){
    openSheet({ title:"Ideas from an AI", lead:"Copy the question into ChatGPT, Claude or another AI. It knows what's in your pantry. Then paste the whole answer here.", fields:[{ name:"reply", label:"The answer", type:"area", rows:5 }], saveLabel:"Save the recipes",
      save(v){
        const list = readRecipes(v.reply); if(!list || !list.length) return "No recipes found in that. Copy the whole answer, down to the last bracket.";
        cook(k => k.importRecipes(list, ui.week), r => r.added+r.updated ? `Saved ${count(r.added+r.updated, "recipe")}${r.placed ? ", "+r.placed+" on the plan" : ""}` : "Nothing new in there");
      }, more:[{ label:"Copy the question", tone:"main", async run(){ return await app.copy(recipePrompt(app.state)) ? "Copied. Paste it into your AI, then come back." : "Couldn't copy on this phone."; } }] });
  }
}
