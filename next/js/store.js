/* Where the plan comes from and where changes go.
 *
 * Mk 2 starts on a PRACTICE COPY: the family's real plan is read once and
 * copied to a separate household ("<code>-practice"). It moves to the real plan
 * only when someone chooses that in Settings, or when the family began in
 * Mk 2. placeRef() decides which household every read and write goes to. Siri
 * inboxes, reminder sign-ups and the reminder log are left out of the copy.
 *
 * The Week side is one document per item and the database's own offline queue
 * looks after it. The kitchen is one shared document, so this phone keeps its
 * own changes to it aside and adds them in a transaction (kitchen-merge.js). */
import { app as fbApp, fs } from "./firebase.js";
import { PlanError } from "./errors.js";
import { editKitchen } from "./kitchen-edits.js";
import { addChanges, changesBetween, merge, normalize } from "./kitchen-merge.js";

const SUFFIX = "-practice";
const MARKER = "meta:mk2copy";       // saved last, so a half-finished copy is never used
const HOME = "meta:mk2home";         // this family started in Mk 2, so there is nothing to practise on
const BATCH = 400;                   // Firestore allows 500 writes at a time
const RETRY = 20000;
const KEYS = { code:"mk2-code", me:"mk2-me", plan:"mk2-plan", place:"mk2-place", kitchenCode:"mk2-kitchen", waiting:"mk2-waiting" };

