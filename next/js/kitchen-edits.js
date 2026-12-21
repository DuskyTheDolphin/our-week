/* Changes to the kitchen: shopping, pantry, meals, recipes and their settings.
 *
 * editKitchen(state) wraps a full kitchen document (see kitchen-merge.js) and
 * changes it in place. Anything touched gets a new time stamp, and deleting
 * only marks an item, so changes from two phones can be combined. The rules
 * are carried over from ../../kitchen/index.html. */
import { addDays, isoOf, todayISO } from "./dates.js";
import { PACKS, SLOTS, UNITS, convert, guessAisle, keepsFor, measured, readAmount, round3 } from "./groceries.js";
import { makeKitchen } from "./kitchen.js";

const DAY = 864e5;
export const uid = () => Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const live = list => list.filter(i => !i.deleted);
const low = s => String(s||"").trim().toLowerCase();
const byOrder = (a,b) => (a.order??1e9)-(b.order??1e9);
const step = i => Number(i.pack) || UNITS[i.unit||"each"] || 1;
const average = (was, now) => was>0 ? was*0.6+now*0.4 : now;      // recent weeks count for more

/* the pack a food comes in: what the family set, else the usual one */
export function packOf(state, name){
  const own = state.packs[low(name)];
  if(own) return !own.deleted && Number(own.per)>0 ? { per:Number(own.per), unit:own.unit||"each" } : own.deleted ? null : PACKS[low(name)]||null;
  return Object.hasOwn(PACKS, low(name)) ? PACKS[low(name)] : null;
}
/* days until something runs out: from how fast it goes, a set pack life, or how often it's bought */
export function runsOutIn(p){
  const qty = Number(p.qty)||0, full = Number(p.full)||0;
  if(p.burnRate>0 && (p.rateN||0)>=2) return qty/p.burnRate;
  if(p.daysPerPack>0 && full>0) return qty/full*p.daysPerPack;
  if(p.restockGap>0 && p.lastRestockAt) return p.restockGap-(Date.now()-p.lastRestockAt)/DAY;
  return null;
}
/* pull recipes out of a pasted AI reply: a code block, the whole text, or the first [ ... ] */
export function readRecipes(text){
  const parse = s => { try { const v = JSON.parse(s.trim()); return Array.isArray(v) ? v : v && Array.isArray(v.recipes) ? v.recipes : null; } catch(e){ return null; } };
  const t = String(text||""), block = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  return (block && parse(block[1])) || parse(t) || (t.includes("[") && parse(t.slice(t.indexOf("["), t.lastIndexOf("]")+1))) || null;
}

