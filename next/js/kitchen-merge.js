/* The kitchen lives in one document, so two phones can hold different versions
 * of it. Every item carries the time it last changed, and a deleted item stays
 * behind as a marker for a week. That makes versions safe to combine: item by
 * item, the newer one wins.
 *
 * A phone keeps only what it changed itself (changesBetween) and adds that to
 * the shared document (merge). Changes made with no signal can then never
 * replace the other phone's. */
import { CATEGORIES } from "./groceries.js";

const KEEP_DELETED = 7*24*60*60*1000;
const expired = x => !!(x && x.deleted && Date.now()-(x.updatedAt||0)>KEEP_DELETED);
const items = a => (Array.isArray(a) ? a : []).filter(x => x && !expired(x));
const isMap = o => !!o && typeof o==="object" && !Array.isArray(o);
const map = (o, fix=x => x) => Object.fromEntries(Object.entries(isMap(o) ? o : {}).filter(([,v]) => v && !expired(v)).map(([k,v]) => [k, fix(v)]));
const LISTS = ["shopping","pantry","recipes","staples","categories","purchases"];
const MAPS = ["itemDefaults","storeAisleOrder","packs"];
/* settings that travel together, with the time they were last changed */
const SETTINGS = [["autoRestockAt",["autoRestock"]],["autoListAt",["autoList","autoListPct"]],["prefsAt",["prefs"]],["predictAt",["predict","predictLead"]],["notifyAt",["notify","notifyLead"]]];

/* The whole document, with every part present and in range. */
export function normalize(doc){
  const d = isMap(doc) ? doc : {}, num = (v, fallback) => Number(v)>0 ? Number(v) : fallback;
  const out = { meals:Object.fromEntries(Object.entries(isMap(d.meals) ? d.meals : {}).map(([k,v]) => [k, items(v)]).filter(([,v]) => v.length)),
    stores:(Array.isArray(d.stores) ? d.stores : []).filter(s => typeof s==="string"),
    autoRestock:d.autoRestock!==false, autoList:d.autoList!==false, autoListPct:Number(d.autoListPct)<=1 ? num(d.autoListPct, 0.1) : 0.1,
    prefs:typeof d.prefs==="string" ? d.prefs : "", predict:d.predict!==false, predictLead:num(d.predictLead, 3), notify:d.notify===true, notifyLead:num(d.notifyLead, 2) };
  LISTS.forEach(k => { out[k] = items(d[k]); });
  MAPS.forEach(k => { out[k] = map(d[k]); });
  SETTINGS.forEach(([at]) => { out[at] = Number(d[at])||0; });
  out.pantry = out.pantry.map(p => ({ ...p, full:Math.max(Number(p.full)||0, Number(p.qty)||0) }));      // the most there's been counts as full
  out.categories = out.categories.filter(c => c.id && typeof c.name==="string");
  if(!out.categories.some(c => !c.deleted)) out.categories = CATEGORIES.map(([id,name],order) => ({ id, name, order, updatedAt:0 }));
  if(!out.categories.some(c => c.id==="other" && !c.deleted)) out.categories.push({ id:"other", name:"Other", order:999, updatedAt:0 });
  return out;
}

const newer = (a, b) => !a ? b : !b ? a : (b.updatedAt||0)>=(a.updatedAt||0) ? b : a;
function mergeList(a, b){
  const all = new Map();
  [...(a||[]), ...(b||[])].forEach(x => { if(x && x.id!=null) all.set(x.id, newer(all.get(x.id), x)); });
  return [...all.values()].filter(x => !expired(x));
}
const mergeMap = (a={}, b={}) => map(Object.fromEntries([...Object.keys(a), ...Object.keys(b)].map(k => [k, newer(a[k], b[k])])));
export function merge(doc, changes){
  const d = normalize(doc), c = changes||{}, out = { ...d };
  LISTS.forEach(k => { out[k] = mergeList(d[k], c[k]); });
  MAPS.forEach(k => { out[k] = mergeMap(d[k], c[k]); });
  const meals = c.meals||{};
  out.meals = Object.fromEntries([...new Set([...Object.keys(d.meals), ...Object.keys(meals)])].map(k => [k, mergeList(d.meals[k], meals[k])]).filter(([,v]) => v.length));
  (c.stores||[]).forEach(s => { if(!out.stores.some(x => x.toLowerCase()===s.toLowerCase())) out.stores = [...out.stores, s]; });
  SETTINGS.forEach(([at, keys]) => { if(c[at]!=null && c[at]>=d[at]) [at, ...keys].forEach(k => { out[k] = c[k]; }); });
  return out;
}

/* What changed from one version to the next: whole items, nothing else. */
const differs = (a, b) => JSON.stringify(a)!==JSON.stringify(b);
export function changesBetween(before, after){
  const list = (a=[], b=[]) => { const was = new Map(a.map(x => [x.id, x])); return b.filter(x => differs(was.get(x.id), x)); };
  const keys = (a={}, b={}, pick) => Object.fromEntries(Object.keys(b).filter(k => differs(a[k], b[k])).map(k => [k, pick ? pick(a[k], b[k]) : b[k]]));
  const out = { stores:after.stores.filter(s => !before.stores.includes(s)), meals:keys(before.meals, after.meals, list) };
  LISTS.forEach(k => { out[k] = list(before[k], after[k]); });
  MAPS.forEach(k => { out[k] = keys(before[k], after[k]); });
  SETTINGS.forEach(([at, names]) => { if(differs(before[at], after[at])) [at, ...names].forEach(k => { out[k] = after[k]; }); });
  return out;
}
/* two rounds of changes made before the first could be sent */
export function addChanges(first, second){
  if(!first) return second;
  const out = { ...first, ...second, stores:[...new Set([...first.stores, ...second.stores])],
    meals:Object.fromEntries([...new Set([...Object.keys(first.meals), ...Object.keys(second.meals)])].map(k => [k, mergeList(first.meals[k], second.meals[k])])) };
  LISTS.forEach(k => { out[k] = mergeList(first[k], second[k]); });
  MAPS.forEach(k => { out[k] = { ...first[k], ...second[k] }; });
  return out;
}
/* Puts back what a change touched and leaves everything since then alone. */
export function undoChange(state, before, changes){
  const at = Date.now(), stamp = x => ({ ...x, updatedAt:Math.max(at, (x.updatedAt||0)+1) });
  const list = (now, was=[], changed=[]) => {
    const ids = new Map(changed.map(x => [x.id, was.find(w => w.id===x.id)]));
    return now.map(x => !ids.has(x.id) ? x : stamp({ ...(ids.get(x.id) ? { deleted:false, ...ids.get(x.id) } : { ...x, deleted:true }), updatedAt:x.updatedAt }));
  };
  LISTS.forEach(k => { state[k] = list(state[k], before[k], changes[k]); });
  Object.keys(changes.meals||{}).forEach(k => { state.meals[k] = list(state.meals[k]||[], before.meals[k], changes.meals[k]); });
  MAPS.forEach(k => Object.keys(changes[k]||{}).forEach(name => { const now = state[k][name], was = before[k][name];
    if(now) state[k][name] = stamp({ ...(was ? { deleted:false, ...was } : { ...now, deleted:true }), updatedAt:now.updatedAt }); }));
}
