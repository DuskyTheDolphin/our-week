/* The Kitchen side of the plan: shopping, meals, pantry, recipes.
 *
 * makeKitchen(doc) wraps the one document Our Kitchen saves for a household
 * and answers questions about it. It never changes anything. The rules are
 * carried over from ../../kitchen/index.html. */
import { addDays, dateOf, isoOf, todayISO } from "./dates.js";

const CATEGORIES = [["produce","Produce"],["dairy","Dairy & Eggs"],["meat","Meat & Seafood"],["bakery","Bakery"],
  ["frozen","Frozen"],["pantry","Pantry"],["beverages","Beverages"],["snacks","Snacks"],["household","Household"],["other","Other"]]
  .map(([id,name],order) => ({ id, name, order }));
const SLOTS = { breakfast:0, lunch:1, dinner:2, snack:3 };
const USE_SOON_DAYS = 2;
/* what each unit measures, and how many base units it holds */
const UNITS = { g:["mass",1], kg:["mass",1000], ml:["vol",1], L:["vol",1000],
  each:["count",1], ea:["count",1], pcs:["count",1], pieces:["count",1], dozen:["count",12] };

const live = a => (Array.isArray(a) ? a : []).filter(x => x && !x.deleted);
const same = (a,b) => String(a||"").trim().toLowerCase()===String(b||"").trim().toLowerCase();
const byOrder = (a,b) => (a.order??1e9)-(b.order??1e9);

/* an amount in another unit, or null when the two can't be compared */
export function convert(amount, from, to){
  from = from||"each"; to = to||"each";
  if(from===to) return amount;
  const a = UNITS[from], b = UNITS[to];
  return a && b && a[0]===b[0] ? amount*a[1]/b[1] : null;
}
const measure = (qty, unit) => { const n = Math.round((qty||0)*100)/100; return !unit || unit==="each" ? String(n) : n+" "+unit; };
/* "2 (8 L)" for things bought in packs, "3 bag" for the rest */
export function amount(i){
  const pack = Number(i.pack)||0, whole = measure(i.qty, i.unit);
  if(pack<=0) return whole;
  const count = String(Math.round((Number(i.qty)||0)/pack*1000)/1000);
  return whole===count ? whole : count+" ("+whole+")";
}

export function makeKitchen(doc){
  const d = doc || {};
  const pantry = live(d.pantry), shopping = live(d.shopping);
  const categories = (() => {
    const own = live(d.categories).filter(c => c.id && typeof c.name==="string");
    const list = own.length ? own : CATEGORIES.slice();
    if(!list.some(c => c.id==="other")) list.push({ id:"other", name:"Other" });
    return list.sort((a,b) => ((a.id==="other")-(b.id==="other")) || (a.order||0)-(b.order||0) || a.name.localeCompare(b.name));
  })();
  const categoryOf = i => categories.some(c => c.id===i.cat) ? i.cat : "other";
  /* items under their aisle headings, in the order given */
  const grouped = (items, order) => order.map(id => ({ id, name:categories.find(c => c.id===id).name,
    items:items.filter(i => categoryOf(i)===id).sort(byOrder) })).filter(g => g.items.length);
  const aisles = store => {
    const own = (d.storeAisleOrder||{})[store];
    const saved = own && !own.deleted && Array.isArray(own.order) ? own.order.filter(id => categories.some(c => c.id===id)) : [];
    return [...saved, ...categories.map(c => c.id).filter(id => !saved.includes(id))];
  };

  /* ---- shopping: one entry per store that still has something to buy ---- */
  function stores(){
    const runs = new Map();
    shopping.filter(i => !i.checked && i.name).forEach(i => {
      const name = String(i.store||"").trim(), key = name.toLowerCase();
      if(!runs.has(key)) runs.set(key, { key, name, items:[] });
      runs.get(key).items.push(i);
    });
    return [...runs.values()].sort((a,b) => (!a.name-!b.name) || a.name.localeCompare(b.name))
      .map(r => ({ ...r, aisles:grouped(r.items, aisles(r.name)) }));
  }
  const inCart = shopping.filter(i => i.checked && i.name);
  const onList = name => shopping.some(i => !i.checked && same(i.name, name));

  /* ---- pantry ---- */
  const daysLeft = i => i.expiresAt ? Math.round((dateOf(isoOf(new Date(i.expiresAt)))-dateOf(todayISO()))/864e5) : null;
  function isLow(i){
    if(i.low) return true;
    const qty = Number(i.qty)||0;
    if(i.lowAt>0 && qty<=i.lowAt) return true;
    if(d.autoList===false) return false;
    const full = Math.max(Number(i.full)||0, qty);
    if(full<=0) return false;
    const share = Number(d.autoListPct)>0 && Number(d.autoListPct)<=1 ? Number(d.autoListPct) : 0.10;
    const weighed = /^(g|kg|ml|L)$/.test(i.unit||"each");
    return qty <= (!weighed && full>1 ? Math.max(full*share, 1) : full*share)+1e-9;
  }
  function pantryGroups(){
    const soon = pantry.filter(i => { const n = daysLeft(i); return n!=null && n<=USE_SOON_DAYS; }).sort((a,b) => daysLeft(a)-daysLeft(b));
    const low = pantry.filter(i => !soon.includes(i) && isLow(i));
    const rest = pantry.filter(i => !soon.includes(i) && !low.includes(i));
    return { soon, low, rest:grouped(rest, categories.map(c => c.id)) };
  }
  /* how much of something is in the pantry, counting only comparable units */
  function stock(name, unit){
    const found = pantry.filter(p => same(p.name, name)).map(p => convert(p.qty||0, p.unit, unit)).filter(n => n!=null);
    return found.length ? found.reduce((a,b) => a+b, 0) : null;
  }
  const missing = ingredients => (ingredients||[]).filter(g => {
    const have = stock(g.name, g.unit);
    return have==null || have < (parseFloat(g.qty)||1)-1e-9;
  });

  /* ---- meals and recipes ---- */
  const mealsOn = iso => live((d.meals||{})[iso]).sort((a,b) => (SLOTS[a.slot]??9)-(SLOTS[b.slot]??9));
  const week = monday => Array.from({ length:7 }, (_,i) => addDays(monday, i)).map(iso => ({ iso, meals:mealsOn(iso) }));
  const recipes = live(d.recipes).filter(r => r.name).sort((a,b) => (b.usedAt||0)-(a.usedAt||0));
  const urgency = r => Math.min(Infinity, ...(r.ingredients||[]).map(g => {
    const p = pantry.find(i => same(i.name, g.name)), n = p ? daysLeft(p) : null;
    return n==null ? Infinity : n;
  }));
  /* recipes the pantry covers in full, the ones using up old food first */
  const canMake = () => recipes.filter(r => (r.ingredients||[]).length && !missing(r.ingredients).length)
    .sort((a,b) => { const x = urgency(a), y = urgency(b); return x===y ? 0 : x-y; });

  return { shopping, pantry, stores, inCart, onList, daysLeft, isLow, pantryGroups, missing, mealsOn, week, recipes, canMake };
}