export function editKitchen(state){
  const now = Date.now();
  const touch = i => { i.updatedAt = Math.max(now, (i.updatedAt||0)+1); i.deleted = false; return i; };
  const bury = i => { touch(i).deleted = true; };
  const look = () => makeKitchen(state);
  const aisle = id => state.categories.some(c => c.id===id && !c.deleted) ? id : "other";
  const memory = name => { const d = state.itemDefaults[low(name)]; return d && !d.deleted ? d : null; };
  const find = (list, id) => state[list].find(i => i.id===id && !i.deleted);
  const inPantry = name => live(state.pantry).find(i => low(i.name)===low(name));

  /* ---- shopping ---- */
  const listed = (name, store, unit) => live(state.shopping).find(i => !i.checked && low(i.name)===low(name) && (i.store||"")===store && (i.unit||"each")===unit);
  function toList(name, qty, cat, store, unit="each", pack=0){
    let i = listed(name, store, unit);
    if(i) i.qty = round3((i.qty||0)+qty);
    else state.shopping.push(i = { id:uid(), name:String(name).trim(), qty, cat:aisle(cat), store, unit, checked:false });
    if(pack) i.pack = pack;
    return touch(i);
  }
  /* for recipes and top-ups, where the amount is known */
  const need = (name, qty, cat, unit) => { const d = memory(name); return toList(name, qty, cat||"other", d ? d.store||"" : "", unit||"each"); };
  /* for typed groceries: "milk" means one pack of milk */
  function add(name, { store, cat, unit } = {}){
    name = String(name||"").trim(); if(!name) return null;
    const d = memory(name)||{}, pack = packOf(state, name);
    store = store ?? d.store ?? ""; cat = cat || d.cat || guessAisle(name) || "other"; unit = unit || d.unit || "each";
    const packed = pack && (unit==="each" || unit===pack.unit);
    return toList(name, packed ? pack.per : 1, cat, store, packed ? pack.unit : unit, packed ? pack.per : 0);
  }
  function remember(name, { store="", cat="other", unit="each" }){ state.itemDefaults[low(name)] = touch({ name:String(name).trim(), store, cat, unit }); }
  /* "potatoes in costco produce": only when every word after "in" is a known store or aisle */
  const ALIASES = { veggies:"produce", vegetables:"produce", fruit:"produce", freezer:"frozen", freezers:"frozen", drinks:"beverages", cleaning:"household", cleaners:"household" };
  function spokenPlace(raw){
    const cuts = [...raw.matchAll(/\s+(?:in|at|from)\s+/gi)].reverse();
    for(const cut of cuts){
      const name = raw.slice(0, cut.index).trim(), words = raw.slice(cut.index+cut[0].length).split(/\s+/).filter(w => w && !/^(the|a|an|and|aisle|section|shelf)$/i.test(w));
      if(!name || !words.length) continue;
      let store = null, cat = null;
      const known = words.every(w => {
        const s = state.stores.find(x => low(x).split(/\s+/).includes(low(w)));
        const c = ALIASES[low(w)] || (live(state.categories).find(x => x.id===low(w) || low(x.name).split(/[^a-z]+/).includes(low(w)))||{}).id;
        if(s && !store) store = s; else if(c && (!cat || c===cat)) cat = c; else return false;
        return true;
      });
      if(known && (store||cat)) return { name, store, cat };
    }
    return { name:raw };
  }
  /* one spoken or typed line, which may hold several things: "2 milk, 500 g beef and
     potatoes in costco". A store picked on screen (at) is the default. */
  function addLine(text, times=1, at){
    return String(text||"").replace(/\s+and\s+/gi, ", ").split(",").map(s => s.trim()).filter(Boolean).map(raw => {
      const said = memory(raw) ? { name:raw, qty:null, unit:null } : readAmount(raw), { name, store, cat } = spokenPlace(said.name), d = memory(name)||{};
      const to = { store:store || at || d.store || "", cat:cat || d.cat || guessAisle(name) || "other", unit:d.unit||"each" };
      if(store||cat) remember(name, to);
      if(said.unit) return toList(name, said.qty, to.cat, to.store, said.unit);
      let i = null;
      for(let n=0; n<Math.min(99, Math.max(1, Math.round((said.qty||1)*times))); n++) i = add(name, to);
      return i;
    }).filter(Boolean);
  }
  /* bought things go into the pantry, and come out again if unticked */
  function stock(name, amount, unit="each", cat){
    let p = inPantry(name); const pack = packOf(state, name);
    if(!p){
      if(amount<=0) return;
      state.pantry.push(p = { id:uid(), name, qty:0, cat:aisle(cat), unit:unit==="each" && pack ? pack.unit : unit, low:false, full:0 });
    }
    if(pack && !p.pack) p.pack = pack.per;
    p.qty = round3(Math.max(0, (p.qty||0)+(convert(amount, unit, p.unit) ?? amount)));
    if(amount>0){ p.low = false; p.full = Math.max(Number(p.full)||0, p.qty); if(!almostGone(p)) p.autoListed = false; }
    touch(p);
  }
  function restock(i){
    delete i.pantryDue;
    if(!state.autoRestock || !!i.checked===!!i.restocked) return;
    stock(i.name, (i.checked ? 1 : -1)*(i.qty||1), i.unit||"each", i.cat);
    i.restocked = !!i.checked;
  }
  function tick(id){ const i = find("shopping", id); if(!i) return; i.checked = !i.checked; touch(i); restock(i); }
  function boughtAll(key){ live(state.shopping).filter(i => !i.checked && i.name && low(i.store)===key).forEach(i => tick(i.id)); }
  /* a shop ticked off in the current app's Week leaves pantryDue for the kitchen to finish */
  const owed = () => state.shopping.some(i => i.pantryDue);
  function settle(){ state.shopping.filter(i => i.pantryDue).forEach(i => { restock(i); i.updatedAt = Math.max(now, (i.updatedAt||0)+1); }); }

  /* ---- pantry ---- */
  function almostGone(p){
    const full = Number(p.full)||0; if(full<=0) return false;
    const line = full*(state.autoListPct>0 ? state.autoListPct : 0.1);
    return (Number(p.qty)||0) <= (!measured(p.unit) && full>1 ? Math.max(line, 1) : line)+1e-9;
  }
  function addPantry(name, { cat, unit } = {}){
    name = String(name||"").trim(); if(!name) return;
    const pack = packOf(state, name), packed = pack && (!unit || unit==="each" || unit===pack.unit), qty = packed ? pack.per : 1;
    let p = inPantry(name);
    if(!p) state.pantry.push(p = { id:uid(), name, qty:0, cat:aisle(cat||guessAisle(name)), unit:packed ? pack.unit : unit||"each", low:false, full:0 });
    if(packed){ p.pack = pack.per; if(!p.unit || p.unit==="each") p.unit = pack.unit; }
    p.qty = round3((p.qty||0)+qty); p.full = Math.max(Number(p.full)||0, p.qty);
    if(!almostGone(p)) p.autoListed = false;
    touch(p);
  }
  /* one tap on plus or minus */
  function nudge(list, id, by){
    const i = find(list, id); if(!i) return;
    const one = step(i);
    i.qty = Math.max(list==="pantry" ? 0 : one, round3((i.qty??1)+by*one));
    if(list==="pantry" && by>0){ i.full = Math.max(Number(i.full)||0, i.qty); if(!almostGone(i)) i.autoListed = false; }
    touch(i);
  }
  function saveShopItem(id, f){
    const i = find("shopping", id); if(!i) return;
    Object.assign(i, { name:f.name.trim(), cat:aisle(f.cat), unit:f.unit||"each", qty:Math.max(0, parseFloat(f.qty)||0), store:f.store||"" });
    touch(i); remember(i.name, i);
  }
  function savePantryItem(id, f){
    const i = find("pantry", id); if(!i) return;
    const n = v => Math.max(0, parseFloat(v)||0), qty = n(f.qty), key = low(f.name), per = n(f.packPer);
    Object.assign(i, { name:f.name.trim(), cat:aisle(f.cat), unit:f.unit||"each", qty, lowAt:n(f.lowAt), full:n(f.full) || Math.max(Number(i.full)||0, qty),
      everyday:!!f.everyday, daysPerPack:n(f.daysPerPack), price:n(f.price) });
    if(!f.expires) i.expiresAt = 0;                             // fresh vegetables get their usual date back
    else if(!i.expiresAt || isoOf(new Date(i.expiresAt))!==f.expires){ i.expiresAt = new Date(f.expires+"T23:59:59").getTime(); i.addedAt = i.addedAt||now; }
    if(per>0){
      const was = packOf(state, f.name);
      if(!was || was.per!==per || was.unit!==f.packUnit) state.packs[key] = { per, unit:f.packUnit||"each", src:"user", updatedAt:now };
      i.pack = per; if(i.unit==="each") i.unit = f.packUnit||"each";
    } else { if(PACKS[key] || state.packs[key]) state.packs[key] = { deleted:true, src:"user", updatedAt:now }; delete i.pack; }
    if(!i.everyday) i.predListed = false;
    if(!almostGone(i)) i.autoListed = false;
    touch(i);
  }
  const toggleLow = id => { const i = find("pantry", id); if(i){ i.low = !i.low; touch(i); } };
  const removeFrom = (list, id) => { const i = find(list, id); if(i) bury(i); };
  /* up or down within its aisle (and store) */
  function move(list, id, by){
    const i = find(list, id); if(!i) return;
    const all = live(state[list]).filter(x => aisle(x.cat)===aisle(i.cat) && (list!=="shopping" || !x.checked && (x.store||"")===(i.store||""))).sort(byOrder);
    const from = all.indexOf(i), to = from+by; if(to<0 || to>=all.length) return;
    all.splice(to, 0, all.splice(from, 1)[0]);
    all.forEach((x,k) => { if(x.order!==k){ x.order = k; touch(x); } });
  }
  const clearCart = () => live(state.shopping).filter(i => i.checked).forEach(bury);

  /* ---- staples ---- */
  const staple = name => live(state.staples).find(s => low(s.name)===low(name));
  function toggleStaple(i){
    const s = staple(i.name);
    if(s) bury(s); else state.staples.push(touch({ id:uid(), name:i.name, cat:i.cat||guessAisle(i.name)||"other", store:i.store||(memory(i.name)||{}).store||"", unit:i.unit||"each" }));
  }
  const addStaple = s => add(s.name, { store:s.store || (memory(s.name)||{}).store || "", cat:s.cat||guessAisle(s.name)||"other", unit:s.unit||"each" });

  /* ---- stores and aisles ---- */
  function addStore(name){ name = String(name||"").trim(); const has = state.stores.find(s => low(s)===low(name)); if(name && !has) state.stores.push(name); return has||name; }
  const setAisles = (store, order) => { state.storeAisleOrder[store] = order ? { order, updatedAt:now } : { order:[], updatedAt:now, deleted:true }; };
  /* list: every category in order, as { id, name }; new ones have no id */
  function saveCategories(list){
    const kept = list.map(c => c.id);
    live(state.categories).filter(c => c.id!=="other" && !kept.includes(c.id)).forEach(c => {
      [...live(state.shopping), ...live(state.pantry)].forEach(i => { if(i.cat===c.id){ i.cat = "other"; touch(i); } });
      c.updatedAt = now; c.deleted = true;
    });
    list.filter(c => c.id!=="other" && String(c.name||"").trim()).forEach((c, order) => {
      const was = c.id && state.categories.find(x => x.id===c.id && !x.deleted), name = c.name.trim().slice(0,24);
      if(!was) state.categories.push({ id:"cat-"+uid(), name, order, custom:true, updatedAt:now });
      else if(was.name!==name || was.order!==order) Object.assign(was, { name, order, updatedAt:now });
    });
  }
  const setDefaultStore = (key, store) => { const d = state.itemDefaults[key]; if(d){ d.store = store; touch(d); } };
  const forget = key => { const d = state.itemDefaults[key]; if(d) bury(d); };
  /* at is the time stamp the setting keeps, such as "autoListAt" */
  const setting = (at, values) => { Object.assign(state, values); state[at] = Math.max(now, (state[at]||0)+1); };

  /* ---- meals ---- */
  const copyOf = m => ({ name:m.name, slot:SLOTS[m.slot] ? m.slot : "dinner", ingredients:(m.ingredients||[]).map(g => ({ ...g })), steps:(m.steps||[]).slice() });
  const mealsOn = iso => live(state.meals[iso]||[]);
  function putMeal(iso, m){ const doc = touch({ id:uid(), ...copyOf(m) }); (state.meals[iso] = state.meals[iso]||[]).push(doc); return doc; }
  const findRecipe = name => live(state.recipes).find(r => low(r.name)===low(name));
  /* saving a meal also keeps it as a recipe */
  function saveMeal(iso, id, f, alsoOn=[]){
    const was = id && mealsOn(iso).find(m => m.id===id), m = was ? touch(Object.assign(was, copyOf(f))) : putMeal(iso, f), r = findRecipe(f.name);
    if(r){ Object.assign(r, { ...copyOf(f), name:r.name, steps:f.steps.length ? f.steps.slice() : r.steps||[], usedAt:now }); touch(r); }
    else state.recipes.push(touch({ id:uid(), ...copyOf(f), usedAt:now }));
    alsoOn.forEach(day => putMeal(day, m));
    return m;
  }
  const removeMeal = (iso, id) => { const m = mealsOn(iso).find(x => x.id===id); if(m) bury(m); };
  /* take what's needed out of the pantry; what's short goes on the list */
  function cook(ingredients){
    let used = 0, short = 0;
    ingredients.forEach(g => {
      const want = parseFloat(g.qty)||0, p = inPantry(g.name), unit = g.unit||"each"; if(want<=0) return;
      const inTheirs = p ? convert(want, unit, p.unit||"each") : null;
      if(inTheirs==null){ need(g.name, want, g.cat, unit); short++; return; }
      const take = Math.min(p.qty||0, inTheirs), left = round3(convert(inTheirs-take, p.unit||"each", unit));
      p.qty = round3((p.qty||0)-take); if(take>0) used++;
      if(left>0){ need(g.name, left, p.cat, unit); short++; }
      if(left>0 || p.qty<=0) p.low = true;
      touch(p);
    });
    return { used, short };
  }
  const buyAll = (ingredients, times=1) => ingredients.forEach(g => need(g.name, round3((parseFloat(g.qty)||1)*times), g.cat, g.unit));
  /* a week's ingredients added up, less what the pantry has */
  function shortFor(monday){
    const sum = new Map();
    look().week(monday).flatMap(d => d.meals).flatMap(m => m.ingredients||[]).filter(g => g.name).forEach(g => {
      const key = low(g.name)+"|"+(g.unit||"each"), row = sum.get(key) || { name:g.name, qty:0, cat:g.cat||"other", unit:g.unit||"each" };
      row.qty = round3(row.qty+(parseFloat(g.qty)||1)); sum.set(key, row);
    });
    return [...sum.values()].map(g => {
      const p = inPantry(g.name), want = p ? convert(g.qty, g.unit, p.unit||"each") : null;
      return want==null ? g : { ...g, qty:round3(convert(want-Math.min(p.qty||0, want), p.unit||"each", g.unit)) };
    }).filter(g => g.qty>0);
  }
  const shopForWeek = monday => { const short = shortFor(monday); short.forEach(g => need(g.name, g.qty, g.cat, g.unit)); return short.length; };
  function copyWeek(monday){
    const all = look().week(monday).flatMap(d => d.meals.map(m => [addDays(d.iso, 7), m]));
    all.forEach(([iso, m]) => putMeal(iso, m)); return all.length;
  }
  /* Fill empty dinners: food going off first, then what hasn't been had lately.
     every: 1 cooks daily, 2 has leftovers the next day, 3 for two days. */
  function fillWeek(monday, { veg, quick, every=1 }){
    const kitchen = look(), meaty = g => (g.cat||"other")==="meat" || guessAisle(g.name)==="meat";
    const pool = kitchen.recipes.filter(r => (!veg || !(r.ingredients||[]).some(meaty)) && (!quick || Number(r.cookMins)>0 && Number(r.cookMins)<=30));
    if(!pool.length) return -1;
    const recent = new Set(recentMeals().map(low)), taken = new Set(kitchen.week(monday).flatMap(d => d.meals.map(m => low(m.name))));
    const firstOf = (list, ok) => { const some = list.filter(ok); return some.length ? some : list; };
    const soonest = (a,b) => { const x = kitchen.urgency(a), y = kitchen.urgency(b); return x===y ? (a.usedAt||0)-(b.usedAt||0) : x-y; };
    let filled = 0, last = null, since = every;
    kitchen.week(monday).forEach(({ iso, meals }) => {
      const own = meals.find(m => m.slot==="dinner");
      if(own){ last = own; since = 1; return; }
      filled++;
      if(last && since<every){ since++; putMeal(iso, { name:/leftovers/i.test(last.name) ? last.name : last.name+" (leftovers)", slot:"dinner" }); return; }
      last = firstOf(firstOf(pool, r => !taken.has(low(r.name))), r => !recent.has(low(r.name))).slice().sort(soonest)[0];
      taken.add(low(last.name)); since = 1; putMeal(iso, { ...last, slot:"dinner" });
    });
    return filled;
  }
  const recentMeals = () => [...new Set(Array.from({ length:8 }, (_,i) => addDays(todayISO(), -i)).flatMap(iso => mealsOn(iso).map(m => m.name)).filter(Boolean))].slice(0,40);

  /* ---- recipes ---- */
  function saveRecipe(id, f){
    const was = id && find("recipes", id), r = was || { id:uid() };
    Object.assign(r, copyOf(f), { cookMins:Math.max(0, parseInt(f.cookMins,10)||0), servings:Math.max(0, parseInt(f.servings,10)||0), usedAt:now });
    if(!was) state.recipes.push(r);
    return touch(r);
  }
  /* recipes pasted back from an AI; one with a day also lands on the plan */
  function importRecipes(list, monday){
    const done = { added:0, updated:0, placed:0 };
    (list||[]).forEach(raw => {
      const name = String((raw && raw.name)||"").trim(); if(!name) return;
      const c = { name, slot:SLOTS[raw.slot] ? raw.slot : "dinner", cookMins:Math.max(0, parseInt(raw.cookMins,10)||0), servings:Math.max(0, parseInt(raw.servings,10)||0),
        steps:(Array.isArray(raw.steps) ? raw.steps : []).map(s => String(s||"").trim()).filter(Boolean).slice(0,50),
        ingredients:(Array.isArray(raw.ingredients) ? raw.ingredients : []).map(g => ({ name:String((g && g.name)||"").trim(), qty:Number(g && g.qty)>0 ? Number(g.qty) : 1,
          unit:g && UNITS[g.unit] ? g.unit : "each", cat:aisle(g && g.cat) })).filter(g => g.name).slice(0,80) };
      const r = findRecipe(name);
      if(r){ Object.assign(r, { slot:c.slot, ingredients:c.ingredients, usedAt:now }); ["steps","cookMins","servings"].forEach(k => { if(k==="steps" ? c.steps.length : c[k]) r[k] = c[k]; }); touch(r); done.updated++; }
      else { state.recipes.push(touch({ id:uid(), ...c, usedAt:now })); done.added++; }
      const day = String(raw.date||raw.day||"").trim(), at = ["mon","tue","wed","thu","fri","sat","sun"].indexOf(day.toLowerCase().slice(0,3));
      const iso = /^\d{4}-\d\d-\d\d$/.test(day) ? day : at>=0 ? addDays(monday, at) : "";
      if(iso && !mealsOn(iso).some(m => m.slot===c.slot && low(m.name)===low(name))){ putMeal(iso, c); done.placed++; }
    });
    return done;
  }

  /* ---- scanned receipts and lists ---- */
  /* real measured buys teach the pack size; two that agree are enough */
  function learnPack(name, qty, unit){
    const key = low(name), was = state.packs[key]||{};
    if(!key || !(qty>0) || !measured(unit) || was.src==="user") return;
    const samples = [...(was.samples||[]), { q:qty, u:unit }].slice(-6), count = u => samples.filter(s => s.u===u).length;
    const usual = [...new Set(samples.map(s => s.u))].sort((a,b) => count(b)-count(a))[0], sizes = samples.filter(s => s.u===usual).map(s => s.q).sort((a,b) => a-b);
    state.packs[key] = { ...was, samples, updatedAt:now, ...(sizes.length>=2 && { per:sizes[Math.floor(sizes.length/2)], unit:usual, src:"receipt", deleted:false }) };
  }
  function addScanned(rows, { to, store="", date=todayISO() }){
    rows.forEach(r => {
      const name = r.name.trim(), qty = parseFloat(r.qty)>0 ? parseFloat(r.qty) : 1, unit = UNITS[r.unit] ? r.unit : "each", cat = aisle(r.cat), price = Number(r.price)||0;
      learnPack(name, qty, unit);
      if(to==="pantry"){ stock(name, qty, unit, cat); if(price>0) touch(inPantry(name)).price = price; }
      else { const i = need(name, qty, cat, unit); if(price>0) i.price = price; }
      if(price>0) state.purchases.push(touch({ id:uid(), name, price, qty, unit, cat, store, date }));
    });
  }

  /* ---- after every change ----
     Dates fresh vegetables, learns how fast things go, and puts what's running
     out on the list. Returns the names it listed. */
  function tidyUp(){
    const listedNow = [];
    const topUp = p => {
      if(look().onList(p.name)) return;
      const short = round3((Number(p.full)||0)-(Number(p.qty)||0)), one = UNITS[p.unit||"each"]||1;
      touch(need(p.name, short>=one ? short : one, p.cat, p.unit)).auto = true; listedNow.push(p.name);
    };
    live(state.pantry).forEach(p => {
      const keeps = p.expiresAt ? null : keepsFor(p.name);
      if(keeps!=null){ p.addedAt = p.addedAt||now; p.expiresAt = p.addedAt+keeps*DAY; touch(p); }
      const qty = Number(p.qty)||0, was = p.lastSeenQty||0, days = (now-p.lastSeenAt)/DAY;
      if(p.lastSeenAt==null){ p.lastSeenAt = now; p.lastSeenQty = qty; }
      else if(qty>was){
        const gap = p.lastRestockAt ? (now-p.lastRestockAt)/DAY : 0;
        if(gap>=0.5) p.restockGap = average(p.restockGap, gap);
        p.lastRestockAt = now; p.lastSeenQty = qty; p.lastSeenAt = now; touch(p);
      } else if(qty<was && days>=0.5){
        p.burnRate = average(p.burnRate, (was-qty)/days); p.rateN = (p.rateN||0)+1; p.lastSeenQty = qty; p.lastSeenAt = now; touch(p);
      }
    });
    if(!state.autoList) return listedNow;
    live(state.pantry).forEach(p => {
      const gone = almostGone(p);
      if(gone===!!p.autoListed) return;
      p.autoListed = gone; touch(p); if(gone) topUp(p);
    });
    if(state.predict) live(state.pantry).filter(p => p.everyday).forEach(p => {
      const days = runsOutIn(p), due = days!=null && days<=state.predictLead;
      if(due===!!p.predListed) return;
      p.predListed = due; touch(p); if(due && !almostGone(p)) topUp(p);
    });
    return listedNow;
  }

  return { state, look, find, add, addLine, need, remember, memory, tick, boughtAll, owed, settle, addPantry, nudge, saveShopItem, savePantryItem, toggleLow, removeFrom, move,
    clearCart, staple, toggleStaple, addStaple, addStore, setAisles, saveCategories, setDefaultStore, forget, setting, putMeal, saveMeal, removeMeal, cook, buyAll,
    shortFor, shopForWeek, copyWeek, fillWeek, recentMeals, saveRecipe, importRecipes, addScanned, tidyUp };
}

