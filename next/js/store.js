/* Where the plan comes from.
 *
 * Mk 2 works on a PRACTICE COPY. The family's real plan is read once, copied
 * to a separate household ("<code>-practice"), and never written to: every
 * write in this file goes through practiceRef(), which only builds paths
 * inside the practice household. Siri inboxes, reminder sign-ups and the
 * reminder log are left out of the copy. */
import { app as fbApp, fs } from "./firebase.js";

const SUFFIX = "-practice";
const MARKER = "meta:mk2copy";       // saved last, so a half-finished copy is never used
const BATCH = 400;                   // Firestore allows 500 writes at a time
const KEYS = { code:"mk2-code", me:"mk2-me", plan:"mk2-plan" };

const keep = (k, v) => { try { v==null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch(e){} };
const kept = k => { try { return localStorage.getItem(k) || ""; } catch(e){ return ""; } };

export const session = {
  get code(){ return kept(KEYS.code); }, set code(v){ keep(KEYS.code, v); },
  get me(){ return kept(KEYS.me); },     set me(v){ keep(KEYS.me, v); },
  /* the code already typed into the current app in this browser, if any */
  get liveCode(){ return kept("ow-household"); },
  clear(){ Object.values(KEYS).forEach(k => keep(k, null)); },
};
/* the last plan seen, so the app opens straight away and works offline */
export function savedPlan(){
  try { const p = JSON.parse(kept(KEYS.plan)); return p && p.code===session.code ? p : null; } catch(e){ return null; }
}
const savePlan = (code, items, kitchen) => keep(KEYS.plan, JSON.stringify({ code, items, kitchen }));

export function cleanCode(text){
  const code = String(text||"").trim();
  return code.endsWith(SUFFIX) ? code.slice(0, -SUFFIX.length) : code;
}
const usable = code => !!code && !code.includes("/") && code!=="." && code!=="..";

export class PlanError extends Error {}
const offline = () => new PlanError("Couldn't reach your plan. Check your signal and try again.");

let db;
function database(){
  if(!db) db = fs.initializeFirestore(fbApp, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
  return db;
}
const household = code => fs.doc(database(), "households", code);
/* the only way to a writable place: always inside the practice household */
const practiceRef = (code, ...path) => fs.doc(database(), "households", cleanCode(code)+SUFFIX, ...path);

/* Read the real plan, straight from the server. Null when nothing lives under the code. */
async function readReal(code){
  let items, root;
  try {
    [items, root] = await Promise.all([
      fs.getDocsFromServer(fs.collection(household(code), "items")),
      fs.getDocFromServer(household(code)),
    ]);
    /* the Kitchen tidies the code it's given, so its half can sit under a tidied spelling */
    const tidy = code.toLowerCase().replace(/\s+/g, "-");
    if(!root.exists() && tidy!==code) root = await fs.getDocFromServer(household(tidy));
  } catch(e){ throw offline(); }
  if(items.empty && !root.exists()) return null;
  const out = {};
  items.forEach(d => { out[d.id] = d.data(); });
  return { items:out, kitchen: root.exists() ? root.data() : null };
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
  for(let i=0; i<jobs.length; i+=BATCH){
    const batch = fs.writeBatch(database());
    jobs.slice(i, i+BATCH).forEach(job => job(batch));
    await batch.commit();
  }
  await fs.setDoc(practiceRef(code, "items", MARKER), { id:MARKER, kind:"meta", done:true, ts:Date.now() });
}

/* Copy the real plan again, replacing whatever is in the practice copy. */
export async function refreshCopy(code){
  if(!navigator.onLine) throw offline();
  const real = await readReal(code);
  if(!real) throw new PlanError("There's no plan under that code any more, so the practice copy was left alone.");
  try { await writeCopy(code, real); } catch(e){ throw offline(); }
}

/* Join with a household code. The first phone makes the practice copy; the next one shares it. */
export async function join(text){
  const code = cleanCode(text);
  if(!usable(code)) throw new PlanError("Type the code your family already uses.");
  if(!navigator.onLine) throw offline();
  let marker;
  try { marker = await fs.getDocFromServer(practiceRef(code, "items", MARKER)); } catch(e){ throw offline(); }
  if(!marker.exists()){
    const real = await readReal(code);
    if(!real) throw new PlanError("No plan found under that code. Check the spelling, including capitals.");
    try { await writeCopy(code, real); } catch(e){ throw offline(); }
  }
  return code;
}

/* Follow the practice copy. onChange gets { items, kitchen, synced } every time it changes. */
export function follow(code, onChange){
  const now = { items:null, kitchen:undefined, synced:false };
  const tell = snap => {
    if(!now.items || now.kitchen===undefined) return;
    now.synced = !snap.metadata.fromCache;
    /* while a copy is being replaced the marker is missing: wait for the whole thing */
    if(!now.items[MARKER]) return;
    savePlan(code, now.items, now.kitchen);
    onChange({ ...now });
  };
  const lost = () => onChange({ error:true });
  const opts = { includeMetadataChanges:true };
  const stops = [
    fs.onSnapshot(fs.collection(practiceRef(code), "items"), opts, snap => {
      now.items = {}; snap.forEach(d => { now.items[d.id] = d.data(); }); tell(snap);
    }, lost),
    fs.onSnapshot(practiceRef(code), opts, snap => { now.kitchen = snap.exists() ? snap.data() : null; tell(snap); }, lost),
  ];
  return () => stops.forEach(stop => stop());
}

/* Clear the database's own offline copy off this phone. If Mk 2 is open in
   another tab the browser won't allow it, and the copy stays until next time. */
export async function forget(){
  if(!db) return;
  const old = db; db = null;
  try { await fs.terminate(old); await fs.clearIndexedDbPersistence(old); } catch(e){}
}
