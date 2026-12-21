/* Dates are plain local "YYYY-MM-DD" strings everywhere; weeks start on Monday. */
export const DAY_FULL = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
export const DAY_SHORT = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];

export const isoOf = d => d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
export const dateOf = iso => new Date(iso+"T00:00:00");
export const todayISO = () => isoOf(new Date());
export const addDays = (iso, n) => { const d = dateOf(iso); d.setDate(d.getDate()+n); return isoOf(d); };
export const weekdayOf = iso => (dateOf(iso).getDay()+6) % 7;          // Monday = 0
export const mondayOf = iso => addDays(iso, -weekdayOf(iso));
export const dayNum = iso => dateOf(iso).getDate();
export const longDate = iso => dateOf(iso).toLocaleDateString("en-US", { month:"long", day:"numeric" });
export const shortDate = iso => dateOf(iso).toLocaleDateString("en-US", { weekday:"short", month:"short", day:"numeric" });

export function weekRange(monday){
  const end = addDays(monday, 6);
  const sameMonth = monday.slice(0,7) === end.slice(0,7);
  return longDate(monday)+" to "+(sameMonth ? dayNum(end) : longDate(end));
}
export function toMin(hhmm){ const p = String(hhmm||"").split(":"); return (+p[0]||0)*60 + (+p[1]||0); }
/* "17:30" → "5:30 pm", "16:00" → "4 pm" */
export function clock(hhmm){
  if(!hhmm) return "";
  const m = toMin(hhmm), h = Math.floor(m/60), mm = m%60;
  return ((h%12) || 12) + (mm ? ":"+String(mm).padStart(2,"0") : "") + (h<12 ? " am" : " pm");
}
export function ago(ts){
  const s = Math.floor((Date.now()-ts)/1000);
  const n = (v, unit) => v+" "+unit+(v===1?"":"s")+" ago";
  if(s < 60) return "just now";
  if(s < 3600) return n(Math.floor(s/60), "minute");
  if(s < 86400) return n(Math.floor(s/3600), "hour");
  const d = Math.floor(s/86400);
  if(d === 1) return "yesterday";
  if(d < 7) return n(d, "day");
  return new Date(ts).toLocaleDateString("en-US", { month:"long", day:"numeric" });
}
