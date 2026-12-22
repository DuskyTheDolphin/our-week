/* Reminders on this phone. Signing up saves the phone's push address and what it
   wants to hear about with the plan; reminders/sender.js does the sending. */
import { dropPush, savePush } from "./store.js";

const VAPID_PUBLIC_KEY = "BO4M0rjTcevPmcBdN76KMv0Z28_oMZ0zByxUh2OsH0pJuOKGnO5sIEO2p2sQkm6g2ZlruNb2rtqiO-LV15GQDQ0";
const KEY = "mk2-reminders";
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const keyBytes = () => Uint8Array.from(atob(VAPID_PUBLIC_KEY.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
/* the same id the current app would give this address */
const idOf = sub => { let h = 0; for(const c of sub.endpoint) h = (h*31+c.charCodeAt(0))|0; return "sub_"+Math.abs(h).toString(36); };
const current = async () => { const reg = await navigator.serviceWorker.getRegistration(); return reg && reg.pushManager.getSubscription(); };

export function wanted(){ try { return { shifts:true, appts:true, food:false, late:false, ...JSON.parse(localStorage.getItem(KEY)) }; } catch(e){ return { shifts:true, appts:true, food:false, late:false }; } }
/* "on", "off", "denied" or "unsupported". Permission alone isn't enough: it stays
   granted after reminders are turned off. */
export async function reminderState(){
  if(!supported()) return "unsupported";
  if(Notification.permission==="denied") return "denied";
  try { return Notification.permission==="granted" && await current() ? "on" : "off"; } catch(e){ return "off"; }
}
/* Save what this phone wants, signing it up or off as needed. Returns the new state. */
export async function setReminders(prefs, me){
  localStorage.setItem(KEY, JSON.stringify(prefs));
  if(!Object.values(prefs).some(Boolean)){ await stopReminders(); return "off"; }
  if(await Notification.requestPermission()!=="granted") return reminderState();
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey:keyBytes() });
  const { endpoint, keys } = sub.toJSON();
  savePush(idOf(sub), { endpoint, p256dh:keys.p256dh, auth:keys.auth, who:me||null, prefs, app:"next", ua:navigator.userAgent, ts:Date.now() }).catch(console.error);
  return "on";
}
export async function stopReminders(){
  if(!supported()) return;
  const sub = await current(); if(!sub) return;
  dropPush(idOf(sub)).catch(() => {});
  await sub.unsubscribe();
}
