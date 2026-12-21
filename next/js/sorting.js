/* Works out where something typed or spoken belongs: whose job it is, which part
   of the list, which day. The word lists are the current app's (../../app.js). */
import { addDays, dateOf, isoOf, toMin, todayISO, weekdayOf } from "./dates.js";
import { AREAS } from "./plan.js";

/* first match wins, so specific areas come before broad ones */
const AREA_RULES = [
  ["personal", /\b(nails?|toenails?|cuticles?|rosary|bio.?oil|ulike|hair.?removal|haircut)\b/],
  ["selling",  /\b(sell|listing|price|marketplace|kijiji)\b|^list\b/],
  ["pets",     /\b(pets?|dogs?|cats?|lou ?lou|vet|leash|litter)\b/],
  ["plants",   /\bplants?\b/],
  ["shop",     /\b(shop|dresser|workbench)\b/],
  ["laundry",  /\b(laundry|fold(ing)?|iron(ing)?|clothes)\b/],
  ["yard",     /\b(weed\w*|lawn|rake|garden|prun\w+|raspberr\w+|patio|hose|mow\w*|de.?pest|diatomaceous|hedge|fence|bbq|barbecue)\b/],
  ["garage",   /\b(garage|ladder|chargers?|cords?)\b/],
  ["kitchen",  /\b(dishwasher|pantry|slow.?cooker|dehydrator|green bin|fridge|freezer|meal.?plan\w*|kitchen|dishes)\b/],
  ["paint",    /\b(paint\w*|prime|frame)\b/],
  ["errands",  /\b(grocer\w*|depot|dollarama|recycl\w*|tires?|temu|order\w*|returns?|pick.?up|ipad|bank|mail|post office|truck)\b/],
  ["organizing",/\b(organi[sz]\w+|bookshel(f|ves)|books)\b/],
  ["house",    /\b(shel(f|ves)|move the|curtains?|picture)\b/],
  ["cleaning", /\b(clean\w*|wash\w*|wipe|dust\w*|vacuum|mop|scrub|tidy\w*|declutter|sheets?|rugs?|shower|bathroom|sweep|bins?)\b/],
];
const TOGETHER = /\b(to the shop|shel(f|ves)|both|together|family)\b|\bwe\b/;
/* The original household's habits. Other families skip these: a typed name still
   counts, and anything else is everyone's until someone changes it. */
const WHO_RULES = [
  ["lindsay", /\b(laundry|fold(ing)?|sell|listing|price|plants?|nails?|cuticles?|rosary|bio.?oil|ulike|pantry|meal.?plan\w*|temu|walls|rugs?|stroller|wagon|swing|toy room|bookshel(f|ves)|maiya|lindsay)\b/],
  ["ben",     /\b(weed\w*|lawn|rake|garden|prun\w+|patio|bbq|barbecue|hose|garage|ladder|chargers?|cords?|paint\w*|prime|frame|grocer\w*|depot|dollarama|recycl\w*|tires?|truck|ipad|dishwasher|bed.?sheets|under the bed|ottoman|tv|ledges|ben)\b/],
];
const AREA_WHO_DEFAULT = { shop:"both", house:"both", cleaning:"lindsay", kitchen:"lindsay",
  laundry:"lindsay", yard:"ben", garage:"ben", paint:"ben", selling:"lindsay", organizing:"lindsay",
  plants:"lindsay", pets:"ben", errands:"ben", personal:"lindsay", other:"both" };