/* The prompt to paste into any AI for recipe ideas from what's at home. */
export function recipePrompt(state){
  const kitchen = makeKitchen(state), recent = editKitchen(state).recentMeals();
  const lines = kitchen.pantry.filter(p => p.name).map(p => {
    const days = kitchen.daysLeft(p), flags = [days==null || days>3 ? "" : days<=0 ? "EXPIRING NOW" : `use within ${days}d`, kitchen.isLow(p) && "low"].filter(Boolean);
    return `- ${p.name}${p.qty!=null ? `: ${p.qty}${!p.unit || p.unit==="each" ? "" : " "+p.unit}` : ""}${flags.length ? ` (${flags.join(", ")})` : ""}`;
  });
  return `You are a practical home cook. Suggest 4-6 recipes I could realistically make from what I have at home right now. Assume I have basic staples (salt, pepper, oil, water).

Favour recipes that use what I already have, ESPECIALLY anything flagged "EXPIRING NOW" or "use within Nd" (use these up first), then items flagged "low". A few extra items to buy are fine.

MY PANTRY:
${lines.join("\n") || "(empty)"}
${recent.length ? "\nRECENTLY EATEN (please don't repeat these): "+recent.join(", ")+"\n" : ""}${state.prefs.trim() ? "\nDIETARY PREFERENCES: "+state.prefs.trim()+"\n" : ""}
For EACH recipe, first give me a readable version: the name, why it's a good pick, the ingredients with amounts (note which ones I already have), and short numbered steps.

THEN, at the very end, output ONE JSON code block with ALL the recipes as an array, in EXACTLY this shape:
[
  { "name": "Spaghetti bolognese", "slot": "dinner", "cookMins": 30, "servings": 2,
    "ingredients": [ {"name": "onion", "qty": 1, "unit": "each", "cat": "produce"} ],
    "steps": ["Step one.", "Step two."] }
]

Rules for the JSON:
- "slot" is one of: ${Object.keys(SLOTS).join(", ")}.
- "cat" is one of: ${kitchen.categories.map(c => c.id).join(", ")}.
- "unit" is one of: ${Object.keys(UNITS).join(", ")} (use "each" for whole items; convert cups, spoons, oz and lb to g or ml).
- "qty", "cookMins" and "servings" are numbers. Convert fractions to decimals.
- An ingredient's "name" is the plain food only, with no amounts or prep words.
- Valid JSON only: no comments and no trailing commas.
`;
}