const keep = (k, v) => { try { v==null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch(e){} };
const kept = k => { try { return localStorage.getItem(k) || ""; } catch(e){ return ""; } };
const parsed = k => { try { return JSON.parse(kept(k)); } catch(e){ return null; } };

export const session = {
  get code(){ return kept(KEYS.code); }, set code(v){ keep(KEYS.code, v); },
  get me(){ return kept(KEYS.me); },     set me(v){ keep(KEYS.me, v); },
  /* "real", or "practice" */
  get place(){ return kept(KEYS.place)==="real" ? "real" : "practice"; }, set place(v){ keep(KEYS.place, v); },
  /* the code already typed into the current app in this browser, if any */
  get liveCode(){ return kept("ow-household"); },
  clear(){ Object.values(KEYS).forEach(k => keep(k, null)); },
};
/* the last plan seen, so the app opens straight away and works offline */
export function savedPlan(){
  const p = parsed(KEYS.plan);
  return p && p.code===session.code && p.place===session.place ? { items:p.items, kitchen:withWaiting(p.kitchen) } : null;
}
const savePlan = (items, kitchen) => keep(KEYS.plan, JSON.stringify({ code:session.code, place:session.place, items, kitchen }));

export function cleanCode(text){
  const code = String(text||"").trim();
  return code.endsWith(SUFFIX) ? code.slice(0, -SUFFIX.length) : code;
}
const usable = code => !!code && !code.includes("/") && code!=="." && code!=="..";
const tidied = code => code.toLowerCase().replace(/\s+/g, "-");      // the Kitchen tidies the code it's given

const offline = () => new PlanError("Couldn't reach your plan. Check your signal and try again.");

let db;
function database(){
  if(!db) db = fs.initializeFirestore(fbApp, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
  return db;
}
const household = (code, ...path) => fs.doc(database(), "households", code, ...path);
/* the only way to a writable place inside the practice household */
const practiceRef = (code, ...path) => household(cleanCode(code)+SUFFIX, ...path);
const isReal = () => session.place==="real";
const placeRef = (...path) => isReal() ? household(session.code, ...path) : practiceRef(session.code, ...path);
const kitchenRef = (...path) => isReal() ? household(kept(KEYS.kitchenCode)||tidied(session.code), ...path) : practiceRef(session.code, ...path);
const batches = async jobs => {
  for(let i=0; i<jobs.length; i+=BATCH){
    const batch = fs.writeBatch(database());
    jobs.slice(i, i+BATCH).forEach(job => job(batch));
    await batch.commit();
  }
};

/* ---- reading and copying the real plan ---- */
/* the kitchen's half can sit under a tidied spelling of the code */
async function findKitchen(code){
  for(const c of new Set([code, tidied(code)])){
    const root = await fs.getDocFromServer(household(c));
    if(root.exists()) return { code:c, data:root.data() };
  }
  return null;
}
/* Straight from the server. Null when nothing lives under the code. */
async function readReal(code){
  let items, kitchen;
  try {
    [items, kitchen] = await Promise.all([fs.getDocsFromServer(fs.collection(household(code), "items")), findKitchen(code)]);
  } catch(e){ throw offline(); }
  if(items.empty && !kitchen) return null;
  const out = {};
  items.forEach(d => { out[d.id] = d.data(); });
  return { items:out, kitchen:kitchen && kitchen.data };
}
async function writeCopy(code, real){
  const old = await fs.getDocsFromServer(fs.collection(practiceRef(code), "items"));
  const jobs = [b => b.delete(practiceRef(code, "items", MARKER))];
  const have = {};
  old.forEach(d => {
    have[d.id] = JSON.stringify(d.data());
    if(!(d.id in real.items) && d.id!==MARKER) jobs.push(b => b.delete(practiceRef(code, "items", d.id)));
  });
  Object.entries(real.items).forEach(([id, data]) => {     // only what's different, so copying again is quick
    if(have[id]!==JSON.stringify(data)) jobs.push(b => b.set(practiceRef(code, "items", id), data));
  });
  jobs.push(b => real.kitchen ? b.set(practiceRef(code), real.kitchen) : b.delete(practiceRef(code)));
  await batches(jobs);
  await fs.setDoc(practiceRef(code, "items", MARKER), { id:MARKER, kind:"meta", done:true, ts:Date.now() });
}

/* Copy the real plan again, replacing whatever is in the practice copy. */
export async function refreshCopy(){
  if(!navigator.onLine) throw offline();
  const code = session.code, real = await readReal(code);
  if(!real) throw new PlanError("There's no plan under that code any more, so the practice copy was left alone.");
  setWaiting(null);
  try { await writeCopy(code, real); } catch(e){ throw offline(); }
}

/* ---- joining, starting and moving ---- */
/* Join with a household code. The first phone makes the practice copy; the next one shares it. */
export async function join(text){
  const code = cleanCode(text);
  if(!usable(code)) throw new PlanError("Type the code your family already uses.");
  if(!navigator.onLine) throw offline();
  let marker, home;
  try { [marker, home] = await Promise.all([fs.getDocFromServer(practiceRef(code, "items", MARKER)), fs.getDocFromServer(household(code, "items", HOME))]); } catch(e){ throw offline(); }
  if(!marker.exists() && !home.exists()){
    const real = await readReal(code);
    if(!real) throw new PlanError("No plan found under that code. Check the spelling, including capitals.");
    try { await writeCopy(code, real); } catch(e){ throw offline(); }
  }
  Object.assign(session, { code, place:home.exists() ? "real" : "practice" });
}
/* A new family gets a code nobody could guess, because the code is the only key. */
export async function start(steps){
  if(!navigator.onLine) throw offline();
  const letters = "abcdefghjkmnpqrstuvwxyz23456789", random = crypto.getRandomValues(new Uint8Array(15));
  const code = [...random].map((n,i) => (i && i%5===0 ? "-" : "")+letters[n%letters.length]).join("");
  try { await batches([...steps, { put:{ id:HOME, kind:"meta", done:true } }].map(s => b => b.set(household(code, "items", s.put.id), s.put))); } catch(e){ throw offline(); }
  Object.assign(session, { code, place:"real" });
}
/* Move this phone between the practice copy and the real plan. */
export async function usePlace(place){
  if(!navigator.onLine) throw offline();
  if(!await allSent()) throw new PlanError("Some changes are still being sent. Try again in a moment.");
  if(place==="real"){
    let found; try { found = await findKitchen(session.code); } catch(e){ throw offline(); }
    keep(KEYS.kitchenCode, found ? found.code : tidied(session.code));
  }
  setWaiting(null); session.place = place;
}

/* ---- the Week side ---- */
const clean = o => JSON.parse(JSON.stringify(o));      // the database refuses undefined
/* Carry out steps from week-edits.js. With no signal they wait their turn. */
export function saveSteps(steps, onProblem){
  const failed = e => { if(e.code!=="not-found") onProblem(e); };     // changed something the other phone just deleted
  if(steps.length>20 && steps.every(s => s.put)) return batches(steps.map(s => b => b.set(placeRef("items", s.put.id), clean(s.put)))).catch(failed);
  steps.forEach(s => {
    const ref = placeRef("items", s.put ? s.put.id : s.drop || s.edit);
    (s.put ? fs.setDoc(ref, clean(s.put)) : s.drop ? fs.deleteDoc(ref)
      : fs.updateDoc(ref, Object.fromEntries(Object.entries(s.fields).map(([k, v]) => [k, v===undefined ? fs.deleteField() : v])))).catch(failed);
  });
}

/* ---- the kitchen ---- */
let shared = null;                   // the kitchen document as last seen on the server
let sending = null, retry = 0, tell = () => {};
const waiting = () => { const w = parsed(KEYS.waiting); return w && w.code===session.code && w.place===session.place ? w.changes : null; };
const setWaiting = changes => keep(KEYS.waiting, changes && JSON.stringify({ code:session.code, place:session.place, changes }));
const withWaiting = doc => { const w = waiting(); return w ? merge(doc, w) : doc; };
export const kitchenNow = () => normalize(structuredClone(withWaiting(shared)));

/* Change the kitchen: change(kit) gets the editor from kitchen-edits.js. Returns
   what changed, so it can be undone, and what tidying up put on the list. */
export function changeKitchen(change, { tidy=true }={}){
  const before = kitchenNow(), state = structuredClone(before), kit = editKitchen(state);
  const result = change(kit), listed = tidy ? kit.tidyUp() : [], changes = changesBetween(before, state);
  setWaiting(addChanges(waiting(), clean(changes)));
  tell(); send();
  return { before, changes, result, listed };
}
/* Read, change and save the shared document in one go, whatever other phones are doing. */
const together = change => fs.runTransaction(database(), async tx => {
  const snap = await tx.get(kitchenRef()), was = snap.exists() ? snap.data() : null, next = await change(was, tx);
  if(next) tx.set(kitchenRef(), clean({ ...was, ...next }));
  return next||was;
});
function send(){
  clearTimeout(retry);
  if(sending || !waiting() || !navigator.onLine) return sending;
  const sent = kept(KEYS.waiting), changes = waiting(), code = session.code, place = session.place;
  sending = together(doc => merge(doc, changes)).then(doc => {
    sending = null;
    if(session.code!==code || session.place!==place) return;
    shared = doc;
    /* changed again meanwhile: send the lot once more, which is harmless */
    if(kept(KEYS.waiting)===sent) setWaiting(null); else send();
  }, () => { sending = null; retry = setTimeout(send, RETRY); });
  return sending;
}
window.addEventListener("online", send);
/* Finish what other apps left half done, on the shared copy so it happens once:
   shops ticked off in the current app's Week, dates on vegetables, things running out. */
const settle = () => together(doc => {
  if(!doc) return null;
  const before = normalize(doc), state = structuredClone(before), kit = editKitchen(state);
  if(kit.owed()) kit.settle();
  kit.tidyUp();
  return JSON.stringify(state)===JSON.stringify(before) ? null : state;
}).catch(() => {});

/* true once everything done on this phone has reached the shared plan */
export async function allSent(){
  const wait = ms => new Promise(done => setTimeout(() => done(false), ms));
  if(!db) return !waiting();
  const week = Promise.race([fs.waitForPendingWrites(database()).then(() => true), wait(4000)]);
  await Promise.race([Promise.resolve(send()), wait(4000)]);
  return await week && !waiting();
}

/* ---- following the plan ----
   onChange gets { items, kitchen, synced } every time it changes. onArrival gets
   whatever Siri left: (kind, data), kind being "todo" or "food". */
export function follow(onChange, onArrival){
  const was = parsed(KEYS.plan), saved = was && was.code===session.code && was.place===session.place ? was : null;
  const now = { items:saved && saved.items, seen:!!saved, synced:false };
  let settled = false, stopped = false;
  shared = saved && saved.kitchen;
  tell = () => {
    if(stopped || !now.items || !now.seen) return;
    if(!isReal() && !now.items[MARKER]) return;            // a copy being replaced: wait for the whole thing
    savePlan(now.items, shared);
    onChange({ items:now.items, kitchen:withWaiting(shared), synced:now.synced });
    if(now.synced && shared && (!settled || shared.shopping && shared.shopping.some(i => i && i.pantryDue))){
      settled = true; Promise.resolve(send()).then(() => stopped || settle());
    }
  };
  const lost = () => onChange({ error:true });
  const opts = { includeMetadataChanges:true };
  const arrivals = (ref, kind) => fs.onSnapshot(ref, snap => snap.docChanges().filter(c => c.type==="added").forEach(({ doc }) => {
    /* whichever phone takes it out of the inbox is the one that adds it */
    fs.runTransaction(database(), async tx => { const d = await tx.get(doc.ref); if(!d.exists()) return null; tx.delete(doc.ref); return d.data(); })
      .then(data => { if(data) onArrival(kind, data); }).catch(() => {});
  }), () => {});
  const stops = [
    fs.onSnapshot(fs.collection(placeRef(), "items"), opts, snap => {
      if(snap.empty && snap.metadata.fromCache) return;      // nothing saved on this phone yet
      now.items = {}; snap.forEach(d => { now.items[d.id] = d.data(); });
      now.synced = !snap.metadata.fromCache; tell();
    }, lost),
    fs.onSnapshot(kitchenRef(), opts, snap => { shared = snap.exists() ? snap.data() : null; now.seen = true; tell(); }, lost),
    arrivals(fs.collection(placeRef(), "inbox"), "todo"),
    arrivals(fs.collection(kitchenRef(), "kinbox"), "food"),
  ];
  send();
  return () => { stopped = true; tell = () => {}; stops.forEach(stop => stop()); };
}

/* ---- reminders: this phone's sign-up, read by reminders/sender.js ---- */
export const savePush = (id, doc) => fs.setDoc(placeRef("push", id), doc);
export const dropPush = id => fs.deleteDoc(placeRef("push", id));

/* ---- scanning: photos go to the family's own reader (kitchen/receipt-worker.js) ---- */
const READER = "https://our-kitchen-receipt.budgeman101.workers.dev";
export async function readPhoto(ask){
  if(!navigator.onLine) throw new PlanError("Scanning needs a signal. Try again when you're online.");
  let res, data;
  try { res = await fetch(READER, { method:"POST", headers:{ "Content-Type":"application/json" }, body:JSON.stringify({ household:session.code, ...ask }) }); data = await res.json(); } catch(e){}
  if(res && (res.status===403 || res.status===429) && data && data.error) throw new PlanError(data.error);
  if(!res || !res.ok || !data || data.error) throw new PlanError(ask.url ? "Couldn't read that link. Try a photo of the recipe." : "Couldn't read that. Try a clearer photo.");
  const left = res.headers.get("x-uses-left");
  return { data, left:left===null ? null : Number(left) };
}

/* Clear the database's own offline copy off this phone. If Mk 2 is open in
   another tab the browser won't allow it, and the copy stays until next time. */
export async function forget(){
  if(!db) return;
  const old = db; db = null; shared = null;
  try { await fs.terminate(old); await fs.clearIndexedDbPersistence(old); } catch(e){}
}