const nameIn = (text, plan) => {
  const m = plan.members.find(p => new RegExp("\\b"+p.name.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")+"\\b").test(text));
  return m ? m.id : null;
};
/* { area, who } for a to-do or a project */
export function classify(text, plan){
  const s = String(text).toLowerCase(), hit = AREA_RULES.find(r => r[1].test(s)), area = hit ? hit[0] : "other";
  return { area, who:whoFor(s, plan) || (plan.original ? AREA_WHO_DEFAULT[area] || "both" : "both") };
}
/* whose a project step is: the project's person unless the wording says otherwise */
export const stepWho = (text, fallback, plan) => whoFor(String(text).toLowerCase(), plan) || fallback || "both";
export const namedIn = (text, plan) => nameIn(String(text).toLowerCase(), plan);
function whoFor(s, plan){
  if(TOGETHER.test(s)) return "both";
  const habit = plan.original && WHO_RULES.find(r => r[1].test(s));
  return nameIn(s, plan) || (habit ? habit[0] : null);
}

const DAYS = ["monday","tuesday","wednesday","thursday","friday","saturday","sunday"];
const nextDay = word => word==="today" ? todayISO() : word==="tomorrow" ? addDays(todayISO(), 1)
  : addDays(todayISO(), (DAYS.indexOf(word)-weekdayOf(todayISO())+7)%7);
/* "... on thursday" or "... tomorrow" puts a task on that day */
export function pullDay(text){
  const m = /\s*\b(?:on|for)\s+(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\s*\b(today|tomorrow)\b\s*$/i.exec(String(text));
  if(!m) return { text:String(text), iso:null };
  return { text:String(text).replace(m[0], " ").replace(/\s{2,}/g, " ").trim(), iso:nextDay((m[1]||m[2]).toLowerCase()) };
}

/* ---- the Add box: "Dentist Wednesday 2 pm" ---- */
const MONTHS = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
const TIME = "(noon|midnight|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)|\\d{1,2}:\\d{2})";
const pad = n => String(n).padStart(2, "0");
function readTime(raw, after=""){
  const s = String(raw||"").toLowerCase().replace(/\s+/g, "");
  if(s==="noon") return "12:00";
  if(s==="midnight") return "00:00";
  const m = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/.exec(s); if(!m) return "";
  let h = +m[1]; const min = +(m[2]||0);
  if(h>23 || min>59 || (m[3] && (h<1 || h>12))) return "";
  if(m[3]) h = h%12+(m[3]==="pm" ? 12 : 0);
  else if(after && h<12 && h*60+min<=toMin(after)) h += 12;    // "8 to 5" means 5 pm
  return pad(h)+":"+pad(min);
}
/* Reads the day, time and repeat out of the text. What's left is the name. */
export function readWhen(raw){
  let text = " "+String(raw).trim()+" ", date = null, start = "", end = "", repeat = false, daily = "";
  const take = (re, fn) => { const m = re.exec(text); if(m && fn(m)!==false) text = text.replace(m[0], " "); return !!m; };
  take(/\s(?:every|each)\s+(day|morning|night|evening)\b/i, m => { daily = /night|evening/i.test(m[1]) ? "night" : /morning/i.test(m[1]) ? "morning" : "each"; });
  take(new RegExp("\\s(?:every|each)\\s+("+DAYS.join("|")+")s?\\b","i"), m => { date = nextDay(m[1].toLowerCase()); repeat = true; });
  if(!date) take(new RegExp("\\s(?:on\\s+|for\\s+|this\\s+)?(today|tonight|tomorrow|"+DAYS.join("|")+")\\b","i"), m => { date = nextDay(m[1].toLowerCase().replace("tonight","today")); });
  if(!date) take(new RegExp("\\s(?:on\\s+)?("+MONTHS.join("|")+")[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:|\\s*(?:am|pm))","i"), m => {
    const year = dateOf(todayISO()).getFullYear(), month = MONTHS.indexOf(m[1].toLowerCase()), d = new Date(year, month, +m[2]);
    if(d.getMonth()!==month) return false;
    date = isoOf(d) < todayISO() ? isoOf(new Date(year+1, month, +m[2])) : isoOf(d);
  });
  if(!take(new RegExp("\\s(?:at\\s+|from\\s+)?(\\d{1,2}|"+TIME.slice(1,-1)+")\\s*(?:to|until|till|-|\u2013)\\s*(\\d{1,2}|"+TIME.slice(1,-1)+")(?=\\s)","i"), m => {
    const last = readTime(m[2]);
    let first = readTime(m[1]);
    if(!/[ap]m|noon|midnight/i.test(m[1]) && /pm/i.test(m[2]) && first && toMin(first)+720<toMin(last) && +m[1]<7) first = readTime(m[1]+"pm");
    if(!first || !last || !(/am|pm|:|noon|midnight/i.test(m[0]) || /\b(works?|working|shift)\b/i.test(raw))) return false;
    start = first; end = /[ap]m|noon|midnight/i.test(m[2]) ? last : readTime(m[2], first);
  })) take(new RegExp("\\s(?:at\\s+|from\\s+)?"+TIME+"(?=\\s)","i"), m => { start = readTime(m[1]); return !!start; });
  if(!start) take(/\sat\s+(\d{1,2})(?=\s)/i, m => { const h = +m[1]; if(h<1 || h>12) return false; start = pad(h<7 ? h+12 : h)+":00"; });   // "at 3" is the afternoon
  return { text:text.replace(/\s+/g, " ").trim(), date, start, end, repeat, daily };
}
/* A first guess for the Add box, always changeable. knownFood(name) says whether
   the kitchen has met something before. */
export function guessAdd(raw, plan, knownFood){
  const all = String(raw).trim(), when = readWhen(all), low = all.toLowerCase();
  const who = namedIn(low, plan);
  let type = "todo", text = when.text || all;
  const food = text.replace(/^(buy|get|pick up|grab|we need|need|add)\s+(some\s+)?/i, "");
  if(/^note\b[:,]?\s+/i.test(all)){ type = "note"; text = all.replace(/^note\b[:,]?\s+/i, ""); }
  else if(/\b(works?|working|shift)\b/.test(low) && when.start){ type = "shift"; text = ""; }
  else if(when.daily) type = "daily";
  else if(when.start || /\b(appointment|appt|dentist|doctor|checkup|check-up)\b/.test(low) && when.date) type = "appt";
  else if(!when.date && food && food.split(/,|\s+and\s+/i).every(f => knownFood(f.trim()))){ type = "shop"; text = food; }
  else if(/^project\b[:,]?\s+/i.test(all)){ type = "project"; text = all.replace(/^project\b[:,]?\s+/i, ""); }
  const auto = classify(text, plan);
  return { ...when, type, text:text.slice(0,1).toUpperCase()+text.slice(1), area:AREAS[auto.area] ? auto.area : "other",
    who: type==="todo" || type==="project" ? auto.who : who || "both" };
}