/* ---- spending, from scanned receipts ---- */
export function makeSpending(state){
  const bought = live(state.purchases||[]).filter(p => Number(p.price)>0), each = p => Number(p.price)/(Number(p.qty)>0 ? Number(p.qty) : 1);
  const inMonth = month => {
    const by = {}; bought.filter(p => String(p.date||"").slice(0,7)===month).forEach(p => { by[p.cat||"other"] = (by[p.cat||"other"]||0)+Number(p.price); });
    return { total:Object.values(by).reduce((a,b) => a+b, 0), by:Object.entries(by).sort((a,b) => b[1]-a[1]) };
  };
  function price(name){
    const all = bought.filter(p => low(p.name)===low(name)); if(!all.length) return null;
    const last = all.slice().sort((a,b) => String(b.date).localeCompare(String(a.date)) || (b.updatedAt||0)-(a.updatedAt||0))[0];
    const best = all.reduce((a,b) => each(b)<each(a) ? b : a), avg = all.reduce((n,p) => n+each(p), 0)/all.length;
    return { name:last.name, now:each(last), unit:last.unit||"each", avg, best:best.store||"", up:all.length>=3 && each(last)>avg*1.2, spent:all.reduce((n,p) => n+Number(p.price), 0) };
  }
  const prices = () => [...new Set(bought.map(p => low(p.name)))].map(price).sort((a,b) => b.spent-a.spent).slice(0,12);
  /* roughly what a recipe costs; partial when some prices aren't known */
  function recipe(r){
    let total = 0, known = 0;
    (r.ingredients||[]).forEach(g => {
      const p = price(g.name), own = live(state.pantry||[]).find(i => low(i.name)===low(g.name) && Number(i.price)>0), unit = g.unit||"each";
      const qty = p ? convert(parseFloat(g.qty)||1, unit, p.unit) : own ? convert(parseFloat(g.qty)||1, unit, own.unit||"each") : null;
      if(qty==null) return;
      total += qty*(p ? p.now : Number(own.price)); known++;
    });
    return known ? { total, partial:known<(r.ingredients||[]).length } : null;
  }
  return { any:bought.length>0, inMonth, price, prices, recipe };
}
