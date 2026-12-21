/* ================================================================== *
 *  Our Week — a household's shared plan, projects & handoff notes.
 *  Three views: Week (daily plan), Projects, Notes (shared board).
 *  Everything on the day view is editable, addable, and syncs.
 * ================================================================== */

const HAS_DOM = typeof document !== "undefined";
if (typeof localStorage === "undefined") {           // node/test shim
  globalThis.localStorage = { _d:{}, getItem(k){return this._d[k]??null;},
    setItem(k,v){this._d[k]=String(v);}, removeItem(k){delete this._d[k];} };
}

/* ------------------------------------------------------------------ *
 *  CONFIG — paste your Firebase keys here to turn on live phone sync.
 *  Leave the PASTE_ values to run offline on a single device.
 *  Full walkthrough in SETUP-GUIDE.md.
 * ------------------------------------------------------------------ */
const firebaseConfig = {
  apiKey: "AIzaSyDOGNa93lAi7lLzt_wpQl26QFQfWysIyvs",
  authDomain: "our-week-bl-55477.firebaseapp.com",
  projectId: "our-week-bl-55477",
  storageBucket: "our-week-bl-55477.firebasestorage.app",
  messagingSenderId: "579975197541",
  appId: "1:579975197541:web:27e82873afb327da48a78c"
};
// Opening the app with ?local=1 keeps everything on this device — handy
// for trying things out without touching the live shared plan.
const FORCE_LOCAL = HAS_DOM && /[?&]local=1/.test(location.search);
const CONFIGURED = !String(firebaseConfig.apiKey).startsWith("PASTE_") && !FORCE_LOCAL;

/* ------------------------------------------------------------------ *
 *  PUSH REMINDERS — paste your VAPID PUBLIC key here (safe to publish).
 *  The matching private key lives only in the free cloud sender.
 *  Full walkthrough in REMINDERS-SETUP.md.
 * ------------------------------------------------------------------ */
const VAPID_PUBLIC_KEY = "BO4M0rjTcevPmcBdN76KMv0Z28_oMZ0zByxUh2OsH0pJuOKGnO5sIEO2p2sQkm6g2ZlruNb2rtqiO-LV15GQDQ0";
const PUSH_KEYED = /^[A-Za-z0-9_-]{80,}$/.test(VAPID_PUBLIC_KEY);

/* ------------------------------------------------------------------ *
 *  AI schedule scan — shares Our Kitchen's vision Worker (same URL,
 *  same monthly guest-pass allowance keyed on the household code).
 *  Blank = the feature hides itself. See AI-GUEST-PASS.md.
 * ------------------------------------------------------------------ */
const WORKER_URL = "https://our-kitchen-receipt.budgeman101.workers.dev";
const AI_ENABLED = /^https:\/\//.test(WORKER_URL);

/* ============================ constants =========================== */
const WHO = { ben:"Ben", lindsay:"Lindsay", both:"Both" };   // display names by id — rebuilt by applyNames()
const WHO_ORDER = ["ben","lindsay","both"];                  // member ids + "both" last — rebuilt by applyNames()
const DAY_FULL  = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const DAY_SHORT = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const CARE_ICONS = ["i-paw","i-child","i-leaf","i-heart","i-list"];

/* -------------------- household people (members) ------------------ *
 *  Every household keeps its own list of people in one meta:members
 *  doc: { list:[{id, name, color}, …] }. No doc = the two original
 *  slots (ids "ben"/"lindsay", names from meta:names when present), so
 *  every existing household — including the original one — keeps
 *  working without touching a single task. Internal ids never change
 *  and are never shown; renames only touch the display name. "both"
 *  stays the stored value for a shared task: it reads "Both" for a
 *  couple and "Everyone" for a bigger household.
 *  Names are cleaned of <, > and & at save AND read, which keeps every
 *  `${WHO[...]}` template injection safe. */
const MEMBER_COLORS = [
  ["#2563eb","#dbeafe"],   // blue — the original first slot
  ["#db2777","#fce7f3"],   // pink — the original second slot
  ["#059669","#d1fae5"],   // green
  ["#d97706","#fef3c7"],   // amber
  ["#7c3aed","#ede9fe"],   // violet
  ["#0891b2","#cffafe"],   // teal
];
const MAX_MEMBERS = 6;
const WHO_DEFAULT = { ben:"Ben", lindsay:"Lindsay" };
function cleanName(s){ return String(s||"").replace(/[<>&]/g,"").trim().slice(0,20); }
function namesDoc(){ return items["meta:names"]; }
function membersDoc(){ return items["meta:members"]; }
/* stable id for the person typed into welcome slot i — the first two
   map onto the original slots so nothing about existing data migrates */
function memberIdFor(i){ return i===0 ? "ben" : i===1 ? "lindsay" : "p"+(i+1); }
/* the sanitized people list — always at least the two original slots */
function members(){
  const md = membersDoc();
  if(md && Array.isArray(md.list)){
    const seen = {}, out = [];
    md.list.forEach(m=>{
      if(!m) return;
      const id = String(m.id||"").toLowerCase();
      if(!/^[a-z][a-z0-9]*$/.test(id) || id==="both" || seen[id]) return;
      seen[id] = 1;
      out.push({ id, name: cleanName(m.name) || "Person "+(out.length+1),
                 color: (typeof m.color==="number" && MEMBER_COLORS[m.color]) ? m.color : out.length % MEMBER_COLORS.length });
    });
    if(out.length>=2) return out.slice(0, MAX_MEMBERS);
  }
  const n = namesDoc()||{};
  const preSetup = !household && !me;   // welcome backdrop: show no real names
  return [
    { id:"ben",     name: cleanName(n.ben)     || (preSetup ? "Person 1" : WHO_DEFAULT.ben),     color:0 },
    { id:"lindsay", name: cleanName(n.lindsay) || (preSetup ? "Person 2" : WHO_DEFAULT.lindsay), color:1 },
  ];
}
function memberColor(id){ const m=members().find(x=>x.id===id); return MEMBER_COLORS[m ? m.color : 0]; }
/* safe display for any stored who value — a removed person's tasks read as shared */
function normWho(w){ return WHO[w] ? w : "both"; }
function whoLabel(w){ return WHO[normWho(w)]; }
function applyNames(){
  const list = members();
  Object.keys(WHO).forEach(k=>{ delete WHO[k]; });
  WHO_ORDER.length = 0;
  list.forEach(m=>{ WHO[m.id]=m.name; WHO_ORDER.push(m.id); });
  WHO.both = list.length>2 ? "Everyone" : "Both";
  WHO_ORDER.push("both");
  if(HAS_DOM){
    paintMemberStyles(list);
    paintLegend(list);
    paintIdRow(list);
    const nc=document.getElementById("noteText");
    if(nc) nc.placeholder = list.length>2 ? "Leave a note for the others…" : "Leave a note for the other…";
  }
}
/* per-person colors become CSS rules so every tag/checkbox just works */
function paintMemberStyles(list){
  let st=document.getElementById("memberStyles");
  if(!st){ st=document.createElement("style"); st.id="memberStyles"; document.head.appendChild(st); }
  st.textContent = list.map(m=>{
    const c=MEMBER_COLORS[m.color][0], bg=MEMBER_COLORS[m.color][1];
    return ".who."+m.id+"{background:"+bg+";color:"+c+"}"+
           ".item."+m.id+" .box{border-color:"+c+"}"+
           ".cuwho."+m.id+"{background:"+bg+";color:"+c+"}";
  }).join("\n");
}
function paintLegend(list){
  const lg=document.getElementById("legend"); if(!lg) return;
  lg.innerHTML = list.map(m=>'<span class="lg"><span class="sw" style="background:'+MEMBER_COLORS[m.color][0]+'"></span>'+esc(m.name)+'</span>').join("")
    + '<span class="lg"><span class="sw" style="background:var(--both)"></span>'+esc(WHO.both)+' (bold)</span>';
}
function paintIdRow(list){
  const row=document.getElementById("setIdRow"); if(!row) return;
  row.innerHTML = list.map(m=>'<button data-id="'+m.id+'" class="'+(me===m.id?"on":"")+'">'+esc(m.name)+'</button>').join("");
}
/* the partner card's free note row: "Furniture" for the original
   household, "Notes" for households created via the new welcome setup */
function noteRowLabel(){ const n=namesDoc(); return (n && n.noteLabel) || "Furniture"; }
/* ---------------- per-person day rules (behind the scenes) --------- *
 *  rules:<mid> doc = { rowLabel, freeHours, night, recovery, day, free }.
 *  rowLabel renames that person's optional-task row ("Furniture",
 *  "Study", …). The row fills itself from their shifts: freeHours on a
 *  free day, about half round a short shift, an hour after a long one,
 *  rest before night shifts and on recovery days — so it changes day to
 *  day with the real calendar. The four texts are optional wording
 *  overrides per situation; a note typed on the day itself always wins.
 *  No doc = nothing auto-fills. */
function rulesDoc(mid){ const d=items["rules:"+mid]; return (d && !d._gone) ? d : null; }
function noteRowLabelFor(mid){
  const r=rulesDoc(mid);
  return (r && cleanName(r.rowLabel)) || noteRowLabel();
}
function escRe(s){ return String(s).replace(/[.*+?^${}()|[\]\\]/g,"\\$&"); }
/* an explicit name in the text beats keyword guessing — keywords are
   a household's habits, a name is a direct instruction */
function whoFromName(s){
  for(const m of members()){
    const nm=m.name.trim().toLowerCase();
    if(nm && new RegExp("\\b"+escRe(nm)+"\\b").test(s)) return m.id;
  }
  return null;
}

/* ================= master List: areas + auto-sorting =============== *
 *  Tasks dumped in (typed, Siri inbox, or imported) sort themselves
 *  by who and area — same shape as the paper "Household To-Do List".
 *  Guesses are always fixable with a tap; nothing is ever mis-lost.
 * ------------------------------------------------------------------ */
const AREAS = {
  shop:"Shop & Furniture", house:"Around the House", cleaning:"Cleaning & Tidying",
  kitchen:"Kitchen", laundry:"Laundry & Clothes", yard:"Yard & Outdoor",
  garage:"Garage & Organizing", paint:"Painting & Home", selling:"Selling & Listing",
  organizing:"Organizing", plants:"Plants", pets:"Pets",
  errands:"Errands & Admin", personal:"Personal", other:"Other",
};
const AREA_ORDER = Object.keys(AREAS);
/* first matching rule wins — specific areas before broad ones */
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
const WHO_RULES = [
  ["both",    /\b(to the shop|shel(f|ves)|both|together|family)\b|\bwe\b/],
  ["lindsay", /\b(laundry|fold(ing)?|sell|listing|price|plants?|nails?|cuticles?|rosary|bio.?oil|ulike|pantry|meal.?plan\w*|temu|walls|rugs?|stroller|wagon|swing|toy room|bookshel(f|ves)|maiya|lindsay)\b/],
  ["ben",     /\b(weed\w*|lawn|rake|garden|prun\w+|patio|bbq|barbecue|hose|garage|ladder|chargers?|cords?|paint\w*|prime|frame|grocer\w*|depot|dollarama|recycl\w*|tires?|truck|ipad|dishwasher|bed.?sheets|under the bed|ottoman|tv|ledges|ben)\b/],
];
/* fallback when no who-keyword hits: the usual split per area */
const AREA_WHO_DEFAULT = { shop:"both", house:"both", cleaning:"lindsay", kitchen:"lindsay",
  laundry:"lindsay", yard:"ben", garage:"ben", paint:"ben", selling:"lindsay", organizing:"lindsay",
  plants:"lindsay", pets:"ben", errands:"ben", personal:"lindsay", other:"both" };

/* The who-keywords above are the ORIGINAL household's real-life split —
   personal habits, not truths. Households created through the welcome
   card (marked by noteLabel:"Notes" on their names doc) skip them: a
   typed name still wins, "together" words still mean everyone, and
   anything else lands on Everyone to be tapped into place. */
function tunedHousehold(){ const n=namesDoc(); return !(n && n.noteLabel==="Notes"); }

function classify(text){
  const s=String(text).toLowerCase();
  let area="other";
  for(const r of AREA_RULES){ if(r[1].test(s)){ area=r[0]; break; } }
  let who = WHO_RULES[0][1].test(s) ? "both" : whoFromName(s);
  if(!who && tunedHousehold()) for(const r of WHO_RULES){ if(r[1].test(s)){ who=r[0]; break; } }
  return { area, who: who || (tunedHousehold() ? (AREA_WHO_DEFAULT[area]||"both") : "both") };
}
// who for a project step: only override the project's person when the step
// wording strongly points at someone, else inherit the project.
function classifyWho(text, fallback){
  const s=String(text).toLowerCase();
  if(WHO_RULES[0][1].test(s)) return "both";
  const byName=whoFromName(s);
  if(byName) return byName;
  if(tunedHousehold()) for(const r of WHO_RULES){ if(r[1].test(s)) return r[0]; }
  return fallback || "both";
}

/* "…on thursday" / "…tomorrow" schedules straight onto that day */
const DAY_WORDS = { monday:0, tuesday:1, wednesday:2, thursday:3, friday:4, saturday:5, sunday:6 };
function extractDay(text){
  const re=/\s*\b(?:on|for)\s+(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\s*\b(today|tomorrow)\b\s*$/i;
  const m=String(text).match(re);
  if(!m) return { text:String(text), iso:null };
  const word=(m[1]||m[2]).toLowerCase();
  const d=new Date();
  if(word==="tomorrow") d.setDate(d.getDate()+1);
  else if(word!=="today") d.setDate(d.getDate() + ((DAY_WORDS[word]-((d.getDay()+6)%7)+7)%7));
  return { text:String(text).replace(m[0]," ").replace(/\s{2,}/g," ").trim(), iso:isoOf(d) };
}

/* =================== seed source (defaults only) ================== */
const DAYPLAN = {
  0:{ headline:"Lindsay works tonight → solo evening, Ben walks Lou Lou.",
      energy:"Works tonight — light", furniture:"~2 hrs (afternoon)",
      cleanWho:"both", clean:"Bins out (Ben). Bathrooms deep-clean (Lindsay): shower head, fan, windows, drawers.",
      care:[["i-child","Sam — morning play"],["i-paw","Lou Lou — Ben walks"]] },
  1:{ headline:"Off a shift + works tonight → solo evening, Ben walks Lou Lou.",
      energy:"Off a shift + works tonight — lightest", furniture:"Rest / optional 1 hr",
      cleanWho:"both", clean:"Laundry deep-clean (Lindsay): wipe washer/dryer, fresh linens. Ben starts the load, she folds.",
      care:[["i-child","Sam — cuddles + play"],["i-paw","Lou Lou — Ben walks"]] },
  2:{ headline:"Sleeps off the night shift → gymnastics + chairs together, then Ben's got Sam + the mornings.",
      energy:"Recovery — light", furniture:"~2 hrs once rested",
      cleanWho:"lindsay", clean:"Kitchen / Dining deep-clean (Lindsay): pantry, fridge, freezer, appliances.",
      care:[["i-child","Sam — play + stroller loop"],["i-paw","Lou Lou — Ben walks"],
            ["i-list","Admin — bills, appointments, calls, emails; returns/orders; plan the week (once rested)"]] },
  3:{ headline:"Furniture day (~4 hrs) → Ben takes Sam + the family walk.",
      energy:"Full day — rested", furniture:"~4 hrs (the big one)",
      cleanWho:"lindsay", clean:"Living Room deep-clean (Lindsay) — kept light, it's her big furniture day.",
      care:[["i-child","Sam — park outing"],["i-paw","Lou Lou — family walk"]] },
  4:{ headline:"Works tonight → solo evening, Ben walks Lou Lou.",
      energy:"Works tonight — light", furniture:"~2 hrs (afternoon)",
      cleanWho:"lindsay", clean:"Bedrooms deep-clean (Lindsay): under beds, closets, baseboards. Ben's got the sheets + under-bed.",
      care:[["i-child","Sam — morning play"],["i-paw","Lou Lou — Ben walks"]] },
  5:{ headline:"Recovers from the night shift → Ben covers, walks Lou Lou.",
      energy:"Recovery — light", furniture:"Rest / optional 1 hr",
      cleanWho:"both", clean:"Outside / Yard / Garden — Ben + family: prune plants & hedges, weed the fence line, sweep, de-pest.",
      care:[["i-child","Sam — easy play"],["i-paw","Lou Lou — Ben walks"]] },
  6:{ headline:"Church AM → family day with Lindsay + Sam.",
      energy:"Church AM — home ~1 pm", furniture:"~3 hrs (afternoon)",
      cleanWho:"both", clean:"Rest day — relax with Lindsay & Sam.",
      care:[["i-child","Sam — church + family"],["i-paw","Lou Lou — family walk"]] },
};
const ROUTINE = {
  morning:[
    {id:"m0", text:"Sam wake-up — 7–8 am", who:"both"},
    {id:"m1", text:"Change Sam out of PJs", who:"both"},
    {id:"m2", text:"Brush Sam's teeth", who:"both"},
    {id:"m3", text:"Feed Sam breakfast", who:"both"},
    {id:"m4", text:"Walk Lou Lou", who:"ben"},
    {id:"m5", text:"Make the bed", who:"ben"},
  ],
  night:[
    {id:"n0", text:"Vacuum", who:"ben"},
    {id:"n1", text:"Tidy the kitchen", who:"ben"},
    {id:"n2", text:"Wipe counters + bathroom counter", who:"ben"},
    {id:"n3", text:"Run the dishwasher", who:"ben"},
    {id:"n4", text:"Read Sam a bedtime story", who:"both"},
  ],
  each:[
    {id:"e0", text:"Study — ~2 hrs (naptime + after bedtime)", who:"ben"},
    {id:"e1", text:"Water the plants", who:"lindsay"},
    {id:"e2", text:"Pick up after the dogs (yard)", who:"both"},
  ],
};
/* =================== Sam — routine + toy rotation ================= *
 *  Seed content for the child's side of the week. Toy sets are drawn
 *  from Sam's real toys; the weekly grid is the family's own plan; the
 *  rhythm + ideas menu are fixed reference. All text is rendered
 *  through esc(), so "&" and the like are safe to store raw. */
const SAM_NAME = "Sam";
const SAM_SEED_VERSION = "v1";
const SAM_CORE = "Always out: books, teddy, drum kit, climbing set, monster trucks.";
const SAM_CRAFT = "Craft supplies — also always out, for the creative & quiet afternoons: Play-Doh, colouring, paint, sensory bins, puzzles.";
const SAM_SETS = [
  { name:"Build It",         items:["Mega Bloks","Wooden blocks","Wooden alphabet blocks","Shape sorter"] },
  { name:"Things That Go",   items:["Tonka fire truck","Small cars & trucks","Animal & dinosaur figures","Ride-on train"] },
  { name:"Music & Movement", items:["Xylophone","Tambourine, recorder & shaker","Bowling pins","Hula hoop"] },
  { name:"Kitchen",          items:["Play kitchen","Pots & pans","Play food","Utensils"] },
];
const SAM_GRID = [
  { am:"Playground + nature walk",    pm:"Play-Doh, puzzles, read books" },
  { am:"Beach — sand, rocks, sticks", pm:"Fort + obstacle course, then this week's toys" },
  { am:"Gymnastics (10:30)",          pm:"Quiet: colouring, sensory bin, books" },
  { am:"Water park / splash pad",     pm:"Sports (ball games) + bubbles" },
  { am:"Energyplex",                  pm:"This week's toys + pretend play" },
  { am:"Family hike or playground",   pm:"Baking, painting, dance party" },
  { am:"Picnic at the beach or park", pm:"Fort movie afternoon, puzzles, early bedtime" },
];
const SAM_RHYTHM = [
  ["8–9 am","Breakfast & get ready"], ["9–11:30","Morning outing"], ["11:30","Lunch"],
  ["12:30–2","Rest / quiet time"], ["2–4 pm","Creative or sensory play"],
  ["4–5 pm","Outdoor play or sports"], ["Evening","Dinner, books, bath, bed"],
];
const SAM_MENU = [
  ["Outdoor","Playground · beach · splash pad · nature scavenger hunt · balance bike or scooter · soccer · tee-ball · low basketball hoop · kite · sidewalk chalk · bubbles · water table · gardening · collecting leaves & rocks · short hikes"],
  ["Gross motor","Fort building · obstacle course · dance party · Simon Says · animal hops · kids' yoga · bean-bag toss · balloon volleyball"],
  ["Creative","Play-Doh · finger painting · colouring · sticker books · dot markers · water painting · toddler scissors · pipe-cleaner crafts · stamps"],
  ["Sensory","Kinetic sand · rice bin · water beads (close supervision) · shaving-cream play · mud kitchen · ice-cube rescue"],
  ["Learning","Read 20–30 min daily · alphabet puzzle · counting games · shape hunt · matching cards · memory game · nursery rhymes · library story time"],
  ["Pretend play","Grocery store · restaurant · doctor kit · construction site · dinosaur adventure · blanket-fort camping · toy car wash"],
  ["Practical life","Help make breakfast · wash veg · fold towels · water plants · sweep · feed the dog (supervised) · wash toy cars · sort laundry"],
];

const SEED_VERSION = "planv1";
const TPL_VERSION  = "tpl2";
const SEED = [
  {d:"2026-06-16", who:"ben",  text:"Pick up wood fill from the shop"},
  {d:"2026-06-16", who:"ben",  text:"Stairs — part 1: wood-fill + sand"},
  {d:"2026-06-16", who:"ben",  text:"Start a laundry load"},
  {d:"2026-06-17", who:"both", text:"Sam gymnastics — 10:30 am"},
  {d:"2026-06-17", who:"both", text:"Pick up chairs (right after gymnastics)"},
  {d:"2026-06-17", who:"ben",  text:"Wash marker off the lampshade"},
  {d:"2026-06-17", who:"ben",  text:"Take all supplies back where they belong"},
  {d:"2026-06-18", who:"ben",  text:"Clean under the bed"},
  {d:"2026-06-18", who:"ben",  text:"Tidy round the main rooms"},
  {d:"2026-06-18", who:"both", text:"Family walk with Lou Lou"},
  {d:"2026-06-19", who:"ben",  text:"Change the bedsheets"},
  {d:"2026-06-19", who:"ben",  text:"Put away the heated blanket"},
  {d:"2026-06-20", who:"ben",  text:"Stairs — part 2: prime + paint (after it cures)"},
  {d:"2026-06-21", who:"both", text:"Family time — park, slow walk, or rest"},
  {d:"2026-06-22", who:"ben",  text:"Catch up on anything that slipped"},
];

/* =============================== state ============================ */
let items = {};
let household = localStorage.getItem("ow-household") || "";
let me = localStorage.getItem("ow-me") || "";
let view = "week";
let projSort = localStorage.getItem("ow-projsort") || "smart";
let currentMonday = mondayOf(new Date());
let selDay = todayMonIndex();
let welcomeId = "";                    // welcome card: index of the tapped "this phone is" name
let rolodexMid = null;                 // which person's day-card is in view (sticks across re-renders)
let db = null, colRef = null, unsub = null, inboxUnsub = null, fbStarted = false;
/* Our Kitchen's whole state lives in the households/<code> doc we sit under.
   We read it (never seed it) so the shopping list can surface here as errands. */
let kitchen = null, kitchenUnsub = null;
let undoTimer = null, lastDeleted = null;
let editingId = null, edWho = "both", edWhoStart = "both", edIcon = "i-paw", splitMode = false, editingFresh = false;

/* ============================= date utils ========================= */
function mondayOf(d){
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - dow);
  return x;
}
function weekKeyOf(d){
  const m = mondayOf(d);
  return m.getFullYear()+"-"+String(m.getMonth()+1).padStart(2,"0")+"-"+String(m.getDate()).padStart(2,"0");
}
function isoOf(d){ return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); }
function curWeekKey(){ return weekKeyOf(currentMonday); }
function realWeekKey(){ return weekKeyOf(new Date()); }
function dateForDay(i){ const d=new Date(currentMonday); d.setDate(d.getDate()+i); return d; }
function todayMonIndex(){ return (new Date().getDay()+6)%7; }
function isThisWeek(){ return curWeekKey() === realWeekKey(); }
function todayISO(){ return isoOf(new Date()); }
function selDayISO(){ return isoOf(dateForDay(selDay)); }
function fmtRange(){
  const a=new Date(currentMonday), b=new Date(currentMonday); b.setDate(b.getDate()+6);
  const mo=d=>d.toLocaleDateString("en-US",{month:"short"});
  const end = a.getMonth()===b.getMonth() ? b.getDate() : mo(b)+" "+b.getDate();
  return mo(a)+" "+a.getDate()+" – "+end+", "+b.getFullYear();
}
function fmtDateShort(iso){ const d=new Date(iso+"T00:00:00"); return d.toLocaleDateString("en-US",{weekday:"short", month:"short", day:"numeric"}); }
function relTime(ts){
  const s=Math.floor((Date.now()-ts)/1000);
  if(s<60) return "just now";
  if(s<3600) return Math.floor(s/60)+"m ago";
  if(s<86400) return Math.floor(s/3600)+"h ago";
  const d=Math.floor(s/86400);
  if(d===1) return "yesterday";
  if(d<7) return d+"d ago";
  return new Date(ts).toLocaleDateString("en-US",{month:"short", day:"numeric"});
}
const byOrder = (a,b)=>(a.order||0)-(b.order||0);
function isoOfWeekDay(weekKey, day){ const d=new Date(weekKey+"T00:00:00"); d.setDate(d.getDate()+Number(day||0)); return isoOf(d); }

/* ============================== storage =========================== */
function localKey(){ return "ow-items-"+(household||"default"); }
function saveLocal(){ try{ localStorage.setItem(localKey(), JSON.stringify(items)); }catch(e){} }
function loadLocal(){ try{ items = JSON.parse(localStorage.getItem(localKey())||"{}"); }catch(e){ items={}; } }
function setStatus(synced){
  if(!HAS_DOM) return;
  const p=document.getElementById("status");
  p.textContent = synced ? "Synced" : "This device only";
  p.classList.toggle("synced", !!synced);
}
function put(doc){
  items[doc.id]=doc; saveLocal();
  if(colRef){ colRef.doc(doc.id).set(doc).catch(()=>{}); }
}
function drop(id){
  const d=items[id]; delete items[id]; saveLocal();
  if(colRef){ colRef.doc(id).delete().catch(()=>{}); }
  return d;
}

function connect(){
  if(unsub){ try{ unsub(); }catch(e){} unsub=null; }
  if(inboxUnsub){ try{ inboxUnsub(); }catch(e){} inboxUnsub=null; }
  if(kitchenUnsub){ try{ kitchenUnsub(); }catch(e){} kitchenUnsub=null; }
  kitchen=null;
  colRef=null;
  loadLocal(); runSeeders(); render();
  if(CONFIGURED && household && typeof firebase!=="undefined"){
    try{
      if(!fbStarted){ firebase.initializeApp(firebaseConfig); db=firebase.firestore();
        db.enablePersistence({synchronizeTabs:true}).catch(()=>{}); fbStarted=true; }
      colRef = db.collection("households").doc(household).collection("items");
      unsub = colRef.onSnapshot(snap=>{
        const next={}; snap.forEach(doc=> next[doc.id]=doc.data());
        items=next; runSeeders(); saveLocal(); render(); setStatus(true);
      }, ()=> setStatus(false));
      /* the Kitchen doc is one document, not a collection — a single
         listener, and a missing doc just means no shopping list yet */
      kitchenUnsub = db.collection("households").doc(household).onSnapshot(snap=>{
        kitchen = snap.exists ? (snap.data()||null) : null;
        if(view==="list") render();
      }, ()=>{});
      drainInbox();
    }catch(e){ setStatus(false); }
  } else { setStatus(false); }
}

/* Siri (and remote dumps) drop raw docs into households/<code>/inbox —
   pull them in, auto-sort them, then clear the inbox. See SIRI-SETUP.md. */
// One dictated line may hold several tasks — "buy milk, call the dentist".
// Split on commas only: task wording often needs its "and"s intact.
function splitDictation(s){
  return String(s||"").split(",").map(x=>x.trim()).filter(Boolean);
}
function drainInbox(){
  inboxUnsub = db.collection("households").doc(household).collection("inbox")
    .onSnapshot(snap=>{
      let n=0;
      snap.forEach(doc=>{
        const f=doc.data()||{};
        splitDictation(f.text||f.name).forEach(t=>{
          if(importOne({text:t, who:f.who, area:f.area, date:f.date})) n++;
        });
        doc.ref.delete().catch(()=>{});
      });
      if(n){ showToast("Added "+n+" to the List"); render(); }
    }, ()=>{});
}

/* ============================ push reminders ====================== */
function pushSupported(){ return HAS_DOM && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window; }
function urlB64ToUint8(b64){
  const pad="=".repeat((4-b64.length%4)%4);
  const s=(b64+pad).replace(/-/g,"+").replace(/_/g,"/");
  const raw=atob(s); const out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) out[i]=raw.charCodeAt(i);
  return out;
}
// off | on | denied | needs-sync | needs-keys | unsupported
// "on" means this phone actually HOLDS a push subscription. Permission
// alone isn't enough: code can never un-grant it, so after Turn off the
// permission stays "granted" while the subscription is gone — judging by
// permission made the status stick at ON and the button look broken.
async function reminderState(){
  if(!pushSupported()) return "unsupported";
  if(!CONFIGURED) return "needs-sync";     // no Firebase = nowhere to store the sub / no sender
  if(!PUSH_KEYED) return "needs-keys";     // VAPID key not pasted yet
  if(Notification.permission==="denied") return "denied";
  if(Notification.permission!=="granted") return "off";
  try{
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    return sub ? "on" : "off";
  }catch(e){ return "off"; }
}
async function enableReminders(){
  try{
    const perm = await Notification.requestPermission();
    if(perm!=="granted") return perm==="denied" ? "denied" : "off";
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if(!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey: urlB64ToUint8(VAPID_PUBLIC_KEY) });
    const j = sub.toJSON();
    if(db && household){
      const id = "sub_"+Math.abs(hashStr(j.endpoint)).toString(36);
      db.collection("households").doc(household).collection("push").doc(id)
        .set({ endpoint:j.endpoint, p256dh:j.keys.p256dh, auth:j.keys.auth, who:me||null, ua:navigator.userAgent, ts:Date.now() }).catch(()=>{});
    }
    return "on";
  }catch(e){ console.error("reminders:", e); return "error"; }
}
async function disableReminders(){
  try{
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if(sub){
      const id = "sub_"+Math.abs(hashStr(sub.endpoint)).toString(36);
      if(db && household) db.collection("households").doc(household).collection("push").doc(id).delete().catch(()=>{});
      await sub.unsubscribe();
    }
  }catch(e){ console.error("reminders off:", e); }
}
function hashStr(s){ let h=0; for(let i=0;i<String(s).length;i++){ h=(h*31+s.charCodeAt(i))|0; } return h; }

/* ============================== seeding =========================== */
function setMeta(id){ items[id]={id,kind:"meta",done:true}; if(colRef) colRef.doc(id).set(items[id]).catch(()=>{}); }
function seedDoc(id, fields, force){
  const ex = items[id];
  if(!force && ex) return;
  items[id] = Object.assign({id}, fields);
  if(colRef) colRef.doc(id).set(items[id]).catch(()=>{});
}
function seedTodosIfNeeded(force){
  if(!force && items["meta:seed:"+SEED_VERSION]) return;
  SEED.forEach((s,i)=>{
    const id = "s:"+SEED_VERSION+":"+i;
    if(!force && items[id] && items[id]._gone) return;
    const d = new Date(s.d+"T00:00:00");
    seedDoc(id, { kind:"todo", text:s.text, who:s.who, weekKey:weekKeyOf(d),
      day:(d.getDay()+6)%7, done:false, seed:true, order:1000+i }, force);
  });
  setMeta("meta:seed:"+SEED_VERSION); saveLocal();
}
function seedTemplateIfNeeded(force){
  const sentinel = "meta:tpl:"+TPL_VERSION;
  if(!force && items[sentinel]) return;
  // Bumping TPL_VERSION refreshes the wording (e.g. "you" → "Ben") on existing
  // devices: force the version-controlled text fields, but keep care/routine edits.
  const migrating = !items[sentinel] && Object.keys(items).some(k=>k.indexOf("meta:tpl:")===0);
  const ftext = force || migrating;
  for(let w=0; w<7; w++){
    const p = DAYPLAN[w];
    seedDoc("info:"+w+":headline",  {kind:"info", weekday:w, field:"headline",  text:p.headline}, ftext);
    seedDoc("info:"+w+":energy",    {kind:"info", weekday:w, field:"energy",     text:p.energy}, ftext);
    seedDoc("info:"+w+":furniture", {kind:"info", weekday:w, field:"furniture",  text:p.furniture}, ftext);
    p.care.forEach((c,i)=> seedDoc("care:"+w+":"+i,
      {kind:"tpl", sec:"care", scope:w, check:false, icon:c[0], text:c[1], order:i}, force));
    seedDoc("clean:"+w, {kind:"tpl", sec:"clean", scope:w, check:true, who:p.cleanWho, text:p.clean, order:0}, ftext);
  }
  ["morning","night","each"].forEach(sec=>{
    ROUTINE[sec].forEach((r,i)=> seedDoc("tpl:"+sec+":"+r.id,
      {kind:"tpl", sec, scope:"daily", check:true, who:r.who, text:r.text, order:i}, force));
  });
  setMeta(sentinel); saveLocal();
}
// Lindsay's regular weekly nights, seeded once as repeating shifts so a normal
// week fills itself in (and drives the energy line). Ref dates just fix the
// weekday: 2026-07-06 Mon, -07 Tue, -10 Fri. Summer changes = edit / skip / add.
const SHIFT_SEED_VERSION = "v1";
const REGULAR_SHIFTS = [
  { id:"shift:reg:mon", date:"2026-07-06", start:"17:30" },
  { id:"shift:reg:tue", date:"2026-07-07", start:"17:30" },
  { id:"shift:reg:fri", date:"2026-07-10", start:"16:00" },
];
function seedShiftsIfNeeded(force){
  const sentinel="meta:shiftseed:"+SHIFT_SEED_VERSION;
  if(!force && items[sentinel]) return;
  REGULAR_SHIFTS.forEach(s=> seedDoc(s.id,
    { kind:"shift", label:"", date:s.date, start:s.start, end:"", repeat:true }, force));
  setMeta(sentinel); saveLocal();
}

/* -------- neutral starter for brand-new households (friend-ready) -- *
 *  The welcome card saves a pending setup (the two names + which one
 *  this phone is) locally. On the first look at a household that turns
 *  out to be EMPTY, we write the names and a small generic starter
 *  instead of the original family's plan, and set the legacy sentinels
 *  so the old seeders never fire for it. A household that already has
 *  data is never touched — joining phones just adopt its names. */
const NEUTRAL_CLEAN = ["Kitchen — counters + floor","Bathrooms","Floors — vacuum or mop",
  "Bedrooms — tidy + fresh sheets","Living room","Catch-up + outside jobs","Rest day — nothing scheduled"];
const NEUTRAL_ROUTINE = {
  morning:[ {id:"m0", text:"Make the beds", who:"both"} ],
  night:[ {id:"n0", text:"Tidy the kitchen", who:"both"} ],
  each:[],
};
function pendingSetup(){ try{ return JSON.parse(localStorage.getItem("ow-pending-setup")||"null"); }catch(e){ return null; } }
function clearPendingSetup(){ localStorage.removeItem("ow-pending-setup"); }
/* the names typed on the welcome card, oldest-format-first so a phone
   that saved a pre-members setup still gets through */
function pendingPeople(p){
  if(Array.isArray(p.people)) return p.people.map(cleanName).filter(Boolean).slice(0, MAX_MEMBERS);
  return [cleanName(p.ben), cleanName(p.lindsay)].filter(Boolean);
}
/* phones can type the names in any order — identity follows the NAME
   the person tapped, not the slot it was typed into */
function adoptIdentity(p){
  if(!p || !p.picked || (!namesDoc() && !membersDoc())) return;
  const pick=String(p.picked).trim().toLowerCase();
  const m=members().find(x=>x.name.trim().toLowerCase()===pick);
  if(m && me!==m.id){ me=m.id; localStorage.setItem("ow-me", me); }
}
function seedNeutralIfNeeded(){
  const p=pendingSetup(); if(!p) return;
  const settled = colRef || !CONFIGURED;   // writes reach the cloud (or there is no cloud)
  if(namesDoc() || membersDoc()){ adoptIdentity(p); if(settled) clearPendingSetup(); return; }
  if(Object.values(items).some(t=>t && t.kind && t.kind!=="meta")){
    if(settled) clearPendingSetup();       // existing household — never write over it
    return;
  }
  const names=pendingPeople(p);
  while(names.length<2) names.push("Person "+(names.length+1));
  put({ id:"meta:names", kind:"names", ben:names[0], lindsay:names[1], noteLabel:"Notes" });
  put({ id:"meta:members", kind:"members",
        list: names.map((nm,i)=>({ id:memberIdFor(i), name:nm, color:i%MEMBER_COLORS.length })) });
  NEUTRAL_CLEAN.forEach((text,w)=> seedDoc("clean:"+w,
    {kind:"tpl", sec:"clean", scope:w, check:true, who:"both", text, order:0}));
  ["morning","night","each"].forEach(sec=> NEUTRAL_ROUTINE[sec].forEach((r,i)=> seedDoc("tpl:"+sec+":"+r.id,
    {kind:"tpl", sec, scope:"daily", check:true, who:r.who, text:r.text, order:i})));
  setMeta("meta:seed:"+SEED_VERSION); setMeta("meta:tpl:"+TPL_VERSION); setMeta("meta:shiftseed:"+SHIFT_SEED_VERSION);
  applyNames(); adoptIdentity(p);
  if(settled) clearPendingSetup();
  saveLocal();
}
/* one gate for every (re)connect + snapshot: new-style households seed
   neutral, everything else keeps the original behaviour (sentinels make
   re-runs no-ops either way) */
function pendingJoin(){ return localStorage.getItem("ow-pending-join")==="1"; }
function runSeeders(){
  // joining an existing family: never seed anything until we've seen
  // what actually lives under the code (a typo must not create a plan)
  if(pendingJoin()){ handleJoinPending(); autoRoll(); return; }
  if(pendingSetup() || namesDoc() || membersDoc()) seedNeutralIfNeeded();
  else { seedTodosIfNeeded(); seedTemplateIfNeeded(); seedShiftsIfNeeded(); }
  seedSamIfNeeded();
  autoRoll(); migrateRemoveJohny(); migrateSamV2(); migrateSamV3(); migrateSamV4(); syncTimezone();
}
/* once the cloud has answered: real family → pick who you are;
   nothing there → the code is wrong, back to the welcome card */
function handleJoinPending(){
  if(!HAS_DOM) return;
  const settled = colRef || !CONFIGURED;
  if(!settled) return;
  const hasData = namesDoc() || membersDoc() || Object.values(items).some(t=>t && t.kind && t.kind!=="meta");
  if(hasData){ openJoinPick(); return; }
  localStorage.removeItem("ow-pending-join");
  household=""; localStorage.removeItem("ow-household");
  alert(CONFIGURED
    ? "Nothing found under that code — double-check it with your family (spelling and dashes matter)."
    : "Joining needs live sync, and this copy of the app runs on this device only.");
  location.reload();
}
function openJoinPick(){
  if(!HAS_DOM) return;
  const row=document.getElementById("joinPickRow"); if(!row) return;
  row.innerHTML = members().map(m=>'<button data-id="'+m.id+'">'+esc(m.name)+'</button>').join("");
  document.getElementById("joinPick").classList.add("show");
}
/* the reminder sender fires on each household's own clock — keep a
   meta:tz doc saying which timezone this family's phones live in */
function syncTimezone(){
  if(!HAS_DOM) return;
  try{
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
    if(!tz) return;
    const d=items["meta:tz"];
    if(!d || d.tz!==tz) put({ id:"meta:tz", kind:"tz", tz, ts:Date.now() });
  }catch(e){}
}
function autoRoll(){
  const rk = realWeekKey(); let n=0;
  Object.values(items).forEach(t=>{
    if(t.kind==="todo" && !t._gone && !t.done && !t.repeat && t.weekKey && t.weekKey < rk){
      t.weekKey = rk; items[t.id]=t; n++;
      if(colRef) colRef.doc(t.id).set(t).catch(()=>{});
    }
  });
  if(n) saveLocal();
}
// One-time cleanup: strip any care chip mentioning Johny from existing
// devices/cloud (the source no longer seeds them). Runs once per household.
function migrateRemoveJohny(){
  if(items["meta:mig:nojohny"]) return;
  Object.values(items).forEach(t=>{
    if(t.kind==="tpl" && t.sec==="care" && /johny/i.test(t.text||"")){
      if(isSeeded(t)){ t._gone=true; t.done=true; put(t); } else drop(t.id);
    }
  });
  setMeta("meta:mig:nojohny"); saveLocal();
}

/* ============================= selectors ========================== */
function infoText(w, field){ const d=items["info:"+w+":"+field]; return d ? d.text : ""; }
function careItems(w){ return Object.values(items).filter(t=>t.kind==="tpl"&&t.sec==="care"&&t.scope===w&&!t._gone).sort(byOrder); }
/* care chips live on one person's day-card; chips from before people-lists
   (no mid) were always shown on the original second slot's card, so that's
   where they stay */
function careItemsFor(w, mid){ return careItems(w).filter(c=>(c.mid||"lindsay")===mid); }
function tplList(sec, scope){ return Object.values(items).filter(t=>t.kind==="tpl"&&t.sec===sec&&t.scope===scope&&!t._gone).sort(byOrder); }
// per-week done for a recurring to-do; plain done otherwise
function todoDoneKey(t, wk){ return "tdone:"+t.id+":"+(wk||curWeekKey()); }
function todoDone(t){ return t.repeat ? !!items[todoDoneKey(t)] : !!t.done; }
function todosForSel(){
  const wk=curWeekKey();
  return Object.values(items)
    .filter(t=>t.kind==="todo" && !t._gone && (t.repeat ? t.day===selDay : (t.weekKey===wk && t.day===selDay)))
    .sort((a,b)=>(todoDone(a)-todoDone(b))||((a.order||0)-(b.order||0)));
}
function masterTodos(){
  return Object.values(items)
    .filter(t=>t.kind==="todo" && !t._gone && !t.weekKey && !t.repeat)
    .sort((a,b)=>(a.done-b.done)||((a.order||0)-(b.order||0)));
}
function checkId(tid){ return "k:"+curWeekKey()+":"+selDay+":"+tid; }
function isChecked(tid){ return !!items[checkId(tid)]; }
function isSeeded(t){ return !!t && (t.seed || /^(s:|info:|care:|clean:|tpl:)/.test(t.id)); }

/* notes */
function notesAll(){ return Object.values(items).filter(t=>t.kind==="note"&&!t._gone).sort((a,b)=>b.ts-a.ts); }
/* who has seen a note — notes from before people-lists stored a single
   {who,ts}; now it's a map of member id → ts so in a bigger family
   each person Got-its separately */
function noteSeenMap(n){
  if(!n || !n.seenBy) return {};
  if(typeof n.seenBy.who==="string"){ const m={}; m[n.seenBy.who]=n.seenBy.ts||0; return m; }
  return n.seenBy;
}
function unreadCount(){ return notesAll().filter(n=>n.by!==me && !noteSeenMap(n)[me]).length; }

/* projects */
function projectsAll(){ return Object.values(items).filter(t=>t.kind==="project"&&!t._gone&&!t.archived).sort((a,b)=>(a.order||0)-(b.order||0)); }
function stepsFor(pid){ return Object.values(items).filter(t=>t.kind==="pstep"&&t.projectId===pid&&!t._gone).sort(byOrder); }
function projectOf(step){ return items[step.projectId]; }
function stepEffectiveISO(s){
  if(!s.schedISO) return null;
  if(!s.done && s.schedISO < todayISO()) return todayISO();   // gentle drift, never overdue
  return s.schedISO;
}
function scheduledStepsFor(iso){
  return Object.values(items).filter(t=>t.kind==="pstep"&&!t._gone&&t.schedISO&&stepEffectiveISO(t)===iso)
    .sort(byOrder);
}

/* =========================== Sam ================================= *
 *  The child's side of the week. A "toy set of the week" rotates by
 *  itself — the set shown is derived from the week number, so it steps
 *  on every Monday with no timer — and a Swap nudges it early. The
 *  Mon–Sun plan and the toy sets are editable docs that sync; the
 *  daily rhythm and ideas menu are fixed reference. Seeded only for
 *  the original household; a new family gets an empty Sam tab to fill. */
let samEditId=null, samEditFresh=false, samDayIdx=null, samDayBoxSel=null, samDayBoxOpen=null;
function toySets(){ return Object.values(items).filter(t=>t.kind==="toyset"&&!t._gone).sort(byOrder); }
/* Boxes are spread across the week's days by a shuffle seeded on the week
   key (plus a manual offset). So the mix is different every week, isn't
   pinned to any one weekday, and comes out identical on every family device
   without ever syncing the random result. A "Shuffle" nudges the seed; a
   per-day pick overrides just that one day for the current week. */
function samBoxDoc(){ const d=items["meta:samboxes"]; return (d && !d._gone) ? d : null; }
function samHash(s){ let h=2166136261>>>0; s=String(s); for(let i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,16777619); } return h>>>0; }
function samRng(seed){ let a=seed>>>0; return function(){ a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
/* returns 7 toy-set ids, one per day (Mon..Sun), for the given week */
function samBoxAssignment(weekKey){
  const sets=toySets(); if(!sets.length) return [];
  const ids=sets.map(s=>s.id), n=ids.length;
  const doc=samBoxDoc(), offset=(doc&&doc.offset)||0;
  /* fill 7 slots by cycling the boxes (balanced), starting at a week-varying
     point so the box that gets used less isn't always the same one */
  const rotStart=samHash(weekKey)%n, arr=[];
  for(let i=0;i<7;i++) arr.push(ids[(i+rotStart)%n]);
  const rnd=samRng((samHash(weekKey)^Math.imul(offset+1,2654435761))>>>0);
  for(let i=arr.length-1;i>0;i--){ const j=Math.floor(rnd()*(i+1)); const t=arr[i]; arr[i]=arr[j]; arr[j]=t; }
  if(doc && doc.ow===weekKey && doc.ovr) Object.keys(doc.ovr).forEach(k=>{
    const di=Number(k), id=doc.ovr[k];
    if(di>=0 && di<7 && items[id] && items[id].kind==="toyset" && !items[id]._gone) arr[di]=id;
  });
  return arr;
}
function samBoxForDay(weekKey, day){ const a=samBoxAssignment(weekKey); const id=a[Number(day)]; return id?items[id]:null; }
function samPlan(day){ const d=items["samplan:"+day]; return (d && !d._gone) ? d : null; }
function samClean(s, n){ return String(s||"").replace(/[<>]/g,"").trim().slice(0, n||24); }
function isSamSeeded(t){ return !!t && (/^toyset:\d+$/.test(t.id) || /^samplan:/.test(t.id)); }

function shuffleSamBoxes(){
  if(!toySets().length) return;
  const doc=Object.assign({ id:"meta:samboxes", kind:"samboxes", offset:0 }, samBoxDoc()||{});
  doc.offset=(doc.offset||0)+1; doc.ow=curWeekKey(); doc.ovr={};   // reshuffle clears this week's pins
  put(doc);
  render();
  showToast("Shuffled this week's toy boxes");
}
/* pin one box to one day of the current week (clears when the week turns or a
   fresh shuffle happens) */
function setSamBoxForDay(day, toysetId){
  const doc=Object.assign({ id:"meta:samboxes", kind:"samboxes", offset:0, ovr:{} }, samBoxDoc()||{});
  if(doc.ow!==curWeekKey()){ doc.ow=curWeekKey(); doc.ovr={}; }
  doc.ovr=Object.assign({}, doc.ovr); doc.ovr[String(day)]=toysetId;
  put(doc);
}
function addToySet(){
  const sets=toySets();
  const order=sets.length ? Math.max.apply(null, sets.map(x=>x.order||0))+1 : 0;
  const id="toyset:"+Date.now().toString(36)+Math.random().toString(36).slice(2,5);
  put({ id, kind:"toyset", name:"", items:[], order });
  openSamSet(id, true);
}
function saveToySet(id, name, itemsText){
  const t=items[id]; if(!t) return;
  t.name=samClean(name, 28) || "Toy set";
  t.items=String(itemsText||"").split("\n").map(s=>samClean(s, 60)).filter(Boolean).slice(0,40);
  put(t);
}
function delToySet(id){
  const t=items[id]; if(!t) return;
  if(isSamSeeded(t)){ t._gone=true; put(t); } else drop(id);
}
function saveSamDay(day, am, pm){
  put({ id:"samplan:"+day, kind:"samplan", day:Number(day), am:samClean(am,120), pm:samClean(pm,120) });
}
function seedSamIfNeeded(force){
  const sentinel="meta:sam:"+SAM_SEED_VERSION;
  if(!force && items[sentinel]) return;
  if(tunedHousehold()){
    SAM_SETS.forEach((s,i)=> seedDoc("toyset:"+i, { kind:"toyset", name:s.name, items:s.items.slice(), order:i }, force));
    SAM_GRID.forEach((g,i)=> seedDoc("samplan:"+i, { kind:"samplan", day:i, am:g.am, pm:g.pm }, force));
  }
  setMeta(sentinel); saveLocal();
}
/* v2 (2026-07-16): art/craft supplies left the rotation to live in an
   always-out craft cupboard, so the plan's creative afternoons work every
   week. Retire the old "Make & Create" set and reword the two afternoons
   that named a rotating toy — only where a family hasn't already changed them. */
function migrateSamV2(){
  if(items["meta:mig:samv2"]) return;
  if(tunedHousehold() && items["toyset:3"] && !items["toyset:3"]._gone) drop("toyset:3");
  const fixes={ "1":{old:"Fort building, toy animals, obstacle course", pm:"Fort + obstacle course, then this week's toys"},
                "4":{old:"Building blocks, train set, pretend play",     pm:"This week's toys, train + pretend play"} };
  Object.keys(fixes).forEach(d=>{
    const doc=items["samplan:"+d], f=fixes[d];
    if(doc && !doc._gone && doc.pm===f.old){ doc.pm=f.pm; put(doc); }
  });
  setMeta("meta:mig:samv2"); saveLocal();
}
/* v3 (2026-07-16): after seeing the real space, Ben moved the ride-on train
   and the play kitchen INTO the rotation (train folds into the vehicles set;
   the kitchen + its food/pots/utensils becomes its own set) and pulled the
   floor-standing drum kit OUT to stay always-out. Edit-safe + idempotent. */
function migrateSamV3(){
  if(items["meta:mig:samv3"]) return;
  if(tunedHousehold()){
    const tg=items["toyset:1"];
    if(tg && !tg._gone && Array.isArray(tg.items) && tg.items.indexOf("Ride-on train")<0){ tg.items=tg.items.concat(["Ride-on train"]); put(tg); }
    const mus=items["toyset:2"];
    if(mus && !mus._gone && Array.isArray(mus.items) && mus.items.indexOf("Toy drum kit")>=0){ mus.items=mus.items.filter(x=>x!=="Toy drum kit"); put(mus); }
    if(!items["toyset:3"] || items["toyset:3"]._gone){
      put({ id:"toyset:3", kind:"toyset", name:"Kitchen", items:["Play kitchen","Pots & pans","Play food","Utensils"], order:3 });
    }
    const fri=items["samplan:4"];
    if(fri && !fri._gone && fri.pm==="This week's toys, train + pretend play"){ fri.pm="This week's toys + pretend play"; put(fri); }
  }
  setMeta("meta:mig:samv3"); saveLocal();
}
/* v4 (2026-07-26): the weekly one-box rotation is gone — boxes now shuffle
   across the week's days instead. Retire the old rotation pointer; the boxes
   and the daily plan are left untouched. Idempotent. */
function migrateSamV4(){
  if(items["meta:mig:samv4"]) return;
  if(items["meta:toyrot"] && !items["meta:toyrot"]._gone) drop("meta:toyrot");
  setMeta("meta:mig:samv4"); saveLocal();
}
/* the two Sam sheets live at module scope so addToySet can open one */
function openSamSet(id, fresh){
  if(!HAS_DOM){ samEditId=id; samEditFresh=!!fresh; return; }
  const t=items[id]; if(!t) return;
  samEditId=id; samEditFresh=!!fresh;
  document.getElementById("samSetTitle").textContent = fresh ? "New toy set" : "Edit toy set";
  document.getElementById("samSetName").value=t.name||"";
  document.getElementById("samSetItems").value=(t.items||[]).join("\n");
  document.getElementById("samSetSheet").classList.add("show");
  setTimeout(()=>document.getElementById("samSetName").focus(),60);
}
function openSamDay(day){
  if(!HAS_DOM) return;
  samDayIdx=Number(day);
  const p=samPlan(day)||{};
  const box=samBoxForDay(curWeekKey(), day);
  samDayBoxOpen = samDayBoxSel = box ? box.id : null;
  document.getElementById("samDayTitle").textContent=DAY_FULL[day]+" — "+SAM_NAME;
  document.getElementById("samDayAM").value=p.am||"";
  document.getElementById("samDayPM").value=p.pm||"";
  renderSamDayBoxes();
  document.getElementById("samDaySheet").classList.add("show");
  setTimeout(()=>document.getElementById("samDayAM").focus(),60);
}
/* the box chips inside the day sheet — tap one to pin it to this day */
function renderSamDayBoxes(){
  const wrap=document.getElementById("samDayBoxes");
  if(!wrap) return;
  const sets=toySets();
  if(!sets.length){ wrap.innerHTML=""; return; }
  wrap.innerHTML = sets.map(s=>`<button type="button" class="bxchip ${s.id===samDayBoxSel?'sel':''}" data-box="${s.id}">${esc(s.name||"Untitled box")}</button>`).join("");
  wrap.onclick=e=>{ const b=e.target.closest(".bxchip"); if(!b) return;
    samDayBoxSel=b.dataset.box; renderSamDayBoxes(); };
}

/* ============================== mutators ========================== */
function toggleTpl(id){
  const k=checkId(id);
  if(items[k]) drop(k);
  else { const t=items[id]; put({id:k, kind:"check", done:true, who:t?t.who:null, by:me||null}); }
}
function toggleTodo(id){
  const t=items[id]; if(!t) return;
  if(t.repeat){                                    // recurring: check per-week
    const k=todoDoneKey(t);
    if(items[k]) drop(k); else put({id:k, kind:"tdone", done:true, by:me||null});
  } else { t.done=!t.done; t.doneBy=t.done?(me||null):null; put(t); }
}
function toggleStep(id){ const t=items[id]; if(!t) return; t.done=!t.done; t.doneBy=t.done?(me||null):null; put(t); }
/* hand-reorder a master-list to-do within its own section (same person +
   area). Renumbers that group's order so the move sticks and syncs. */
function moveMasterTodo(id, dir){
  const t=items[id]; if(!t) return;
  const key=normWho(t.who||"both")+"|"+(t.area||"other");
  const sibs=masterTodos().filter(x=>!todoDone(x) && (normWho(x.who||"both")+"|"+(x.area||"other"))===key)
    .sort((a,b)=>(a.order||0)-(b.order||0));
  const i=sibs.findIndex(x=>x.id===id); if(i<0) return;
  const j=i+dir; if(j<0||j>=sibs.length) return;
  sibs.splice(j,0,sibs.splice(i,1)[0]);
  sibs.forEach((x,k)=>{ if(x.order!==k){ x.order=k; put(x); } });
  render();
}
function addTodo(text){
  text=(text||"").trim(); if(!text) return;
  const id="c:"+Date.now()+Math.random().toString(36).slice(2,6);
  // day quick-adds land on Everyone unless a name is typed;
  // who is changed in the edit screen (tap the row)
  put({ id, kind:"todo", text, who: whoFromName(text.toLowerCase()) || "both", area:classify(text).area,
        weekKey:curWeekKey(), day:selDay, done:false, order:Date.now() });
  render();
}

/* one dumped task in (from typing, Siri, or an import) — auto-sorted */
function importOne(o){
  const raw=(o.text||"").trim(); if(!raw) return null;
  const parsed=extractDay(raw);
  const guess=classify(parsed.text);
  const doc={ id:"c:"+Date.now()+Math.random().toString(36).slice(2,6), kind:"todo",
    text:parsed.text, who:WHO[o.who]?o.who:guess.who, area:AREAS[o.area]?o.area:guess.area,
    done:false, weekKey:null, day:null, order:Date.now() };
  const iso=o.date||parsed.iso;
  if(iso && !isNaN(new Date(iso+"T00:00:00").getTime())){
    const d=new Date(iso+"T00:00:00");
    doc.weekKey=weekKeyOf(d); doc.day=(d.getDay()+6)%7;
  }
  put(doc); return doc;
}
function importMany(arr){
  let n=0;
  (Array.isArray(arr)?arr:[]).forEach(o=>{
    if(typeof o==="string") o={text:o};
    if(o && typeof o==="object" && importOne(o)) n++;
  });
  return n;
}
/* a downloaded backup holds the whole household — putting every doc
   back is a full restore (same ids overwrite, everything else stays) */
function restoreBackup(obj){
  if(!obj || typeof obj!=="object" || Array.isArray(obj) || !obj.items || typeof obj.items!=="object") return -1;
  let n=0;
  Object.values(obj.items).forEach(d=>{ if(d && d.id && d.kind){ put(d); n++; } });
  return n;
}
function addTpl(sec, scope, check, mid){
  const id="u:"+Date.now()+Math.random().toString(36).slice(2,5);
  const list = sec==="care" ? careItems(scope) : tplList(sec, scope);
  const order = list.length ? Math.max.apply(null, list.map(x=>x.order||0))+1 : 0;
  const doc={ id, kind:"tpl", sec, scope, check:!!check, text:"", order };
  if(check) doc.who="both";
  if(sec==="care"){ doc.icon="i-paw"; if(mid) doc.mid=mid; }
  put(doc);
  openEditor(id, true);
}
function addCare(w, mid){ addTpl("care", w, false, mid); }

/* notes */
function addNote(text){
  text=(text||"").trim(); if(!text) return;
  const id="note:"+Date.now()+Math.random().toString(36).slice(2,6);
  put({ id, kind:"note", text, by:(me||"both"), ts:Date.now(), seenBy:null });
  render();
}
function ackNote(id){ const n=items[id]; if(!n) return; const m=noteSeenMap(n); m[me||"both"]=Date.now(); n.seenBy=m; put(n); render(); }
function delNote(id){
  const n=items[id]; if(!n) return;
  lastDeleted={ id, seeded:false, doc:JSON.parse(JSON.stringify(n)) };
  drop(id); showToast("Note removed"); render();
}

/* projects */
function addProject(){
  const id="proj:"+Date.now()+Math.random().toString(36).slice(2,5);
  const order = projectsAll().length;
  put({ id, kind:"project", title:"", who:"both", order, ts:Date.now() });
  openEditor(id, true);
}
function addStep(pid){
  const id="pstep:"+Date.now()+Math.random().toString(36).slice(2,5);
  const order = stepsFor(pid).length;
  const p=items[pid]; const who = p ? (p.who||"both") : "both";
  put({ id, kind:"pstep", projectId:pid, text:"", done:false, schedISO:null, who, order });
  openEditor(id, true);
}
/* ---- auto-scheduling: fill each day with as much as is reasonable ---------
   A day holds ~DAY_CAPACITY tasks per person, counting everything already on
   it across all inputs (appointments, that day's cleaning, to-dos, other
   scheduled steps). Anyone's work nights lower THEIR capacity; their recovery
   days (the day AFTER a night shift, when they're wiped) hold nothing. A
   single project also caps at PROJ_PER_DAY steps a day so multi-step jobs
   still breathe. People with no shifts fill any day with room. */
const DAY_CAPACITY = 4;
const PROJ_PER_DAY = 2;
function dayBlockedFor(who, iso){
  if(who==="both") return false;
  return shiftsFor(prevISO(iso), who).some(isNightShift);
}
function whoList(who){ return who==="both" ? members().map(m=>m.id) : [who]; }
function personCapacity(who, iso){
  if(who!=="both"){
    if(dayBlockedFor(who, iso)) return 0;                        // recovery day: nothing
    if(shiftsFor(iso, who).length) return Math.max(1, DAY_CAPACITY-2);  // works that night: lighter
  }
  return DAY_CAPACITY;
}
function personLoad(who, iso){
  const wk=weekKeyOf(new Date(iso+"T00:00:00")), day=weekdayOf(iso);
  const m = w => { const x=w||"both"; return x===who || x==="both"; };
  let n=0;
  Object.values(items).forEach(t=>{
    if(t._gone||t.done) return;
    if(t.kind==="todo"){ if((t.repeat ? t.day===day : (t.weekKey===wk && t.day===day)) && m(t.who)) n++; }
    else if(t.kind==="pstep"){ if(t.schedISO && stepEffectiveISO(t)===iso && m(t.who||(projectOf(t)||{}).who)) n++; }
    else if(t.kind==="appt"){ if(apptOccursOn(t, iso) && m(t.who)) n++; }
  });
  tplList("clean", day).forEach(c=>{ if(m(c.who)) n++; });
  return n;
}
function fitsDay(who, iso){
  return whoList(who).every(p=> personLoad(p, iso) < personCapacity(p, iso));
}
function projectStepsOnDay(pid, iso){
  return Object.values(items).filter(t=>t.kind==="pstep"&&!t._gone&&!t.done&&t.projectId===pid&&t.schedISO&&stepEffectiveISO(t)===iso).length;
}
// place each item onto the earliest upcoming day that still has room
function scheduleItems(list, start){
  let n=0;
  list.forEach(item=>{
    const who=item.who || (item.kind==="pstep" ? ((projectOf(item)||{}).who||"both") : "both");
    const cursor=new Date(start); let guard=0;
    while(guard++<400){
      const iso=isoOf(cursor);
      const projOK = item.kind!=="pstep" || projectStepsOnDay(item.projectId, iso) < PROJ_PER_DAY;
      if(projOK && fitsDay(who, iso)){
        if(item.kind==="pstep") item.schedISO=iso;
        else { item.weekKey=weekKeyOf(new Date(iso+"T00:00:00")); item.day=weekdayOf(iso); }
        item.autoPlanned=true;                 // lets "Un-plan" find it again
        put(item); n++; break;
      }
      cursor.setDate(cursor.getDate()+1);
    }
  });
  return n;
}
function startPlanDate(){ return new Date(); }   // from today; capacity keeps today from overloading
function autoScheduleProject(pid){
  const steps=stepsFor(pid).filter(s=>!s.done && !s.schedISO).sort(byOrder);
  return scheduleItems(steps, startPlanDate());
}
// global "plan my week" — everything unscheduled, across all inputs
function planWeek(){
  const steps = Object.values(items).filter(t=>t.kind==="pstep"&&!t._gone&&!t.done&&!t.schedISO).sort(byOrder);
  const todos = masterTodos().filter(t=>!t.done);   // List to-dos with no day yet
  return scheduleItems(steps, startPlanDate()) + scheduleItems(todos, startPlanDate());
}
// count / undo auto-scheduled items (not ones you dated by hand)
function autoPlannedItems(){
  return Object.values(items).filter(t=>!t._gone && !t.done && t.autoPlanned &&
    ((t.kind==="pstep"&&t.schedISO) || (t.kind==="todo"&&t.weekKey)));
}
function unplanWeek(){
  let n=0;
  autoPlannedItems().forEach(t=>{
    if(t.kind==="pstep") t.schedISO=null; else { t.weekKey=null; t.day=null; }
    delete t.autoPlanned; put(t); n++;
  });
  return n;
}

/* ============================ appointments ======================== */
function weekdayOf(iso){ return (new Date(iso+"T00:00:00").getDay()+6)%7; }
function fmtTime(hhmm){
  if(!hhmm) return "all day";
  let [h,m]=hhmm.split(":").map(Number); const ap=h<12?"AM":"PM"; h=h%12; if(h===0) h=12;
  return h+":"+String(m).padStart(2,"0")+" "+ap;
}
function apptOccursOn(a, iso){ return a.repeat ? weekdayOf(iso)===weekdayOf(a.date) : a.date===iso; }
function apptsForDate(iso){
  return Object.values(items).filter(t=>t.kind==="appt"&&!t._gone&&apptOccursOn(t,iso))
    .sort((x,y)=>(x.time||"99:99").localeCompare(y.time||"99:99"));
}
function apptDone(a, iso){ return a.repeat ? !!items["adone:"+a.id+":"+weekKeyOf(new Date(iso+"T00:00:00"))] : !!a.done; }

/* Work shifts — dated (or weekly-repeating), each with a start time and an
   owner (who). Kept separate from the weekly template so summer changes are
   just adding/removing shifts, never editing the recurring plan. */
// Shifts saved before people-lists carried no owner: they were always the
// original household's second slot. That fallback keeps them hers forever.
function shiftWho(s){ return (s && s.who) || "lindsay"; }
function shiftsFor(iso, who){ return shiftsForDate(iso).filter(s=>shiftWho(s)===who); }
function shiftSkipKey(s, iso){ return "shiftskip:"+s.id+":"+weekKeyOf(new Date(iso+"T00:00:00")); }
function shiftSkipped(s, iso){ return !!s.repeat && !!items[shiftSkipKey(s, iso)]; }
function toggleShiftSkip(id){
  const s=items[id]; if(!s) return;
  const k=shiftSkipKey(s, selDayISO());
  if(items[k]) drop(k); else put({id:k, kind:"shiftskip", done:true});
}
// active shifts (excludes ones skipped this week) — drives energy + print
function shiftsForDate(iso){
  return Object.values(items).filter(t=>t.kind==="shift"&&!t._gone&&apptOccursOn(t,iso)&&!shiftSkipped(t,iso))
    .sort((a,b)=>(a.start||"99:99").localeCompare(b.start||"99:99"));
}
// everything occurring on the day incl. skipped — the card shows skipped ones
// muted so they can be tapped to bring back
function allShiftsOccurring(iso){
  return Object.values(items).filter(t=>t.kind==="shift"&&!t._gone&&apptOccursOn(t,iso))
    .sort((a,b)=>(a.start||"99:99").localeCompare(b.start||"99:99"));
}
// Add-shift default start time: copy the owner's most recent shift on that
// weekday (their usual), else the original household's habits (Mon & Tue
// 5:30 pm, Fri 4 pm), else 5:30 pm. Always editable.
const SHIFT_START_BY_DAY = { 0:"17:30", 1:"17:30", 4:"16:00" };
function defaultShiftStart(dayIdx, who){
  const mine=Object.values(items).filter(t=>t.kind==="shift"&&!t._gone&&t.start&&t.date&&shiftWho(t)===who);
  const sameDay=mine.filter(s=>weekdayOf(s.date)===dayIdx);
  const pick=(sameDay.length?sameDay:mine).sort((a,b)=>String(b.date).localeCompare(String(a.date)))[0];
  if(pick) return pick.start;
  // first-ever shift: the evening habit belongs to the original household;
  // everyone else starts from a plain morning
  return tunedHousehold() ? (SHIFT_START_BY_DAY[dayIdx] || "17:30") : "09:00";
}
function addShift(mid){
  // added from a person's day-card → theirs; otherwise the original
  // household keeps its old habit (second slot), new ones default to you
  const who = mid || (tunedHousehold() ? "lindsay" : (me || members()[0].id));
  const id="shift:"+Date.now()+Math.random().toString(36).slice(2,5);
  put({ id, kind:"shift", who, label:"", date:selDayISO(), start:defaultShiftStart(selDay, who), end:"", repeat:false });
  openEditor(id, true);
}

/* Energy auto-derives from the shifts: an evening/overnight shift means a
   lighter day, working after a night shift is lightest, a plain day shift is
   moderate. Days with no shift fall back to the editable template line. */
function toMin(hhmm){ const p=String(hhmm||"").split(":"); return (+p[0]||0)*60+(+p[1]||0); }
function isNightShift(s){
  if(!s || !s.start) return false;
  const st=toMin(s.start);
  if(s.end){
    // With an end time, only running LATE makes it a night: crossing
    // midnight or ending 11 pm+. An afternoon block (say 2–6 pm) is a
    // day shift — no recovery day after it.
    const en=toMin(s.end);
    return en<=st || en>=23*60;
  }
  return st>=14*60;   // no end given: a 2 pm+ start reads as an evening/night
}
function prevISO(iso){ const d=new Date(iso+"T00:00:00"); d.setDate(d.getDate()-1); return isoOf(d); }
/* one person's energy for the day, from their own shifts: recovering
   from one, working a night or a heavy day (all day shifts added up),
   or preparing for an early start tomorrow */
function deriveEnergyFor(who, iso){
  const today=shiftsFor(iso, who);
  const workedLastNight=shiftsFor(prevISO(iso), who).some(isNightShift);
  const early=earlyStartTomorrow(who, iso);
  if(!today.length && !workedLastNight && !early) return "";
  const T=longDayFor(who);
  const dayH=dayShiftHoursFor(who, iso);
  const bits=[];
  if(workedLastNight) bits.push("Off a night shift");
  today.forEach(s=>{
    const t=s.start ? " ("+fmtTime(s.start)+(s.end?"–"+fmtTime(s.end):"")+")" : "";
    bits.push((isNightShift(s)?"works tonight":shiftHours(s)>=T?"long shift":"day shift")+t);
  });
  if(early) bits.push("early start tomorrow ("+fmtTime(early.start)+")");
  let sentence=bits.join(" + "); sentence=sentence.charAt(0).toUpperCase()+sentence.slice(1);
  let level="moderate";
  if(workedLastNight && today.length) level="lightest";
  else if(workedLastNight || today.some(isNightShift) || dayH>=T) level="light";
  else if(early) level="early night";
  return sentence+" — "+level;
}
/* the household's energy line (print + tests): all shifts together */
function deriveEnergy(iso){
  const today=shiftsForDate(iso);
  const workedLastNight=shiftsForDate(prevISO(iso)).some(isNightShift);
  if(!today.length && !workedLastNight) return "";            // no shift info → use template
  const bits=[];
  if(workedLastNight) bits.push("Off a night shift");
  today.forEach(s=>{
    const t=s.start ? " ("+fmtTime(s.start)+(s.end?"–"+fmtTime(s.end):"")+")" : "";
    bits.push((isNightShift(s)?"works tonight":isLongShift(s)?"long shift":"day shift")+t);
  });
  let sentence=bits.join(" + "); sentence=sentence.charAt(0).toUpperCase()+sentence.slice(1);
  let level="moderate";
  if(workedLastNight && today.length) level="lightest";
  else if(workedLastNight || today.some(s=>isNightShift(s)||isLongShift(s))) level="light";
  return sentence+" — "+level;
}
function energyInfo(w, iso){
  const d=deriveEnergy(iso);
  if(d) return { text:d, derived:true };
  const info=items["info:"+w+":energy"];
  return { text: info?info.text:"", derived:false };
}
/* the heads-up shown on OTHER people's cards — recovering from a shift,
   working a night or heavy day, or preparing for an early start. A
   plain workday or free day says nothing; you know your own day. */
function energyHeadsUp(mid, iso){
  const d=deriveEnergyFor(mid, iso);
  return (d && /— (light(est)?|early night)$/.test(d)) ? d : null;
}
/* which of the four rule situations this person is in that day */
function shiftSituation(mid, iso){
  if(shiftsFor(prevISO(iso), mid).some(isNightShift)) return "recovery";
  const today=shiftsFor(iso, mid);
  if(today.some(isNightShift)) return "night";
  if(today.length) return "day";
  return "free";
}
/* how many hours a shift eats — no end time = a full one */
function shiftHours(s){
  if(!s.start || !s.end) return 8;
  const st=toMin(s.start); let en=toMin(s.end);
  if(en<=st) en+=24*60;                    // crosses midnight
  return (en-st)/60;
}
/* A HEAVY work day drains like a night shift drains: the day reads
   light and the row says rest, even though the hours are daytime.
   All of a day's shifts ADD UP to reach the bar (split delivery blocks
   count together); the bar itself is per-person tunable in their
   Shifts & rules sheet (rules.longDay), default 8.5 h so a standard
   8-hour day stays normal. Nights stay the only thing that earns a
   recovery day after (that's a sleep-cycle thing). */
const LONG_SHIFT_H = 8.5;
function longDayFor(mid){ const r=rulesDoc(mid); return (r && typeof r.longDay==="number" && r.longDay>0) ? r.longDay : LONG_SHIFT_H; }
function dayShiftHoursFor(mid, iso){ return shiftsFor(iso, mid).filter(s=>!isNightShift(s)).reduce((n,s)=>n+shiftHours(s),0); }
function isLongShift(s){ return !isNightShift(s) && shiftHours(s)>=LONG_SHIFT_H; }
/* preparing for an early start: first shift TOMORROW beginning before
   8 am shows on today's card, so the evening can wind down early */
const EARLY_START_MIN = 8*60;
function nextISO(iso){ const d=new Date(iso+"T00:00:00"); d.setDate(d.getDate()+1); return isoOf(d); }
function earlyStartTomorrow(mid, iso){
  return shiftsFor(nextISO(iso), mid)
    .filter(s=>s.start && toMin(s.start)<EARLY_START_MIN)
    .sort((a,b)=>toMin(a.start)-toMin(b.start))[0] || null;
}
/* the calculated row text for the day: hours handed out from the
   person's free-day number, scaled by how big the shift is */
function autoRowFor(mid, iso){
  const r=rulesDoc(mid); if(!r) return null;
  const sit=shiftSituation(mid, iso);
  const custom=(r[sit]||"").trim();
  if(custom) return { text:custom, auto:true };           // wording override wins
  const F=(typeof r.freeHours==="number" && r.freeHours>0) ? r.freeHours : 4;
  const hrs=n=>"~"+n+" hr"+(n===1?"":"s");
  if(sit==="recovery") return { text:"Rest — recovery", auto:true };
  if(sit==="night")    return { text:"Rest before work", auto:true };
  if(sit==="day"){
    const L=shiftsFor(iso, mid).reduce((n,s)=>n+shiftHours(s),0);
    if(L>=longDayFor(mid)) return { text:"Rest — long day", auto:true };
    return { text: L<5 ? hrs(Math.max(1, Math.round(F/2))) : hrs(1)+" (evening)", auto:true };
  }
  return { text:hrs(F), auto:true };
}
/* the optional-task row's value: the day's own note wins, else the
   person's calculated text, else nothing */
function rowValueFor(mid, w, iso){
  const id = mid==="lindsay" ? "info:"+w+":furniture" : "info:"+w+":furniture:"+mid;
  const d=items[id];
  if(d && !d._gone && (d.text||"")!=="") return { text:d.text, auto:false };
  return autoRowFor(mid, iso);
}
function toggleAppt(id, iso){
  const a=items[id]; if(!a) return;
  if(a.repeat){
    const k="adone:"+id+":"+weekKeyOf(new Date(iso+"T00:00:00"));
    if(items[k]) drop(k); else put({id:k, kind:"adone", done:true, by:me||null});
  } else { a.done=!a.done; a.doneBy=a.done?(me||null):null; put(a); }
}
function addAppt(){
  const id="appt:"+Date.now()+Math.random().toString(36).slice(2,5);
  put({ id, kind:"appt", title:"", who:"both", date:selDayISO(), time:"", repeat:false, remind:"morning", done:false });
  openEditor(id, true);
}
function comingUp(){
  const T=todayISO(); const t1=new Date(); t1.setDate(t1.getDate()+1); const T1=isoOf(t1);
  const list=[];
  apptsForDate(T).forEach(a=>{ if(a.remind!=="none" && !apptDone(a,T)) list.push({a, iso:T, when:"Today"}); });
  apptsForDate(T1).forEach(a=>{ if(a.remind==="dayBefore" && !apptDone(a,T1)) list.push({a, iso:T1, when:"Tomorrow"}); });
  list.sort((x,y)=>(x.iso+(x.a.time||"99")).localeCompare(y.iso+(y.a.time||"99")));
  return list;
}

/* ===================== AI schedule scan ========================== *
 *  Photograph a work rota → shifts for one person. Uses the shared
 *  Kitchen Worker (mode "schedule"); the household's monthly allowance
 *  and the "ask Ben" messages are enforced Worker-side. */
let scanShifts = [], scanMid = null;
// shrink a photo to a base64 JPEG small enough to POST quickly
function fileToDownscaled(file, max){
  return new Promise((resolve, reject)=>{
    const img=new Image(), url=URL.createObjectURL(file);
    img.onload=()=>{
      URL.revokeObjectURL(url);
      const scale=Math.min(1, (max||1400)/Math.max(img.width, img.height));
      const c=document.createElement("canvas");
      c.width=Math.round(img.width*scale); c.height=Math.round(img.height*scale);
      c.getContext("2d").drawImage(img,0,0,c.width,c.height);
      resolve(c.toDataURL("image/jpeg",0.82).split(",")[1]);
    };
    img.onerror=()=>{ URL.revokeObjectURL(url); reject(new Error("image")); };
    img.src=url;
  });
}
async function askWorker(payload){
  const res=await fetch(WORKER_URL,{ method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify(Object.assign({household}, payload)) });
  const data=await res.json().catch(()=>null);
  if(!res.ok){
    const e=new Error((data&&data.error)||("worker "+res.status));
    e.friendly=(res.status===403||res.status===429)&&!!(data&&data.error);
    throw e;
  }
  const left=res.headers.get("x-uses-left");
  if(left!==null && Number(left)<=10) setTimeout(()=>showToast(left+" AI scans left this month — ask Ben if you need more"),1500);
  return data;
}
async function scanSchedule(file, mid){
  if(!file) return;
  scanMid=mid;
  showToast("Reading the schedule…");
  try{
    const b64=await fileToDownscaled(file);
    const data=await askWorker({ mode:"schedule", today:todayISO(), image:b64, mediaType:"image/jpeg" });
    const shifts=Array.isArray(data)?data:[];
    if(!shifts.length){ showToast("No shifts found — try a clearer photo"); return; }
    openScanReview(shifts);
  }catch(e){ console.error("schedule scan failed", e); showToast(e.friendly?e.message:"Couldn't read that schedule — try again"); }
}
function fmtScanRow(s, i){
  const d=new Date(s.date+"T00:00:00");
  const when=isNaN(d)?s.date:d.toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"});
  const time=fmtTime(s.start)+(s.end?"–"+fmtTime(s.end):"");
  return `<label class="srow"><input type="checkbox" data-i="${i}" checked> <b>${esc(when)}</b>&nbsp;· ${esc(time)}${s.label?' <span class="shiftlabel">'+esc(s.label)+'</span>':''}</label>`;
}
function openScanReview(shifts){
  if(!HAS_DOM) return;
  scanShifts=shifts;
  const who=WHO[scanMid]||"this person";
  document.getElementById("scanReviewName").textContent=who;
  document.getElementById("scanReviewList").innerHTML=shifts.map(fmtScanRow).join("");
  document.getElementById("scanReview").classList.add("show");
}
function addScannedShifts(){
  const boxes=[...document.querySelectorAll("#scanReviewList input:checked")].map(b=>Number(b.dataset.i));
  let n=0;
  boxes.forEach(i=>{
    const s=scanShifts[i]; if(!s) return;
    const id="shift:"+Date.now()+Math.random().toString(36).slice(2,6);
    put({ id, kind:"shift", who:scanMid, label:s.label||"", date:s.date, start:s.start, end:s.end||"", repeat:false });
    n++;
  });
  document.getElementById("scanReview").classList.remove("show");
  scanShifts=[]; render();
  showToast(n?("Added "+n+" shift"+(n===1?"":"s")):"Nothing added");
}

/* ============================== editor ============================ */
function labelForInfo(t){
  const f=t.field;
  if(f==="headline") return "Edit "+(WHO.lindsay||"their")+"'s day";
  if(f==="note")     return "Edit "+(WHO[t.mid]||"their")+"'s day";
  if(f==="energy")   return "Edit energy";
  if(f==="furniture") return "Edit "+noteRowLabel().toLowerCase();
  return "Edit";
}
/* the For: row — one button per person, plus Everyone (never for shifts:
   a shift is one person's). Tap picks; saving applies. */
function updateEdWho(){
  const row=document.getElementById("edWhoBtns"); if(!row) return;
  const t=items[editingId]||{};
  const opts = members().map(m=>[m.id, m.name]);
  if(t.kind!=="shift") opts.push(["both", WHO.both]);
  row.innerHTML = opts.map(o=>'<button class="who '+o[0]+(edWho===o[0]?' on':'')+'" data-who="'+o[0]+'">'+esc(o[1])+'</button>').join("");
}
function updateEdIcon(){ document.getElementById("edIconBtn").innerHTML='<svg><use href="#'+edIcon+'"/></svg>'; }
function fillAreaSelect(sel){
  const el=document.getElementById("edArea"); if(!el) return;
  el.innerHTML=AREA_ORDER.map(a=>`<option value="${a}">${esc(AREAS[a])}</option>`).join("");
  el.value = AREAS[sel] ? sel : "other";
}
function show(id, on){ document.getElementById(id).style.display = on?"":"none"; }
function openEditor(id, fresh){
  if(!HAS_DOM){ editingId=id; editingFresh=!!fresh; return; }   // no editor without a DOM (node tests)
  const t=items[id]; if(!t) return;
  editingId=id; editingFresh=!!fresh; splitMode=false;
  const isInfo = t.kind==="info";
  const isCare = t.kind==="tpl" && t.sec==="care";
  const isProj = t.kind==="project";
  const isStep = t.kind==="pstep";
  const isAppt = t.kind==="appt";
  const isShift = t.kind==="shift";
  const hasWho = t.kind==="todo" || (t.kind==="tpl" && t.check) || isProj || isAppt || isStep || isShift;
  edWho = isShift ? shiftWho(t) : normWho(t.who||"both");
  edWhoStart=edWho; edIcon=t.icon||"i-paw";
  let title="Edit item";
  if(isInfo) title=labelForInfo(t);
  else if(isCare) title="Edit note";
  else if(isProj) title="Edit project";
  else if(isStep) title="Edit step";
  else if(isAppt) title="Edit appointment";
  else if(isShift) title="Edit shift";
  document.getElementById("edTitle").textContent=title;
  document.getElementById("edText").value = (isProj||isAppt) ? (t.title||"") : (isShift ? (t.label||"") : t.text);
  document.getElementById("edText").placeholder = isProj ? "Project name…" : (isAppt ? "Appointment…" : (isShift ? "Shift name (optional) — Day, Night…" : "Text…"));
  document.getElementById("edText2").value="";
  show("edSecondWrap", false);
  show("edSplitToggle", !isInfo && !isProj && !isAppt && !isShift);
  document.getElementById("edSplitToggle").innerHTML='<svg width="15" height="15"><use href="#i-split"/></svg> Split into two';
  const isTodo = t.kind==="todo";
  show("edWhoRow", hasWho);
  show("edAreaRow", isTodo);
  show("edIconRow", isCare);
  show("edDateRow", isStep || isAppt || isTodo || isShift);
  show("edTimeRow", isAppt || isShift);
  show("edEndRow", isShift);
  show("edRepeatRow", isAppt || isShift || isTodo);
  show("edRemindRow", isAppt);
  show("edSkipWeek", false);   // shown below only for a repeating shift
  show("edDelete", !isInfo);
  document.getElementById("edDelete").textContent = "Delete";
  document.getElementById("edTimeLabel").textContent = isShift ? "Starts" : "Time";
  document.getElementById("edDateLabel").textContent = (isAppt||isShift) ? "Date" : (isTodo ? "Do on" : "Remind me on");
  show("edDateHint", isStep || isTodo);
  if(isStep){
    document.getElementById("edDateHint").textContent="A gentle nudge on that day — never a hard deadline. If it slips, it just drifts to today.";
    document.getElementById("edDate").value = t.schedISO || "";
  }
  if(isTodo){
    fillAreaSelect(t.area || classify(t.text).area);
    document.getElementById("edRepeat").checked = !!t.repeat;
    document.getElementById("edDateHint").textContent = t.repeat
      ? "Repeats every week on this weekday. Untick to make it a one-off."
      : "Blank = stays on the master List. Day to-dos left unfinished roll forward each week.";
    document.getElementById("edDate").value = (!t.repeat && t.weekKey && t.day!=null) ? isoOfWeekDay(t.weekKey, t.day) : "";
  }
  if(isAppt){
    document.getElementById("edDate").value = t.date || "";
    document.getElementById("edTime").value = t.time || "";
    document.getElementById("edRepeat").checked = !!t.repeat;
    document.getElementById("edRemind").value = t.remind || "morning";
  }
  if(isShift){
    document.getElementById("edDate").value = t.date || "";
    document.getElementById("edTime").value = t.start || "";
    document.getElementById("edEnd").value = t.end || "";
    document.getElementById("edRepeat").checked = !!t.repeat;
    if(t.repeat){
      show("edSkipWeek", true);
      document.getElementById("edSkipWeek").textContent =
        shiftSkipped(t, selDayISO()) ? "Bring back this week" : "Skip this week";
      document.getElementById("edDelete").textContent = "Delete every week";
    }
  }
  if(hasWho) updateEdWho();
  if(isCare) updateEdIcon();
  document.getElementById("editor").classList.add("show");
  setTimeout(()=>document.getElementById("edText").focus(),60);
}
function closeEditor(){
  document.getElementById("editor").classList.remove("show");
  if(editingFresh && editingId){ deleteSilently(editingId); render(); }
  editingId=null; editingFresh=false;
}
function closeEditorRaw(){ document.getElementById("editor").classList.remove("show"); }
function toggleSplit(){
  splitMode=!splitMode;
  const wrap=document.getElementById("edSecondWrap");
  const tgl=document.getElementById("edSplitToggle");
  if(splitMode){
    wrap.style.display="";
    tgl.textContent="Undo split";
    const txt=document.getElementById("edText").value;
    const seps=[" + "," / ","; ",", "," and "," — "];
    let didSplit=false;
    for(const s of seps){ const i=txt.indexOf(s);
      if(i>0 && i < txt.length-s.length){
        document.getElementById("edText").value=txt.slice(0,i).trim();
        document.getElementById("edText2").value=txt.slice(i+s.length).trim();
        didSplit=true; break; } }
    if(!didSplit) document.getElementById("edText2").value="";
    setTimeout(()=>document.getElementById("edText2").focus(),60);
  } else {
    wrap.style.display="none";
    tgl.innerHTML='<svg width="15" height="15"><use href="#i-split"/></svg> Split into two';
  }
}
function createSibling(t, text2){
  const pre = t.kind==="todo"?"c:":(t.kind==="pstep"?"pstep:":"u:");
  const id=pre+Date.now()+Math.random().toString(36).slice(2,5);
  const doc=Object.assign({}, t, {id, text:text2, order:(t.order||Date.now())+0.5, done:false});
  delete doc._gone; delete doc.seed; if(doc.kind==="pstep") doc.schedISO=null;
  put(doc);
}
function saveEditor(){
  const t=items[editingId]; if(!t){ editingFresh=false; closeEditorRaw(); return; }
  const text1=document.getElementById("edText").value.trim();
  if(t.kind==="shift"){
    // A shift's real content is its start time; the label is optional.
    t.label = text1;
    t.who   = edWho;
    t.date  = document.getElementById("edDate").value || t.date;
    t.start = document.getElementById("edTime").value || "";
    t.end   = document.getElementById("edEnd").value || "";
    t.repeat= document.getElementById("edRepeat").checked;
    if(!t.start && !t.label && editingFresh){
      editingFresh=false; deleteSilently(editingId); editingId=null; closeEditorRaw(); render(); return;
    }
    put(t); editingFresh=false; editingId=null; closeEditorRaw(); render(); return;
  }
  if(!text1){
    if(editingFresh){ editingFresh=false; deleteSilently(editingId); editingId=null; closeEditorRaw(); render(); return; }
    // clearing an info line is fine — the row goes back to its rule/placeholder
    if(t.kind==="info"){ t.text=""; put(t); editingId=null; closeEditorRaw(); render(); return; }
    document.getElementById("edText").focus(); return;
  }
  if(t.kind==="project"||t.kind==="appt") t.title=text1; else t.text=text1;
  const whoTouched = (edWho !== edWhoStart);
  if(t.kind==="project"){
    if(whoTouched) t.whoManual=true;
    t.who = t.whoManual ? edWho : classify(text1).who;   // auto-tag who unless set by hand
  } else if(t.kind==="pstep"){
    if(whoTouched) t.whoManual=true;
    t.who = t.whoManual ? edWho : classifyWho(text1, (projectOf(t)||{}).who||"both");
    const v=document.getElementById("edDate").value; t.schedISO = v || null;
    delete t.autoPlanned;                          // a manual save is no longer auto-scheduled
  } else if(t.kind==="todo" || (t.kind==="tpl" && t.check) || t.kind==="appt"){
    t.who=edWho;
  }
  if(t.kind==="tpl" && t.sec==="care") t.icon=edIcon;
  if(t.kind==="todo"){
    const v=document.getElementById("edDate").value;
    t.repeat = document.getElementById("edRepeat").checked;
    if(t.repeat){
      if(v) t.day=(new Date(v+"T00:00:00").getDay()+6)%7;
      else if(t.day==null) t.day=selDay;   // pin the recurring weekday
      t.weekKey=null;                        // recurring ignores the week
    } else if(v){ const d=new Date(v+"T00:00:00"); t.weekKey=weekKeyOf(d); t.day=(d.getDay()+6)%7; }
    else { t.weekKey=null; t.day=null; }     // back to the master List
    const areaSel=document.getElementById("edArea");
    t.area = (areaSel && AREAS[areaSel.value]) ? areaSel.value : (t.area || classify(t.text).area);
    delete t.autoPlanned;                     // a manual save is no longer auto-scheduled
  }
  if(t.kind==="appt"){
    t.date = document.getElementById("edDate").value || t.date;
    t.time = document.getElementById("edTime").value || "";
    t.repeat = document.getElementById("edRepeat").checked;
    t.remind = document.getElementById("edRemind").value;
  }
  if(splitMode && t.kind!=="info" && t.kind!=="project" && t.kind!=="appt"){
    const text2=document.getElementById("edText2").value.trim();
    if(text2) createSibling(t, text2);
  }
  put(t);
  editingFresh=false; editingId=null; closeEditorRaw(); render();
}
function deleteSilently(id){
  const t=items[id]; if(!t) return;
  if(isSeeded(t)){ t._gone=true; t.done=true; put(t); } else drop(id);
}
function deleteFromEditor(){
  const id=editingId; editingFresh=false; editingId=null; closeEditorRaw();
  if(!id) return;
  const t=items[id]; if(!t) return;
  if(t.kind==="project"){ stepsFor(id).forEach(s=>drop(s.id)); }   // remove its steps too
  lastDeleted={ id, seeded:isSeeded(t), doc:JSON.parse(JSON.stringify(t)) };
  if(lastDeleted.seeded){ t._gone=true; t.done=true; put(t); } else drop(id);
  showToast("Removed"); render();
}

/* ============================== render =========================== */
function esc(s){ return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }
function careHTML(text){
  const i=text.indexOf(" — ");
  if(i>0) return '<b>'+esc(text.slice(0,i))+'</b> '+esc(text.slice(i+3));
  return esc(text);
}
function tplRow(it){
  const checked=isChecked(it.id);
  const who=normWho(it.who||"both");
  return `<li><div class="item ${who} ${checked?'done':''}" data-id="${it.id}">
    <div class="box" data-act="tplcheck"><svg><use href="#i-check"/></svg></div>
    <div class="lab"><span class="txt" data-act="edititem">${esc(it.text)}</span></div>
    <button class="who ${who}" data-act="editbtn">${whoLabel(who)}</button>
    <button class="editb" data-act="editbtn" aria-label="Edit"><svg width="17" height="17"><use href="#i-edit"/></svg></button>
  </div></li>`;
}
function todoRow(t, opts){
  opts=opts||{};
  const done=todoDone(t);
  const who=normWho(t.who);
  const rep = t.repeat ? ` <span class="apptrep">weekly</span>` : "";
  const sub = done && t.doneBy && !t.repeat ? `<span class="sub">done by ${whoLabel(t.doneBy)}</span>` : "";
  const reord = opts.reorder ? `<div class="reord">
      <button class="ro" data-act="todoup" aria-label="Move up"${opts.first?" disabled":""}><svg width="14" height="14"><use href="#i-up"/></svg></button>
      <button class="ro" data-act="tododown" aria-label="Move down"${opts.last?" disabled":""}><svg width="14" height="14"><use href="#i-down"/></svg></button>
    </div>` : "";
  return `<li><div class="item ${who} ${done?'done':''}" data-id="${t.id}">
    <div class="box" data-act="todocheck"><svg><use href="#i-check"/></svg></div>
    <div class="lab"><span class="txt" data-act="edititem">${esc(t.text)}${rep}</span>${sub}</div>
    ${reord}
    <button class="who ${who}" data-act="editbtn">${whoLabel(who)}</button>
    <button class="editb" data-act="editbtn" aria-label="Edit"><svg width="17" height="17"><use href="#i-edit"/></svg></button>
  </div></li>`;
}
function schedStepRow(s){
  const p=projectOf(s);
  const who=normWho(s.who||(p?p.who:"both")||"both");
  return `<li><div class="item ${who} reminder ${s.done?'done':''}" data-id="${s.id}">
    <div class="box" data-act="stepcheck"><svg><use href="#i-check"/></svg></div>
    <div class="lab"><span class="txt" data-act="editstep">${esc(s.text)}</span>
      <span class="sub"><svg class="tiny"><use href="#i-folder"/></svg> ${esc(p?p.title:"Project")}</span></div>
    <button class="who ${who}" data-act="editstep">${whoLabel(who)}</button>
    <button class="editb" data-act="editstep" aria-label="Edit"><svg width="17" height="17"><use href="#i-edit"/></svg></button>
  </div></li>`;
}
function careChip(it){
  return `<span class="carechip tap" data-id="${it.id}" data-act="edititem"><svg><use href="#${it.icon||'i-paw'}"/></svg>${careHTML(it.text)}</span>`;
}
function shiftChip(s, skipped){
  const time = s.start ? fmtTime(s.start) : "time TBD";
  const span = s.end ? "–"+fmtTime(s.end) : "";
  const label = s.label ? ' <span class="shiftlabel">'+esc(s.label)+'</span>' : "";
  const tag = skipped ? ' <span class="apptrep">skipped</span>'
                      : (s.repeat ? ' <span class="apptrep">weekly</span>' : "");
  return `<span class="carechip shiftchip tap ${skipped?'skipped':''}" data-id="${s.id}" data-act="editshift"><svg><use href="#i-clock"/></svg><b>${esc(time)}${esc(span)}</b>${label}${tag}</span>`;
}
/* The people card: one FULL day-card per person — day-note, shifts,
   energy, the free note row and care chips are all theirs — swipe to
   change person, opening on your own. The original second slot's card
   keeps every pre-existing doc (headline, energy, furniture, care), so
   nothing existing moves; other people's cards start as placeholders
   that fill in on tap. */
function personSlideHTML(m, allShifts){
  const iso=selDayISO();
  const mShifts=allShifts.filter(s=>shiftWho(s)===m.id);
  const noteId = m.id==="lindsay" ? "info:"+selDay+":headline" : "info:"+selDay+":note:"+m.id;
  const noteTxt = items[noteId] ? (items[noteId].text||"") : "";
  const furnId = m.id==="lindsay" ? "info:"+selDay+":furniture" : "info:"+selDay+":furniture:"+m.id;
  const rv = rowValueFor(m.id, selDay, iso);
  const col = MEMBER_COLORS[m.color][0];
  // energy is a heads-up about OTHER people, and only when they're low;
  // the old hand-written energy line still shows on her card to others
  let energyRow="";
  if(m.id!==me){
    const hu=energyHeadsUp(m.id, iso);
    if(hu) energyRow=`<div class="meta"><div class="lbl">Energy <span class="auto">· from shifts</span></div><div class="val">${esc(hu)}</div></div>`;
    else if(m.id==="lindsay"){
      const info=items["info:"+selDay+":energy"];
      if(info && !info._gone && (info.text||"")!=="")
        energyRow=`<div class="meta tap" data-id="info:${selDay}:energy" data-act="edititem"><div class="lbl">Energy</div><div class="val">${esc(info.text)}</div></div>`;
    }
  }
  const care=careItemsFor(selDay, m.id);
  return `<div class="slide" data-mid="${m.id}">
      <div class="ctitle" style="color:${col}"><svg><use href="#i-heart"/></svg>${esc(m.name)}</div>
      <p class="headline tap ${noteTxt?"":"dim"}" data-act="editnote" data-noteid="${noteId}">${noteTxt?esc(noteTxt):"How "+esc(m.name)+"'s day goes — tap to write it"}</p>
      <div class="shiftrow">
        <div class="lbl">Shifts</div>
        <div class="carechips">
          ${mShifts.map(s=>shiftChip(s, shiftSkipped(s, iso))).join("")}
          <button class="carechip add" data-act="addshift" data-mid="${m.id}"><svg><use href="#i-plus"/></svg>Add shift</button>
          <button class="carechip add" data-act="dayrules" data-mid="${m.id}"><svg><use href="#i-gear"/></svg>Shifts &amp; rules</button>
        </div>
      </div>
      <div class="metarow">
        ${energyRow}
        <div class="meta tap" data-act="editnote" data-noteid="${furnId}"><div class="lbl">${esc(noteRowLabelFor(m.id))}${rv&&rv.auto?' <span class="auto">· from shifts</span>':''}</div><div class="val">${rv?esc(rv.text):'<span class="ph">tap to add</span>'}</div></div>
      </div>
      <div class="carechips">
        ${care.map(careChip).join("")}
        <button class="carechip add" data-act="addcare" data-scope="${selDay}" data-mid="${m.id}"><svg><use href="#i-plus"/></svg>Add</button>
      </div>
    </div>`;
}
function peopleCardHTML(allShifts){
  const mems=members();
  const meIdx=Math.max(0, mems.findIndex(m=>m.id===me));
  return `<div class="card people">
      <div class="rolodex" id="rolodex">${mems.map(m=>personSlideHTML(m, allShifts)).join("")}</div>
      ${mems.length>1?`<div class="dots" id="rolodots">${mems.map((m,i)=>`<span class="${i===meIdx?"on":""}"></span>`).join("")}</div>`:""}
    </div>`;
}
function addMini(sec, scope, check){
  return `<button class="addmini" data-act="addtpl" data-sec="${sec}" data-scope="${scope}" data-check="${check?1:0}"><svg><use href="#i-plus"/></svg>Add</button>`;
}
function apptRow(a, iso){
  const done=apptDone(a, iso);
  const who=normWho(a.who);
  const rep = a.repeat ? ` <span class="apptrep">weekly</span>` : "";
  return `<li><div class="item ${who} ${done?'done':''}" data-id="${a.id}">
    <div class="box" data-act="apptcheck"><svg><use href="#i-check"/></svg></div>
    <div class="lab"><span class="txt" data-act="editappt">${esc(a.title||"Appointment")}</span>
      <span class="sub"><span class="appttime">${fmtTime(a.time)}</span>${rep}</span></div>
    <button class="who ${who}" data-act="editappt">${whoLabel(who)}</button>
    <button class="editb" data-act="editappt" aria-label="Edit"><svg width="17" height="17"><use href="#i-edit"/></svg></button>
  </div></li>`;
}
function comingUpHTML(){
  const list=comingUp();
  if(!list.length) return "";
  return `<div class="comingup"><div class="cuhd"><svg><use href="#i-clock"/></svg>Coming up</div>`+
    list.map(o=>`<div class="curow"><b>${o.when}${o.a.time?" · "+fmtTime(o.a.time):""}</b> ${esc(o.a.title||"Appointment")} <span class="cuwho ${normWho(o.a.who)}">${whoLabel(o.a.who)}</span></div>`).join("")+
    `</div>`;
}

function dayProgress(){
  const ids = tplList("clean",selDay).map(x=>x.id)
    .concat(tplList("morning","daily").map(x=>x.id), tplList("night","daily").map(x=>x.id), tplList("each","daily").map(x=>x.id));
  let done=0; ids.forEach(id=>{ if(isChecked(id)) done++; });
  const todos=todosForSel(); const sched=scheduledStepsFor(selDayISO());
  const tdone=todos.filter(todoDone).length + sched.filter(s=>s.done).length;
  return { done: done+tdone, total: ids.length+todos.length+sched.length };
}
function refreshProgress(){ const pr=dayProgress(); const el=document.querySelector(".dayhead .prog"); if(el) el.textContent=pr.done+"/"+pr.total+" done"; }

function render(){
  applyNames();
  if(!HAS_DOM) return;
  updateTabs();
  show("viewWeek", view==="week");
  show("viewList", view==="list");
  show("viewProjects", view==="projects");
  show("viewNotes", view==="notes");
  show("viewSam", view==="sam");
  if(view==="week") renderWeek();
  else if(view==="list") renderList();
  else if(view==="projects") renderProjects();
  else if(view==="sam") renderSam();
  else renderNotes();
}
function updateTabs(){
  document.querySelectorAll("#tabs button").forEach(b=> b.classList.toggle("on", b.dataset.view===view));
  const badge=document.getElementById("notesBadge");
  const n=unreadCount();
  badge.textContent = n? String(n) : "";
  badge.style.display = n? "" : "none";
  const lb=document.getElementById("listBadge");
  const ln=masterTodos().filter(t=>!t.done).length;
  lb.textContent = ln? String(ln) : "";
  lb.style.display = ln? "" : "none";
}

function renderWeek(){
  document.getElementById("weekRange").textContent = fmtRange();
  document.getElementById("weekSub").innerHTML = isThisWeek() ? "This week" : '<a id="toToday">Jump to this week</a>';

  document.getElementById("days").innerHTML = DAY_SHORT.map((sh,i)=>{
    const d=dateForDay(i); const isToday=isoOf(d)===todayISO();
    return `<div class="daypill ${isToday?'today':''} ${i===selDay?'sel':''}" data-day="${i}">
      <div class="dow">${sh}</div><div class="dnum">${d.getDate()}</div><div class="dot"></div></div>`;
  }).join("");

  const d=dateForDay(selDay);
  const isToday=isoOf(d)===todayISO();
  const dateLabel=d.toLocaleDateString("en-US",{month:"long", day:"numeric"});
  const pr=dayProgress();
  const todos=todosForSel();
  const sched=scheduledStepsFor(selDayISO());
  const clean=tplList("clean",selDay);
  const appts=apptsForDate(selDayISO());
  const shifts=allShiftsOccurring(selDayISO());
  const emptyHint=`<li class="emptyhint">Nothing here yet — tap + Add.</li>`;
  const todoInner = (todos.length||sched.length)
    ? todos.map(todoRow).join("") + sched.map(schedStepRow).join("")
    : emptyHint;

  document.getElementById("day").innerHTML = `
    ${comingUpHTML()}
    <div class="dayhead">
      <div class="dtitle">${DAY_FULL[selDay]}, ${dateLabel}${isToday?'<span class="todaytag">Today</span>':''}</div>
      <div class="prog">${pr.done}/${pr.total} done</div>
    </div>

    <div class="card">
      <div class="ctitle"><svg><use href="#i-clock"/></svg>Appointments <button class="addmini" data-act="addappt"><svg><use href="#i-plus"/></svg>Add</button></div>
      <ul class="items">${appts.length?appts.map(a=>apptRow(a,selDayISO())).join(""):'<li class="emptyhint">No appointments — tap + Add.</li>'}</ul>
    </div>

    ${peopleCardHTML(shifts)}

    ${samMiniHTML()}

    <div class="card">
      <div class="ctitle"><svg><use href="#i-tool"/></svg>To-dos</div>
      <ul class="items">${todoInner}</ul>
      <div class="addrow">
        <input type="text" id="newText" placeholder="Add a to-do for ${DAY_SHORT[selDay]}…" autocomplete="off" />
        <button class="add" id="addBtn" aria-label="Add"><svg width="22" height="22"><use href="#i-plus"/></svg></button>
      </div>
    </div>

    <div class="card">
      <div class="ctitle clean"><svg><use href="#i-broom"/></svg>Cleaning today ${addMini("clean",selDay,true)}</div>
      <ul class="items">${clean.length?clean.map(tplRow).join(""):emptyHint}</ul>
    </div>

    <div class="card">
      <div class="ctitle"><svg><use href="#i-rotate"/></svg>Every day</div>
      <div class="grp morning"><svg><use href="#i-sun"/></svg>Every morning ${addMini("morning","daily",true)}</div>
      <ul class="items">${tplList("morning","daily").map(tplRow).join("")||emptyHint}</ul>
      <div class="grp night"><svg><use href="#i-moon"/></svg>Every night ${addMini("night","daily",true)}</div>
      <ul class="items">${tplList("night","daily").map(tplRow).join("")||emptyHint}</ul>
      <div class="grp each"><svg><use href="#i-book"/></svg>Each day ${addMini("each","daily",true)}</div>
      <ul class="items">${tplList("each","daily").map(tplRow).join("")||emptyHint}</ul>
    </div>
  `;

  const j=document.getElementById("toToday");
  if(j) j.onclick=()=>{ currentMonday=mondayOf(new Date()); selDay=todayMonIndex(); render(); };
  wireWeek();
}

/* ---- Our Kitchen's shopping list, as errands ---------------------
   One row per store, never one row per item: a grocery run is a single
   errand here ("Costco — 12 items"), and the Kitchen stays the place
   that says what's actually in the basket. These rows are DERIVED on
   every render — they are never written into items/, so they can't go
   stale, can't be reordered into nonsense, and never land in a backup. */
function shopRuns(){
  const list = (kitchen && Array.isArray(kitchen.shopping)) ? kitchen.shopping : [];
  const by = new Map();
  list.forEach(i=>{
    if(!i || i.deleted || i.checked || !i.name) return;
    const store = String(i.store||"").trim();
    const key = store.toLowerCase();
    if(!by.has(key)) by.set(key, { key, store, items:[] });
    by.get(key).items.push(i);
  });
  // named stores first, the no-store pile last
  return [...by.values()].sort((a,b)=>
    (a.store?0:1)-(b.store?0:1) || a.store.localeCompare(b.store));
}
function shopRunLabel(r){
  const n=r.items.length;
  return (r.store || "Shopping list")+" — "+n+" item"+(n===1?"":"s");
}
function shopRunRow(r){
  return `<li><div class="item both" data-id="shoprun:${esc(r.key)}" data-store="${esc(r.key)}">
    <div class="box" data-act="shopcheck"><svg><use href="#i-check"/></svg></div>
    <div class="lab"><span class="txt" data-act="shopopen">${esc(shopRunLabel(r))}</span><span class="sub">from Our Kitchen</span></div>
    <button class="who both" data-act="shopopen">${whoLabel("both")}</button>
  </div></li>`;
}
function openKitchenAt(key){
  const r = shopRuns().find(x=>x.key===key);
  const store = r ? r.store : "";
  location.href = "kitchen/" + (store ? "?store="+encodeURIComponent(store) : "");
}
/* Tick a whole run off. We flip `checked` and leave a pantryDue flag; the
   Kitchen sees the flag and does the restock with its own rules, so none of
   that logic gets copied over here. With the Kitchen's auto restock off there
   is nothing owed, so no flag. These two return the new list and the ids. */
const later = i => Math.max(Date.now(), (i.updatedAt||0)+1);
function shopRunBought(list, key, autoRestock){
  const ids=[];
  const next=list.map(i=>{
    if(!i || i.deleted || i.checked || !i.name) return i;
    if(String(i.store||"").trim().toLowerCase() !== key) return i;
    ids.push(i.id);
    const o=Object.assign({}, i, { checked:true, updatedAt:later(i) });
    if(autoRestock && !i.restocked) o.pantryDue=true; else delete o.pantryDue;
    return o;
  });
  return { next, ids };
}
/* Undo: back on the list. If the Kitchen already stocked the pantry, the flag
   asks it to take that stock out again. */
function shopRunUndone(list, undoIds){
  const ids=[];
  const next=list.map(i=>{
    if(!i || i.deleted || !i.checked || !undoIds.includes(i.id)) return i;
    ids.push(i.id);
    const o=Object.assign({}, i, { checked:false, updatedAt:later(i) });
    if(i.restocked) o.pantryDue=true; else delete o.pantryDue;
    return o;
  });
  return { next, ids };
}
/* change the Kitchen's shopping list atomically; resolves to the ids changed */
function editShopping(fn){
  if(!navigator.onLine) return Promise.reject(new Error("offline"));
  const ref = db.collection("households").doc(household);
  return db.runTransaction(tx=>tx.get(ref).then(snap=>{
    const data = snap.exists ? (snap.data()||{}) : {};
    const r = fn(Array.isArray(data.shopping) ? data.shopping : [], data.autoRestock!==false);
    if(r.ids.length) tx.update(ref, { shopping: r.next });
    return r.ids;
  }));
}
let shopBusy = false;
function markShopRunBought(key){
  if(!db || !household){ showToast("Needs sync to tick this off"); return; }
  if(shopBusy) return;
  shopBusy = true;
  const run = shopRuns().find(r=>r.key===key), name = (run && run.store) || "Shopping list";
  editShopping((list,auto)=>shopRunBought(list,key,auto)).then(ids=>{
    if(!ids.length) return;
    lastDeleted = { shopIds:ids };
    showToast(name+": "+ids.length+" item"+(ids.length===1?"":"s")+" marked bought", 10000);
  }).catch(()=> showToast("Couldn't reach Our Kitchen — try again"))
    .then(()=>{ shopBusy=false; });
}
function undoShopRun(ids){
  editShopping(list=>shopRunUndone(list,ids))
    .then(()=> showToast("Back on the shopping list"))
    .catch(()=>{ lastDeleted={ shopIds:ids }; showToast("Couldn't reach Our Kitchen — try Undo again", 10000); });
}

/* master List — the digital "Household To-Do List": who, then area */
function renderList(){
  const all=masterTodos();
  const runs=shopRuns();
  const groups=[["both", members().length>2?"Everyone":"Both of Us", null]]
    .concat(members().map(m=>[m.id, m.name, MEMBER_COLORS[m.color][0]]));
  const secs=groups.map(function(g){
    const w=g[0], label=g[1], col=g[2];
    const mine=all.filter(t=>normWho(t.who||"both")===w);
    // shop runs are everyone's — they ride in the Everyone card's Errands
    const myRuns = w==="both" ? runs : [];
    if(!mine.length && !myRuns.length) return "";
    const active=mine.filter(t=>!todoDone(t));
    const done=mine.filter(t=>todoDone(t));
    const open=active.length + myRuns.length;
    const byArea=AREA_ORDER.map(a=>{
      const rows=active.filter(t=>(t.area||"other")===a).sort((x,y)=>(x.order||0)-(y.order||0));
      const extra = (a==="errands" && myRuns.length) ? myRuns.map(shopRunRow).join("") : "";
      if(!rows.length && !extra) return "";
      const list=rows.map((t,i)=>todoRow(t,{reorder:rows.length>1, first:i===0, last:i===rows.length-1})).join("");
      return `<div class="grp">${esc(AREAS[a])}</div><ul class="items">${extra}${list}</ul>`;
    }).join("");
    const gotit = done.length
      ? `<div class="grp gotit"><svg><use href="#i-check"/></svg>Got it · ${done.length}</div><ul class="items">${done.map(t=>todoRow(t)).join("")}</ul>`
      : "";
    return `<div class="card"><div class="ctitle"${col?` style="color:${col}"`:""}><svg><use href="#i-list"/></svg>${esc(label)} · ${open} to do</div>${byArea}${gotit}</div>`;
  }).join("");
  const empty=`<div class="emptybig"><svg width="34" height="34"><use href="#i-list"/></svg><p>The master list is empty.<br>Type above, say it to Siri, or import a dump — it sorts itself.</p></div>`;
  document.getElementById("listBody").innerHTML = `
    <div class="card">
      <div class="addrow" style="margin-top:0;padding-top:0;border-top:0">
        <input type="text" id="listNewText" placeholder="Dump a task — it sorts itself…" autocomplete="off" />
        <button class="add" id="listAddBtn" aria-label="Add"><svg width="22" height="22"><use href="#i-plus"/></svg></button>
      </div>
      <div class="pmeta" style="margin-top:8px">Sorted by who, then area — tap a tag to fix a guess. Say "on Thursday" to send it straight to a day.</div>
      <button class="bigadd" data-act="planweek" style="margin-top:10px"><svg width="18" height="18"><use href="#i-clock"/></svg> Plan my week</button>
      ${autoPlannedItems().length ? `<button class="bigadd" data-act="unplanweek" style="margin-top:8px"><svg width="18" height="18"><use href="#i-rotate"/></svg> Un-plan (back to the List)</button>` : ""}
    </div>
    ${secs || empty}`;
  wireList();
}
function wireList(){
  const add=document.getElementById("listAddBtn"), input=document.getElementById("listNewText");
  if(!add||!input) return;
  const go=()=>{ const v=input.value.trim(); if(!v) return; importOne({text:v}); render();
    const i2=document.getElementById("listNewText"); if(i2) i2.focus(); };
  add.onclick=go;
  input.addEventListener("keydown",e=>{ if(e.key==="Enter") go(); });
}

function projectProgress(p){ const s=stepsFor(p.id); return s.length ? s.filter(x=>x.done).length/s.length : 0; }
function projectDone(p){ const s=stepsFor(p.id); return s.length>0 && s.every(x=>x.done); }
function projectNextDate(p){
  const ds=stepsFor(p.id).filter(s=>!s.done&&s.schedISO).map(stepEffectiveISO);
  return ds.length ? ds.sort()[0] : null;
}
function projectCompare(mode){
  switch(mode){
    // self-ordering default: active projects with the soonest scheduled step
    // first; unscheduled next; finished ones sink to the bottom.
    case "smart": return (a,b)=>{
      const ad=projectDone(a), bd=projectDone(b);
      if(ad!==bd) return ad?1:-1;
      const an=projectNextDate(a), bn=projectNextDate(b);
      if(an&&bn) return an.localeCompare(bn) || (a.order||0)-(b.order||0);
      if(an) return -1; if(bn) return 1;
      return (a.order||0)-(b.order||0);
    };
    case "progress": return (a,b)=> projectProgress(a)-projectProgress(b) || (a.order||0)-(b.order||0);
    case "who":      return (a,b)=> WHO_ORDER.indexOf(a.who)-WHO_ORDER.indexOf(b.who) || (a.order||0)-(b.order||0);
    case "name":     return (a,b)=> (a.title||"Untitled").localeCompare(b.title||"Untitled", undefined, {sensitivity:"base"}) || (a.order||0)-(b.order||0);
    case "recent":   return (a,b)=> (b.ts||0)-(a.ts||0);
    default:         return (a,b)=> (a.order||0)-(b.order||0);   // custom / as added
  }
}
function projectCardHTML(p){
  const steps=stepsFor(p.id);
  const done=steps.filter(s=>s.done).length;
  const pct = steps.length ? Math.round(done/steps.length*100) : 0;
  const unscheduled = steps.some(s=>!s.done && !s.schedISO);
  return `<div class="proj" data-id="${p.id}">
    <div class="projhd">
      <span class="ptitle" data-act="editproj">${esc(p.title||"Untitled project")}</span>
      <button class="who ${normWho(p.who)}" data-act="editproj">${whoLabel(p.who)}</button>
      <button class="editb" data-act="editproj" aria-label="Edit"><svg width="17" height="17"><use href="#i-edit"/></svg></button>
    </div>
    <div class="pbar"><span style="width:${pct}%"></span></div>
    <div class="pmeta">${done}/${steps.length} done</div>
    <ul class="items">${steps.map(stepRow).join("")||'<li class="emptyhint">No steps yet.</li>'}</ul>
    <div class="projactions">
      <button class="addmini left" data-act="addstep" data-pid="${p.id}"><svg><use href="#i-plus"/></svg>Add step</button>
      ${unscheduled?`<button class="addmini" data-act="autosched" data-pid="${p.id}"><svg><use href="#i-clock"/></svg>Auto-schedule</button>`:""}
    </div>
  </div>`;
}
function renderProjects(){
  const projs=projectsAll().slice().sort(projectCompare(projSort));
  const cnt=document.getElementById("projCount");
  if(cnt) cnt.textContent = projs.length+" project"+(projs.length===1?"":"s");
  const sel=document.getElementById("projSort");
  if(sel && sel.value!==projSort) sel.value=projSort;

  let html="", lastWho=null;
  projs.forEach(p=>{
    if(projSort==="who" && p.who!==lastWho){ html+=`<div class="grp">${whoLabel(p.who)}</div>`; lastWho=p.who; }
    html+=projectCardHTML(p);
  });
  if(!projs.length) html = `<div class="emptybig"><svg width="34" height="34"><use href="#i-folder"/></svg><p>No projects yet.<br>Add one to track a multi-step job like the stairs.</p></div>`;
  html += `<button class="bigadd" data-act="addproj"><svg width="18" height="18"><use href="#i-plus"/></svg> New project</button>`;
  document.getElementById("projectsBody").innerHTML = html;
}
function stepRow(s){
  const p=projectOf(s);
  const who=normWho(s.who||(p?p.who:"both")||"both");
  const sched = s.schedISO ? `<span class="sub"><svg class="tiny"><use href="#i-clock"/></svg> ${fmtDateShort(stepEffectiveISO(s))}${(!s.done&&s.schedISO<todayISO())?" (rolled to today)":""}</span>` : "";
  return `<li><div class="item ${who} ${s.done?'done':''}" data-id="${s.id}">
    <div class="box" data-act="stepcheck"><svg><use href="#i-check"/></svg></div>
    <div class="lab"><span class="txt" data-act="editstep">${esc(s.text)}</span>${sched}</div>
    <button class="who ${who}" data-act="editstep">${whoLabel(who)}</button>
    <button class="editb" data-act="editstep" aria-label="Edit"><svg width="17" height="17"><use href="#i-edit"/></svg></button>
  </div></li>`;
}

function renderNotes(){
  const notes=notesAll();
  let html = notes.map(n=>{
    const mine = n.by===me;
    const seen=noteSeenMap(n), seers=Object.keys(seen);
    const status = mine
      ? (seers.length ? `<span class="seen">Seen by ${seers.map(id=>WHO[id]||"them").join(" & ")}</span>` : `<span class="unseen">Not seen yet</span>`)
      : (seen[me] ? `<span class="seen">Got it</span>` : `<button class="gotit" data-act="ack">Got it</button>`);
    return `<div class="note ${mine?'mine':''}" data-id="${n.id}">
      <div class="nmeta"><span class="nby">${WHO[n.by]||"Someone"}</span> · ${relTime(n.ts)}
        <button class="ndel" data-act="ndel" aria-label="Delete"><svg width="14" height="14"><use href="#i-trash"/></svg></button></div>
      <div class="ntext">${esc(n.text)}</div>
      <div class="nstatus">${status}</div>
    </div>`;
  }).join("");
  if(!notes.length){
    const others=members().filter(m=>m.id!==me);
    html = `<div class="emptybig"><svg width="34" height="34"><use href="#i-note"/></svg><p>No notes yet.<br>Leave one for ${others.length===1?esc(others[0].name):"each other"}.</p></div>`;
  }
  document.getElementById("notesBody").innerHTML = html;
}

/* ------------------------------ Sam view -------------------------- */
function samSetCardHTML(){
  const sets=toySets();
  if(!sets.length){
    return `<div class="card"><div class="ctitle"><svg><use href="#i-rotate"/></svg>Toy boxes</div>
      <p class="emptyhint">No toy boxes yet — add a few and one comes out each day.</p>
      <button class="bigadd" data-act="samadd"><svg width="18" height="18"><use href="#i-plus"/></svg> Add a toy box</button></div>`;
  }
  const allSets = sets.map(s=>`<li><div class="item" data-id="${s.id}">
      <div class="lab"><span class="txt" data-act="samedit" data-id="${s.id}">${esc(s.name||"Untitled box")}</span>
        <span class="sub">${esc(s.items.join(" · "))||"—"}</span></div>
      <button class="editb" data-act="samedit" data-id="${s.id}" aria-label="Edit"><svg width="17" height="17"><use href="#i-edit"/></svg></button>
    </div></li>`).join("");
  return `<div class="card">
    <div class="ctitle"><svg><use href="#i-rotate"/></svg>Toy boxes
      <button class="swapbtn" data-act="samshuffle"><svg><use href="#i-rotate"/></svg>Shuffle</button></div>
    <div class="samcore">A different box comes out each day — see <b>This week's plan</b> below. Shuffle mixes up the week; tap any day to pin its box.</div>
    <div class="samcore">${esc(SAM_CORE)}</div>
    <div class="samcore">${esc(SAM_CRAFT)}</div>
    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px">
      <button class="addmini left" data-act="samadd"><svg><use href="#i-plus"/></svg>Add a box</button>
    </div>
    <div class="grp" style="margin-top:14px">All boxes</div>
    <ul class="items">${allSets}</ul>
  </div>`;
}
function samWeekCardHTML(){
  const wk=curWeekKey();
  const rows=DAY_FULL.map((dn,i)=>{
    const p=samPlan(i);
    const box=samBoxForDay(wk, i);
    const today = isThisWeek() && i===todayMonIndex();
    return `<div class="samday ${today?'today':''}" data-act="samday" data-day="${i}">
      <div class="sd">${DAY_SHORT[i]}</div>
      <div class="sb"><div class="am">${p&&p.am?esc(p.am):'<span class="ph">tap to add</span>'}</div>
        ${p&&p.pm?`<div class="pm">${esc(p.pm)}</div>`:''}
        ${box?`<div class="sambox"><svg><use href="#i-rotate"/></svg>${esc(box.name||"Untitled box")}</div>`:''}</div></div>`;
  }).join("");
  return `<div class="card"><div class="ctitle"><svg><use href="#i-checklist"/></svg>This week's plan</div><div class="samweek">${rows}</div></div>`;
}
function samRhythmCardHTML(){
  return `<div class="card"><div class="ctitle"><svg><use href="#i-clock"/></svg>A gentle daily rhythm</div>
    <ul class="samrhythm">${SAM_RHYTHM.map(r=>`<li><span class="rt">${esc(r[0])}</span><span>${esc(r[1])}</span></li>`).join("")}</ul></div>`;
}
function samMenuCardHTML(){
  return `<div class="card sammenu"><div class="ctitle"><svg><use href="#i-book"/></svg>Ideas to rotate</div>
    ${SAM_MENU.map(m=>`<div class="grp">${esc(m[0])}</div><div class="mline">${esc(m[1])}</div>`).join("")}</div>`;
}
function renderSam(){
  if(!HAS_DOM) return;
  document.getElementById("samBody").innerHTML =
    `<div class="dayhead"><div class="dtitle">${esc(SAM_NAME)}'s week</div></div>`
    + samSetCardHTML() + samWeekCardHTML() + samRhythmCardHTML() + samMenuCardHTML();
}
/* the compact Sam card on the Week view — today's plan + this week's set */
function samMiniHTML(){
  const p=samPlan(selDay);
  const box=samBoxForDay(curWeekKey(), selDay);
  if(!p && !box) return "";
  return `<div class="card samcard" data-act="gosam">
    <div class="ctitle"><svg><use href="#i-child"/></svg>${esc(SAM_NAME)}<span class="apptrep" style="margin-left:auto; text-transform:none; letter-spacing:0">tap for more →</span></div>
    ${p?`<div class="samline"><b>Morning</b>${p.am?esc(p.am):"—"}</div><div class="samline"><b>Afternoon</b>${p.pm?esc(p.pm):"—"}</div>`:""}
    ${box?`<div class="samtoys"><svg><use href="#i-rotate"/></svg>Box out today: <b>${esc(box.name)}</b></div>`:""}
  </div>`;
}

/* ============================== wiring =========================== */
function wireWeek(){
  document.querySelectorAll("#days .daypill").forEach(el=>{
    el.onclick=()=>{ selDay=Number(el.dataset.day); renderWeek();
      el.scrollIntoView({behavior:"smooth", inline:"center", block:"nearest"}); };
  });
  const add=document.getElementById("addBtn"), input=document.getElementById("newText");
  if(add&&input){ add.onclick=()=>addTodo(input.value); input.addEventListener("keydown",e=>{ if(e.key==="Enter") addTodo(input.value); }); }
  wireRolodex();
}
/* the person-card carousel: open on your own card, remember where you
   swiped to across re-renders, keep the dots in step */
function wireRolodex(){
  const ro=document.getElementById("rolodex"); if(!ro) return;
  const slides=[...ro.querySelectorAll(".slide")];
  if(slides.length<2) return;
  let idx=slides.findIndex(s=>s.dataset.mid===rolodexMid);
  if(idx<0) idx=Math.max(0, slides.findIndex(s=>s.dataset.mid===me));
  const left=i=>slides[i].offsetLeft - slides[0].offsetLeft;
  if(idx>0) ro.scrollLeft=left(idx);
  const dots=document.querySelectorAll("#rolodots span");
  const paint=i=>dots.forEach((d,j)=>d.classList.toggle("on", j===i));
  paint(idx);
  ro.addEventListener("scroll", ()=>{
    const step=slides.length>1 ? left(1) : 1;
    const i=Math.max(0, Math.min(slides.length-1, Math.round(ro.scrollLeft/Math.max(1,step))));
    rolodexMid=slides[i].dataset.mid; paint(i);
  }, {passive:true});
}

/* ===================== printable week (blank planner) ============= */
function pItem(text, who){
  const both = who==="both";
  const w = (who && who!=="both" && WHO[who]) ? `<span class="pwho">${WHO[who]}</span>` : "";
  return `<div class="pitem"><span class="pbox"></span><span class="${both?'pboth':''}">${esc(text)}</span> ${w}</div>`;
}
function printWeekHTML(){
  let h = `<h1>Our Week</h1><div class="prange">${esc(fmtRange())}</div>`;
  for(let i=0;i<7;i++){
    const d=dateForDay(i), iso=isoOf(d), wk=weekKeyOf(d);
    const todos=Object.values(items).filter(t=>t.kind==="todo"&&!t._gone&&(t.repeat?t.day===i:(t.weekKey===wk&&t.day===i))).sort(byOrder);
    const sched=Object.values(items).filter(t=>t.kind==="pstep"&&!t._gone&&t.schedISO&&stepEffectiveISO(t)===iso).sort(byOrder);
    const clean=tplList("clean", i);
    const care=careItems(i);
    const appts=apptsForDate(iso);
    h += `<div class="pday"><div class="pdayname">${DAY_FULL[i]}, ${d.toLocaleDateString("en-US",{month:"long",day:"numeric"})}</div>`;
    const shifts=shiftsForDate(iso);
    members().forEach(m=>{
      const nid = m.id==="lindsay" ? "info:"+i+":headline" : "info:"+i+":note:"+m.id;
      const bits=[];
      if(items[nid] && items[nid].text) bits.push(esc(items[nid].text));
      const rv=rowValueFor(m.id, i, iso);
      if(rv) bits.push(noteRowLabelFor(m.id)+": "+esc(rv.text));
      if(bits.length) h += `<div class="pmeta"><b>${m.name}:</b> ${bits.join(" · ")}</div>`;
    });
    if(shifts.length){
      const owners={}; shifts.forEach(s=>{ owners[shiftWho(s)]=1; });
      const named = Object.keys(owners).length>1;   // several people work → say whose is whose
      h += `<div class="pmeta2">Shifts: ${shifts.map(s=>(named?(WHO[shiftWho(s)]||"?")+" ":"")+(s.start?fmtTime(s.start):"TBD")+(s.end?"–"+fmtTime(s.end):"")+(s.label?" "+s.label:"")).join(" · ")}</div>`;
    }
    h += `<div class="pmeta2">Energy: ${esc(energyInfo(i, iso).text)}</div>`;
    if(care.length) h += `<div class="pmeta2">${care.map(c=>esc(c.text)).join(" · ")}</div>`;
    if(appts.length){
      h += `<div class="psec">Appointments</div>`;
      h += appts.map(a=>pItem((a.time?fmtTime(a.time)+" — ":"")+(a.title||"Appointment"), a.who)).join("");
    }
    h += `<div class="psec">To-dos</div>`;
    h += (todos.length||sched.length)
      ? todos.map(t=>pItem(t.text,t.who)).join("") + sched.map(s=>pItem(s.text+" ("+(projectOf(s)?projectOf(s).title:"project")+")", s.who||"")).join("")
      : `<div class="pline">—</div>`;
    h += `<div class="psec">Cleaning</div>`;
    h += clean.length ? clean.map(c=>pItem(c.text,c.who)).join("") : `<div class="pline">—</div>`;
    h += `</div>`;
  }
  h += `<div class="proutine"><div class="pdayname">Every day</div>`;
  h += `<div class="psec">Every morning</div>` + tplList("morning","daily").map(r=>pItem(r.text,r.who)).join("");
  h += `<div class="psec">Every night</div>` + tplList("night","daily").map(r=>pItem(r.text,r.who)).join("");
  h += `<div class="psec">Each day</div>` + tplList("each","daily").map(r=>pItem(r.text,r.who)).join("");
  const mems=members();
  h += `<div class="pfoot">Bold = ${mems.length>2 ? "for everyone" : "needs both "+mems[0].name+" &amp; "+mems[1].name}.</div></div>`;
  return h;
}
function doPrint(){
  if(!HAS_DOM) return;
  document.getElementById("printSheet").innerHTML = printWeekHTML();
  window.print();
}

if(HAS_DOM){
  /* tabs */
  document.getElementById("tabs").addEventListener("click", e=>{
    const b=e.target.closest("button[data-view]"); if(!b) return;
    view=b.dataset.view; render();
  });

  /* week view delegation */
  document.getElementById("day").addEventListener("click", e=>{
    const el=e.target.closest("[data-act]"); if(!el) return;
    const act=el.dataset.act;
    if(act==="gosam"){ view="sam"; render(); return; }
    if(act==="addtpl"){ const sc=el.dataset.scope; addTpl(el.dataset.sec, sc==="daily"?"daily":Number(sc), el.dataset.check==="1"); return; }
    if(act==="addcare"){ addCare(Number(el.dataset.scope), el.dataset.mid); return; }
    if(act==="addappt"){ addAppt(); return; }
    if(act==="addshift"){ addShift(el.dataset.mid); return; }
    if(act==="dayrules"){ openPersonSheet(el.dataset.mid); return; }
    if(act==="editnote"){
      // a person's day-note: create the doc on first tap, then edit as usual
      const nid=el.dataset.noteid;
      const ex=items[nid];
      if(!ex || ex._gone){
        // info:<weekday>:headline | info:<weekday>:furniture[:<memberId>] | info:<weekday>:note:<memberId>
        const parts=nid.split(":");
        const field = (parts[2]==="headline"||parts[2]==="furniture") ? parts[2] : "note";
        // start the row's editor from today's rule text, so tweaking
        // just-this-day is one edit; cancelling falls back to the rule
        let prefill="";
        if(field==="furniture"){
          const rv=rowValueFor(parts[3]||"lindsay", Number(parts[1]), selDayISO());
          if(rv) prefill=rv.text;
        }
        put({ id:nid, kind:"info", weekday:Number(parts[1]), field, mid:parts[3]||null, text:prefill });
        openEditor(nid, true);
      } else openEditor(nid);
      return;
    }
    const row=el.closest("[data-id]"); if(!row) return;
    const id=row.dataset.id;
    if(act==="tplcheck"){ toggleTpl(id); row.classList.toggle("done"); refreshProgress(); }
    else if(act==="todocheck"){ toggleTodo(id); row.classList.toggle("done"); refreshProgress(); }
    else if(act==="stepcheck"){ toggleStep(id); render(); }
    else if(act==="apptcheck"){ toggleAppt(id, selDayISO()); render(); }
    else if(act==="edititem" || act==="editbtn"){ openEditor(id); }
    else if(act==="editstep" || act==="editappt" || act==="editshift"){ openEditor(id); }
  });

  /* master list delegation */
  document.getElementById("listBody").addEventListener("click", e=>{
    const el=e.target.closest("[data-act]"); if(!el) return;
    if(el.dataset.act==="planweek"){
      const pending = masterTodos().filter(t=>!t.done).length
        + Object.values(items).filter(t=>t.kind==="pstep"&&!t._gone&&!t.done&&!t.schedISO).length;
      if(!pending){ showToast("Nothing left to schedule"); return; }
      if(!confirm("Spread your "+pending+" unscheduled task"+(pending===1?"":"s")+" across the coming days? (Already-dated items are left alone.)")) return;
      const n=planWeek(); view="week"; render();
      showToast("Planned "+n+" onto your week");
      return;
    }
    if(el.dataset.act==="unplanweek"){
      const cnt=autoPlannedItems().length;
      if(!cnt){ showToast("Nothing to un-plan"); return; }
      if(!confirm("Move the "+cnt+" auto-scheduled item"+(cnt===1?"":"s")+" back to the List / undated? (Anything you dated yourself stays put.)")) return;
      const n=unplanWeek(); render();
      showToast("Moved "+n+" back");
      return;
    }
    const row=el.closest("[data-id]"); if(!row) return;
    const id=row.dataset.id, act=el.dataset.act;
    if(act==="shopopen"){ openKitchenAt(row.dataset.store||""); return; }
    if(act==="shopcheck"){ markShopRunBought(row.dataset.store||""); return; }
    if(act==="todoup"){ moveMasterTodo(id,-1); return; }
    if(act==="tododown"){ moveMasterTodo(id,1); return; }
    if(act==="todocheck"){ toggleTodo(id); render(); }
    else if(act==="edititem" || act==="editbtn"){ openEditor(id); }
  });

  /* projects view delegation */
  document.getElementById("projectsBody").addEventListener("click", e=>{
    const el=e.target.closest("[data-act]"); if(!el) return;
    const act=el.dataset.act;
    if(act==="addproj"){ addProject(); return; }
    if(act==="addstep"){ addStep(el.dataset.pid); return; }
    if(act==="autosched"){ const n=autoScheduleProject(el.dataset.pid); showToast(n?("Scheduled "+n+" step"+(n===1?"":"s")):"No steps to schedule"); render(); return; }
    const row=el.closest("[data-id]"); if(!row) return;
    const id=row.dataset.id;
    if(act==="stepcheck"){ toggleStep(id); render(); }
    else if(act==="editstep"){ openEditor(id); }
    else if(act==="editproj"){ openEditor(id); }
  });

  /* notes view delegation */
  document.getElementById("notesBody").addEventListener("click", e=>{
    const el=e.target.closest("[data-act]"); if(!el) return;
    const row=el.closest("[data-id]"); if(!row) return;
    const id=row.dataset.id;
    if(el.dataset.act==="ack") ackNote(id);
    else if(el.dataset.act==="ndel") delNote(id);
  });
  document.getElementById("notePost").onclick=()=>{ const i=document.getElementById("noteText"); addNote(i.value); i.value=""; };
  document.getElementById("noteText").addEventListener("keydown",e=>{ if(e.key==="Enter"){ const i=e.target; addNote(i.value); i.value=""; } });

  /* projects sort */
  const projSortSel=document.getElementById("projSort");
  if(projSortSel){
    projSortSel.value=projSort;
    projSortSel.addEventListener("change", e=>{ projSort=e.target.value; localStorage.setItem("ow-projsort", projSort); renderProjects(); });
  }

  /* week nav */
  document.getElementById("prev").onclick=()=>{ currentMonday.setDate(currentMonday.getDate()-7); currentMonday=new Date(currentMonday); renderWeek(); };
  document.getElementById("next").onclick=()=>{ currentMonday.setDate(currentMonday.getDate()+7); currentMonday=new Date(currentMonday); renderWeek(); };

  /* toast undo */
  document.getElementById("toastUndo").onclick=()=>{
    if(lastDeleted && lastDeleted.shopIds){ const ids=lastDeleted.shopIds; lastDeleted=null; undoShopRun(ids); }
    else if(lastDeleted){
      if(lastDeleted.seeded){ const t=items[lastDeleted.id]||lastDeleted.doc; t._gone=false; t.done=false; put(t); }
      else put(lastDeleted.doc);
      lastDeleted=null; render();
    }
    document.getElementById("toast").classList.remove("show");
  };

  /* editor wiring */
  document.getElementById("edWhoBtns").addEventListener("click", e=>{
    const b=e.target.closest("[data-who]"); if(!b) return;
    edWho=b.dataset.who; updateEdWho();
  });
  document.getElementById("edIconBtn").onclick=()=>{ edIcon=CARE_ICONS[(CARE_ICONS.indexOf(edIcon)+1)%CARE_ICONS.length]; updateEdIcon(); };
  document.getElementById("edDateClear").onclick=()=>{ document.getElementById("edDate").value=""; };
  document.getElementById("edTimeClear").onclick=()=>{ document.getElementById("edTime").value=""; };
  document.getElementById("edEndClear").onclick=()=>{ document.getElementById("edEnd").value=""; };
  document.getElementById("edSplitToggle").onclick=toggleSplit;
  document.getElementById("edSave").onclick=saveEditor;
  document.getElementById("edSkipWeek").onclick=()=>{
    if(editingId) toggleShiftSkip(editingId);
    editingFresh=false; editingId=null; closeEditorRaw(); render();
  };
  document.getElementById("edDelete").onclick=deleteFromEditor;
  document.getElementById("edCancel").onclick=closeEditor;
  document.getElementById("edText").addEventListener("keydown",e=>{ if(e.key==="Enter"&&!splitMode) saveEditor(); });
  document.getElementById("edText2").addEventListener("keydown",e=>{ if(e.key==="Enter") saveEditor(); });

  /* identity pickers */
  function paintIdPick(container, val){
    document.querySelectorAll(container+" [data-id]").forEach(b=> b.classList.toggle("on", b.dataset.id===val));
  }
  document.getElementById("welcomeId").addEventListener("click", e=>{
    const b=e.target.closest("[data-idx]"); if(!b) return;
    welcomeId=b.dataset.idx; paintWelcomeNames();
  });
  /* the welcome card grows one name box per person (2 to start, up to 6);
     the who-am-I buttons mirror whatever names are being typed */
  function welcomeNameInputs(){ return Array.prototype.slice.call(document.querySelectorAll("#welcomeNames input")); }
  function addWelcomeName(){
    const wrap=document.getElementById("welcomeNames");
    const n=welcomeNameInputs().length; if(n>=MAX_MEMBERS) return;
    const inp=document.createElement("input");
    inp.type="text"; inp.placeholder="Person "+(n+1); inp.autocomplete="off";
    inp.addEventListener("input", paintWelcomeNames);
    wrap.appendChild(inp);
    paintWelcomeNames();
    if(n>=2) inp.focus();
  }
  function paintWelcomeNames(){
    const names=welcomeNameInputs().map((el,i)=>cleanName(el.value)||("Person "+(i+1)));
    const idp=document.getElementById("welcomeId");
    idp.querySelectorAll("button").forEach(b=>b.remove());
    names.forEach((nm,i)=>{
      const b=document.createElement("button");
      b.dataset.idx=String(i); b.textContent=nm;
      b.classList.toggle("on", welcomeId===String(i));
      idp.appendChild(b);
    });
    const addBtn=document.getElementById("welcomeAddPerson");
    if(addBtn) addBtn.style.display = names.length>=MAX_MEMBERS ? "none" : "";
  }
  document.getElementById("setIdRow").addEventListener("click", e=>{
    const b=e.target.closest("[data-id]"); if(!b) return;
    me=b.dataset.id; localStorage.setItem("ow-me", me); paintIdPick("#setIdRow", me);
  });

  /* ---- person sheet: all their shifts + the day rules ---- */
  const overlayPerson=document.getElementById("personSheet");
  let personMid=null;
  function psShiftRow(s){
    const t=(s.start?fmtTime(s.start):"time TBD")+(s.end?"–"+fmtTime(s.end):"");
    const when=s.repeat ? "Every "+DAY_SHORT[weekdayOf(s.date)] : fmtDateShort(s.date);
    return `<button class="srow" data-shift="${s.id}"><b>${when}</b>&nbsp;· ${esc(t)}${s.label?' <span class="shiftlabel">'+esc(s.label)+'</span>':''}<span class="sedit">edit</span></button>`;
  }
  /* the plain-words picture of what the numbers do — re-drawn live as
     the fields above it are typed in */
  function paintPsHow(){
    const F=parseFloat(document.getElementById("psFree").value)||4;
    const LD=parseFloat(document.getElementById("psLong").value)||LONG_SHIFT_H;
    const lbl=cleanName(document.getElementById("psLabel").value)||noteRowLabel();
    document.getElementById("psHow").innerHTML =
      '<div class="hrow"><b>Free day</b><span>'+esc(lbl)+': ~'+F+' hrs</span></div>'+
      '<div class="hrow"><b>Short shift (under 5 h)</b><span>~'+Math.max(1,Math.round(F/2))+' hrs</span></div>'+
      '<div class="hrow"><b>Full day</b><span>~1 hr in the evening</span></div>'+
      '<div class="hrow"><b>Heavy day ('+LD+' h+ of shifts)</b><span>Rest · family sees "low energy"</span></div>'+
      '<div class="hrow"><b>Night shift</b><span>Rest before work · next day recovers</span></div>'+
      '<div class="hrow"><b>Early start next day (before 8 am)</b><span>heads-up the evening before</span></div>';
  }
  function openPersonSheet(mid){
    personMid=mid;
    const m=members().find(x=>x.id===mid) || {name:"?", color:0};
    const nm=document.getElementById("psName");
    nm.textContent=m.name; nm.style.color=MEMBER_COLORS[m.color][0];
    const all=Object.values(items).filter(t=>t.kind==="shift"&&!t._gone&&shiftWho(t)===mid);
    const weekly=all.filter(s=>s.repeat).sort((a,b)=>(weekdayOf(a.date)-weekdayOf(b.date))||String(a.start||"").localeCompare(String(b.start||"")));
    const today=todayISO();
    const oneoffs=all.filter(s=>!s.repeat&&s.date>=today).sort((a,b)=>String(a.date).localeCompare(String(b.date))).slice(0,12);
    document.getElementById("psShifts").innerHTML =
      (weekly.length?'<div class="psgrp">Every week</div>'+weekly.map(psShiftRow).join(""):'<div class="pshint">No weekly shifts yet — add one and tick "Repeats weekly".</div>')+
      (oneoffs.length?'<div class="psgrp">Coming up (one-offs)</div>'+oneoffs.map(psShiftRow).join(""):"");
    document.getElementById("psScanShift").style.display = AI_ENABLED ? "" : "none";
    const r=rulesDoc(mid)||{};
    const lbl=document.getElementById("psLabel");
    lbl.value=r.rowLabel||""; lbl.placeholder=noteRowLabel()+", Study, Notes…";
    const F=(typeof r.freeHours==="number" && r.freeHours>0) ? r.freeHours : "";
    const fEl=document.getElementById("psFree");
    fEl.value=F; fEl.placeholder="4";
    const LD=(typeof r.longDay==="number" && r.longDay>0) ? r.longDay : "";
    const lEl=document.getElementById("psLong");
    lEl.value=LD; lEl.placeholder=String(LONG_SHIFT_H);
    ["night","recovery","day","free"].forEach(k=>{ document.getElementById("psR_"+k).value=r[k]||""; });
    // the placeholders ARE the calculation — the behind-the-scenes view
    const Fv=F||4, LDv=LD||LONG_SHIFT_H;
    document.getElementById("psR_night").placeholder="auto: Rest before work";
    document.getElementById("psR_recovery").placeholder="auto: Rest — recovery";
    document.getElementById("psR_day").placeholder="auto: ~"+Math.max(1,Math.round(Fv/2))+" hrs short · ~1 hr full · rest "+LDv+"+";
    document.getElementById("psR_free").placeholder="auto: ~"+Fv+" hrs";
    paintPsHow();
    // wording overrides stay tucked away unless they're in use
    const hasWording=["night","recovery","day","free"].some(k=>(r[k]||"")!=="");
    document.getElementById("psWordWrap").style.display = hasWording ? "" : "none";
    document.getElementById("psWordToggle").style.display = hasWording ? "none" : "";
    overlayPerson.classList.add("show");
  }
  document.getElementById("psShifts").addEventListener("click", e=>{
    const b=e.target.closest("[data-shift]"); if(!b) return;
    overlayPerson.classList.remove("show");
    openEditor(b.dataset.shift);
  });
  document.getElementById("psAddShift").onclick=()=>{ overlayPerson.classList.remove("show"); addShift(personMid); };
  document.getElementById("psScanShift").onclick=()=>document.getElementById("psScanFile").click();
  document.getElementById("psScanFile").addEventListener("change", e=>{
    const f=e.target.files[0]; e.target.value=""; if(!f) return;
    const mid=personMid;
    overlayPerson.classList.remove("show");
    scanSchedule(f, mid);
  });
  document.getElementById("scanReviewAdd").onclick=addScannedShifts;
  document.getElementById("scanReviewCancel").onclick=()=>{ document.getElementById("scanReview").classList.remove("show"); scanShifts=[]; };
  document.getElementById("psWordToggle").onclick=()=>{
    document.getElementById("psWordWrap").style.display="";
    document.getElementById("psWordToggle").style.display="none";
  };
  ["psFree","psLong","psLabel"].forEach(id=> document.getElementById(id).addEventListener("input", paintPsHow));
  document.getElementById("psSave").onclick=()=>{
    if(!personMid) return;
    const val=id=>document.getElementById(id).value.trim().slice(0,80);
    const doc=Object.assign({}, rulesDoc(personMid)||{}, {
      id:"rules:"+personMid, kind:"rules", mid:personMid,
      rowLabel: cleanName(document.getElementById("psLabel").value),
      night: val("psR_night"), recovery: val("psR_recovery"),
      day: val("psR_day"), free: val("psR_free"),
    });
    const fh=parseFloat(document.getElementById("psFree").value);
    if(fh>0) doc.freeHours=fh; else delete doc.freeHours;
    const ld=parseFloat(document.getElementById("psLong").value);
    if(ld>0) doc.longDay=ld; else delete doc.longDay;
    put(doc);
    overlayPerson.classList.remove("show"); render();
  };
  document.getElementById("psClose").onclick=()=>overlayPerson.classList.remove("show");

  /* ---- Sam tab: swap / add / edit a set, tap a day to edit it ---- */
  document.getElementById("viewSam").addEventListener("click", e=>{
    const el=e.target.closest("[data-act]"); if(!el) return;
    const act=el.dataset.act;
    if(act==="samshuffle"){ shuffleSamBoxes(); return; }
    if(act==="samadd"){ addToySet(); return; }
    if(act==="samedit"){ openSamSet(el.dataset.id); return; }
    if(act==="samday"){ openSamDay(el.dataset.day); return; }
  });
  document.getElementById("samSetSave").onclick=()=>{
    if(!samEditId) return;
    saveToySet(samEditId, document.getElementById("samSetName").value, document.getElementById("samSetItems").value);
    samEditId=null; samEditFresh=false;
    document.getElementById("samSetSheet").classList.remove("show"); render();
  };
  document.getElementById("samSetDelete").onclick=()=>{
    if(samEditId && confirm("Delete this toy set? The weekly rotation will use whatever sets remain.")) delToySet(samEditId);
    samEditId=null; samEditFresh=false;
    document.getElementById("samSetSheet").classList.remove("show"); render();
  };
  document.getElementById("samSetClose").onclick=()=>{
    if(samEditFresh && samEditId){ const t=items[samEditId]; if(t && !t.name && !(t.items&&t.items.length)) delToySet(samEditId); }
    samEditId=null; samEditFresh=false;
    document.getElementById("samSetSheet").classList.remove("show"); render();
  };
  document.getElementById("samSetName").addEventListener("keydown",e=>{ if(e.key==="Enter") document.getElementById("samSetItems").focus(); });
  document.getElementById("samDaySave").onclick=()=>{
    if(samDayIdx==null) return;
    saveSamDay(samDayIdx, document.getElementById("samDayAM").value, document.getElementById("samDayPM").value);
    if(samDayBoxSel && samDayBoxSel!==samDayBoxOpen) setSamBoxForDay(samDayIdx, samDayBoxSel);
    samDayIdx=samDayBoxSel=samDayBoxOpen=null;
    document.getElementById("samDaySheet").classList.remove("show"); render();
  };
  document.getElementById("samDayClose").onclick=()=>{ samDayIdx=samDayBoxSel=samDayBoxOpen=null; document.getElementById("samDaySheet").classList.remove("show"); };
  document.getElementById("samDayAM").addEventListener("keydown",e=>{ if(e.key==="Enter") document.getElementById("samDayPM").focus(); });
  document.getElementById("samDayPM").addEventListener("keydown",e=>{ if(e.key==="Enter") document.getElementById("samDaySave").click(); });

  /* settings + welcome */
  const overlaySettings=document.getElementById("settings");
  const overlayWelcome=document.getElementById("welcome");
  let setPeopleDraft=[];   // working copy of the people list while settings is open
  function nextFreeColor(){
    const used=setPeopleDraft.map(m=>m.color);
    for(let i=0;i<MEMBER_COLORS.length;i++) if(used.indexOf(i)<0) return i;
    return setPeopleDraft.length % MEMBER_COLORS.length;
  }
  function paintSetPeople(){
    const wrap=document.getElementById("setPeople"); if(!wrap) return;
    wrap.innerHTML = setPeopleDraft.map((m,i)=>
      '<div class="prow" data-i="'+i+'">'+
        '<button class="pdot" data-act="pcolor" title="Tap to change colour" style="background:'+MEMBER_COLORS[m.color][0]+'"></button>'+
        '<input type="text" value="'+esc(m.name)+'" placeholder="Name" autocomplete="off" />'+
        (setPeopleDraft.length>2 ? '<button class="pdel" data-act="pdel" aria-label="Remove">✕</button>' : '')+
      '</div>').join("");
    const addBtn=document.getElementById("setAddPerson");
    if(addBtn) addBtn.style.display = setPeopleDraft.length>=MAX_MEMBERS ? "none" : "";
  }
  function syncDraftNames(){
    document.querySelectorAll("#setPeople .prow").forEach(row=>{
      const i=Number(row.dataset.i);
      const inp=row.querySelector("input");
      if(setPeopleDraft[i] && inp) setPeopleDraft[i].name=cleanName(inp.value);
    });
  }
  document.getElementById("setPeople").addEventListener("click", e=>{
    const b=e.target.closest("[data-act]"); if(!b) return;
    const row=b.closest(".prow"); if(!row) return;
    const i=Number(row.dataset.i);
    syncDraftNames();
    if(b.dataset.act==="pcolor"){
      setPeopleDraft[i].color=(setPeopleDraft[i].color+1)%MEMBER_COLORS.length;
      paintSetPeople();
    } else if(b.dataset.act==="pdel"){
      if(setPeopleDraft.length<=2) return;
      const m=setPeopleDraft[i];
      if(m.id && !confirm("Remove "+(m.name||"this person")+"? Their tasks move to shared, and their shifts are removed. (Takes effect when you press Save.)")) return;
      setPeopleDraft.splice(i,1);
      paintSetPeople();
    }
  });
  document.getElementById("setAddPerson").onclick=()=>{
    if(setPeopleDraft.length>=MAX_MEMBERS) return;
    syncDraftNames();
    setPeopleDraft.push({ id:null, name:"", color:nextFreeColor() });
    paintSetPeople();
    const rows=document.querySelectorAll("#setPeople .prow input");
    if(rows.length) rows[rows.length-1].focus();
  };
  function openSettings(){
    document.getElementById("setCode").value=household;
    setPeopleDraft = members().map(m=>({ id:m.id, name:m.name, color:m.color }));
    paintSetPeople();
    // starter to-dos belong to the original household only
    document.getElementById("setReseed").style.display = namesDoc() ? "none" : "";
    paintIdPick("#setIdRow", me);
    const st=document.getElementById("setStatus");
    const dot='<svg width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="currentColor"/></svg>';
    if(CONFIGURED){ st.innerHTML=dot+" Live sync is ON"; st.className="statusline synced"; }
    else { st.innerHTML=dot+" This device only — sync keys not added yet"; st.className="statusline local"; }
    document.getElementById("setMeta").innerHTML=CONFIGURED
      ? "Everyone using this code shares one live plan. Changing the code switches to a different plan."
      : "To sync across phones, add your Firebase keys in <code>app.js</code> — see <code>SETUP-GUIDE.md</code>.";
    paintReminders();
    overlaySettings.classList.add("show");
  }
  async function paintReminders(){
    const st=document.getElementById("remindStatus"), btn=document.getElementById("remindBtn");
    const dot='<svg width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="currentColor"/></svg>';
    const s=await reminderState();
    const map={
      on:           [dot+" Reminders are ON for this phone", "synced", "Turn off"],
      off:          [dot+" Reminders are off on this phone", "local", "Turn on reminders"],
      denied:       [dot+" Notifications are blocked in your phone settings", "local", "How to fix"],
      "needs-sync": [dot+" Turn on live sync first (Option 2 in the setup guide)", "local", null],
      "needs-keys": [dot+" Reminders aren't set up yet — see REMINDERS-SETUP.md", "local", null],
      unsupported:  [dot+" Add the app to your Home Screen first, then reminders can turn on", "local", null],
    };
    const row=map[s]||map.off;
    st.innerHTML=row[0]; st.className="statusline "+row[1];
    if(row[2]){ btn.style.display=""; btn.textContent=row[2]; } else { btn.style.display="none"; }
    btn.dataset.state=s;
  }
  document.getElementById("remindBtn").onclick=async ()=>{
    const s=document.getElementById("remindBtn").dataset.state;
    if(s==="on"){ await disableReminders(); }
    else if(s==="denied"){ alert("Notifications are blocked for the app. On iPhone: Settings → Notifications → Our Week → allow. (Or delete the Home Screen app and re-add it, then turn reminders on again.)"); }
    else { const r=await enableReminders(); if(r==="error") alert("Couldn't turn on reminders — check REMINDERS-SETUP.md is finished."); }
    await paintReminders();
  };
  document.getElementById("gear").onclick=openSettings;
  document.getElementById("printBtn").onclick=doPrint;
  document.getElementById("setClose").onclick=()=>overlaySettings.classList.remove("show");
  document.getElementById("setSave").onclick=async ()=>{
    // Save the people list — renames, colours, added or removed people.
    syncDraftNames();
    const list=setPeopleDraft.filter(m=>m.id || m.name);   // an empty brand-new row just goes away
    if(list.filter(m=>m.name).length<2){ alert("Keep at least two named people."); return; }
    list.forEach((m,i)=>{ if(!m.name) m.name="Person "+(i+1); });
    const usedIds={}; list.forEach(m=>{ if(m.id) usedIds[m.id]=1; });
    list.forEach(m=>{ if(!m.id){ let id; do{ id="p"+Math.random().toString(36).slice(2,7); }while(usedIds[id]); usedIds[id]=1; m.id=id; } });
    const plain=list.map(m=>({id:m.id, name:m.name, color:m.color}));
    const removed=members().map(m=>m.id).filter(id=>!usedIds[id]);
    if(JSON.stringify(plain)!==JSON.stringify(members().map(m=>({id:m.id,name:m.name,color:m.color})))){
      // a removed person's tasks become shared; their shifts go away
      removed.forEach(id=>{
        Object.values(items).forEach(t=>{
          if(!t || t._gone) return;
          if(t.kind==="shift" && shiftWho(t)===id) drop(t.id);
          else if(t.who===id){ t.who="both"; put(t); }
        });
      });
      put({ id:"meta:members", kind:"members", list:plain });
      // mirror the first two names into meta:names so a phone still on the
      // old app version keeps showing the right names (noteLabel preserved)
      put(Object.assign({}, namesDoc()||{}, { id:"meta:names", kind:"names",
          ben:plain[0].name, lindsay:(plain[1]||{}).name||"Person 2" }));
      if(removed.indexOf(me)>=0){ me=plain[0].id; localStorage.setItem("ow-me", me); }
      applyNames();
    }
    const v=document.getElementById("setCode").value.trim(); if(!v){ overlaySettings.classList.remove("show"); render(); return; }
    // Changing to a new code? Keep a copy of the plan so it can move along.
    const prevCode=household;
    const prev = (prevCode && v!==prevCode) ? Object.assign({}, items) : null;
    household=v; localStorage.setItem("ow-household",household);
    overlaySettings.classList.remove("show"); connect();
    if(prev && Object.keys(prev).length &&
       confirm("Bring your plan's data over to this new code? (OK = everything moves with you. Do this on each phone — it's safe to repeat.)")){
      Object.values(prev).forEach(d=>put(d));
      if((await reminderState())==="on") enableReminders();   // re-point this phone's reminders
      showToast("Moved your plan to the new code");
      render();
    } else if(prev && (await reminderState())==="on"){
      enableReminders();   // even without moving data, reminders follow the code
    }
  };
  document.getElementById("setShareCode").onclick=async ()=>{
    const msg="Join our family plan on Our Week!\nCode: "+household+"\nOpen "+location.href.split(/[?#]/)[0]+" , tap “Join my family” and type the code exactly.";
    try{
      if(navigator.share){ await navigator.share({ text: msg }); return; }
      await navigator.clipboard.writeText(msg);
      showToast("Invite copied — paste it to your family");
    }catch(e){ /* share sheet closed — nothing to do */ }
  };
  document.getElementById("setReseed").onclick=()=>{
    if(confirm("Re-add this week's starter to-dos? (Your own added items stay.)")){
      seedTodosIfNeeded(true); overlaySettings.classList.remove("show"); render();
    }
  };
  /* backup: the whole household as one file */
  document.getElementById("setBackup").onclick=()=>{
    const blob=new Blob([JSON.stringify({ app:"our-week", exportedAt:new Date().toISOString(), items }, null, 1)], {type:"application/json"});
    const a=document.createElement("a");
    a.href=URL.createObjectURL(blob);
    a.download="our-week-backup-"+todayISO()+".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href), 5000);
    showToast("Backup downloaded");
  };
  /* import: a task dump (DUMP-IMPORT.md) or a full backup file */
  document.getElementById("setImport").onclick=()=>document.getElementById("importFile").click();
  document.getElementById("importFile").addEventListener("change", e=>{
    const f=e.target.files[0]; e.target.value=""; if(!f) return;
    const r=new FileReader();
    r.onload=()=>{
      let parsed;
      try{ parsed=JSON.parse(r.result); }
      catch(err){ alert("Couldn't read that file — expected a JSON list of tasks (see DUMP-IMPORT.md) or an Our Week backup."); return; }
      if(parsed && !Array.isArray(parsed) && parsed.items){
        const count=Object.keys(parsed.items).length;
        if(!confirm("This looks like a full backup ("+count+" items). Restore it into this household? Items with the same ids are overwritten; everything else stays.")) return;
        const n=restoreBackup(parsed);
        if(n<0){ alert("Couldn't read that backup."); return; }
        overlaySettings.classList.remove("show"); render();
        showToast("Restored "+n+" item"+(n===1?"":"s"));
        return;
      }
      const n=importMany(parsed);
      overlaySettings.classList.remove("show");
      view="list"; render();
      showToast("Imported "+n+" task"+(n===1?"":"s"));
    };
    r.readAsText(f);
  });
  /* welcome mode: start fresh, or join a family that already exists */
  let joinMode=false;
  document.getElementById("welcomeMode").addEventListener("click", e=>{
    const b=e.target.closest("[data-mode]"); if(!b) return;
    joinMode = b.dataset.mode==="join";
    document.querySelectorAll("#welcomeMode button").forEach(x=>x.classList.toggle("on", x===b));
    show("welcomeNewFields", !joinMode);
    show("welcomeNewCopy", !joinMode);
    show("welcomeJoinCopy", joinMode);
    document.getElementById("welcomeStart").textContent = joinMode ? "Join" : "Start";
    if(joinMode) document.getElementById("welcomeCode").value="";   // they'll type the real one
  });
  /* joining: pick who you are, or step back out */
  document.getElementById("joinPickRow").addEventListener("click", e=>{
    const b=e.target.closest("[data-id]"); if(!b) return;
    me=b.dataset.id; localStorage.setItem("ow-me", me);
    localStorage.removeItem("ow-pending-join");
    document.getElementById("joinPick").classList.remove("show");
    render(); showToast("You're in — welcome!");
  });
  document.getElementById("joinBack").onclick=()=>{
    localStorage.removeItem("ow-pending-join");
    household=""; localStorage.removeItem("ow-household");
    location.reload();
  };
  document.getElementById("welcomeStart").onclick=()=>{
    const v=document.getElementById("welcomeCode").value.trim();
    if(!v){ document.getElementById("welcomeCode").focus(); return; }
    if(joinMode){
      household=v; localStorage.setItem("ow-household", household);
      localStorage.setItem("ow-pending-join","1");
      overlayWelcome.classList.remove("show");
      connect();
      return;
    }
    const inputs=welcomeNameInputs();
    const raw=inputs.map(el=>cleanName(el.value));
    if(!raw[0]){ inputs[0].focus(); return; }
    if(!raw[1]){ inputs[1].focus(); return; }
    // an extra box added by mistake and left blank just gets skipped
    const names=[], mapIdx=[];
    raw.forEach((n,i)=>{ if(n){ mapIdx[i]=names.length; names.push(n); } else mapIdx[i]=-1; });
    const picked = welcomeId==="" ? -1 : mapIdx[Number(welcomeId)];
    if(picked==null || picked<0){ document.getElementById("welcomeId").classList.add("shake"); setTimeout(()=>document.getElementById("welcomeId").classList.remove("shake"),400); return; }
    household=v; me=memberIdFor(picked);
    localStorage.setItem("ow-household",household); localStorage.setItem("ow-me", me);
    // names + picked identity travel to the first look at this household;
    // they only take effect if the code turns out to be brand new
    localStorage.setItem("ow-pending-setup", JSON.stringify({ people:names, picked:names[picked] }));
    overlayWelcome.classList.remove("show"); connect();
  };

  /* boot */
  if(pendingJoin() && household){
    // mid-join (e.g. the app reloaded): reconnect and the picker returns
    connect();
  } else if(!household || !me){
    localStorage.removeItem("ow-pending-join");
    document.getElementById("welcomeCode").value = household || "our-home-"+Math.random().toString(36).slice(2,8);
    welcomeId = "";
    addWelcomeName(); addWelcomeName();
    document.getElementById("welcomeAddPerson").onclick=addWelcomeName;
    // NOTE: no seeding before a code is chosen — the backdrop behind the
    // welcome card stays generic, so the public URL shows no family's plan.
    loadLocal(); render();
    overlayWelcome.classList.add("show");
  } else {
    connect();
  }

  if("serviceWorker" in navigator && location.protocol.indexOf("http")===0){
    navigator.serviceWorker.register("service-worker.js").catch(()=>{});
  }
}

function showToast(msg, ms){
  if(!HAS_DOM) return;
  const toast=document.getElementById("toast");
  document.getElementById("toastMsg").textContent=msg;
  document.getElementById("toastUndo").style.display = lastDeleted ? "" : "none";
  toast.classList.add("show");
  clearTimeout(undoTimer);
  undoTimer=setTimeout(()=>{ toast.classList.remove("show"); lastDeleted=null; },ms||5000);
}

/* ===================== node self-test (no DOM) ==================== */
if(!HAS_DOM){
  household="testcode"; me="ben"; items={};
  seedTodosIfNeeded(); seedTemplateIfNeeded();
  const all=()=>Object.values(items);
  console.log("info:", all().filter(t=>t.kind==="info").length, "(21)",
              "| clean:", all().filter(t=>t.kind==="tpl"&&t.sec==="clean").length, "(7)",
              "| routine:", all().filter(t=>t.kind==="tpl"&&["morning","night","each"].includes(t.sec)).length, "(14)");

  /* notes */
  me="ben"; addNote("Grabbed the mail");
  let note=notesAll()[0];
  console.log("note by ben, unseen → unread for lindsay:", (function(){ me="lindsay"; const u=unreadCount(); me="ben"; return u; })()===1);
  me="lindsay"; ackNote(note.id); me="ben";
  console.log("after ack, unread:", unreadCount(), "(0)", "| seenBy set:", !!items[note.id].seenBy);

  /* projects + scheduled step (dates relative to today so it never goes stale) */
  const futSat=(()=>{ const d=new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate() + (5-((d.getDay()+6)%7)) + 14); return d; })(); // a Saturday ~2 weeks out
  const futISO=isoOf(futSat);
  const proj={id:"proj:test", kind:"project", title:"Stairs", who:"ben", order:0, ts:1000};
  items[proj.id]=proj;
  const sid="pstep:test"; items[sid]={id:sid, kind:"pstep", projectId:proj.id, text:"Prime + paint", done:false, schedISO:futISO, order:0};
  saveLocalSafe();
  console.log("project steps:", stepsFor(proj.id).length, "(1)");
  console.log("shows on its scheduled date:", scheduledStepsFor(futISO).length===1);
  // gentle drift: an old undone step shows on today
  items["pstep:old"]={id:"pstep:old", kind:"pstep", projectId:proj.id, text:"Old step", done:false, schedISO:"2000-01-01", order:1};
  console.log("old undone step drifts to today:", scheduledStepsFor(todayISO()).some(s=>s.id==="pstep:old"));
  console.log("old step NOT shown on its past date:", scheduledStepsFor("2000-01-01").length===0);
  // done step stays on its date (history), not today
  items[sid].done=true;
  console.log("done step stays on date:", scheduledStepsFor(futISO).length===1);
  // week-view progress includes scheduled steps
  selDay=5; currentMonday=mondayOf(futSat);
  const pr=dayProgress(); console.log("Sat progress total includes sched step:", pr.total>=16, "total", pr.total);
  const ph=printWeekHTML();
  console.log("print: Monday:", ph.includes("Monday"), "| Every day:", ph.includes("Every day"), "| boxes:", ph.includes("pbox"), "| bold-both:", ph.includes("pboth"));
  // appointments
  items["appt:1"]={id:"appt:1",kind:"appt",title:"Dentist",who:"lindsay",date:todayISO(),time:"14:30",repeat:false,remind:"morning",done:false};
  const wd=(new Date(todayISO()+"T00:00:00").getDay()+6)%7;
  items["appt:2"]={id:"appt:2",kind:"appt",title:"Sam gymnastics",who:"both",date:"2026-06-17",time:"10:30",repeat:true,remind:"dayBefore",done:false};
  console.log("appt today shows:", apptsForDate(todayISO()).some(a=>a.id==="appt:1"));
  console.log("weekly appt shows on its weekday:", apptsForDate(isoOf((()=>{const m=mondayOf(new Date());const x=new Date(m);x.setDate(x.getDate()+2);return x;})())).some(a=>a.id==="appt:2"));
  console.log("fmtTime 14:30 →", fmtTime("14:30"), "| blank →", fmtTime(""));
  console.log("comingUp includes today's dentist:", comingUp().some(o=>o.a.id==="appt:1"));
  items["appt:1"].remind="none";
  console.log("remind=none drops from comingUp:", !comingUp().some(o=>o.a.id==="appt:1"));

  /* master list: auto-sorting + dumps */
  console.log("classify rake → yard/ben:", (function(){const c=classify("Rake the lawn"); return c.area==="yard"&&c.who==="ben";})());
  console.log("classify list TVs → selling/lindsay:", (function(){const c=classify("List the TVs"); return c.area==="selling"&&c.who==="lindsay";})());
  console.log("classify paint toenails → personal (not paint):", classify("Paint toenails").area==="personal");
  console.log("classify dresser to shop → shop/both:", (function(){const c=classify("Take the dresser to the shop"); return c.area==="shop"&&c.who==="both";})());
  const mt=importOne({text:"Fabric-clean the ottoman"});
  console.log("dump lands on master list:", mt.weekKey===null && mt.area==="cleaning");
  const st2=importOne({text:"Mow the lawn on Thursday"});
  console.log("'on Thursday' schedules to a day:", !!st2.weekKey && st2.day===3 && st2.text==="Mow the lawn");
  console.log("import file shape works:", importMany([{text:"Water the plants"},"Bottle depot"])===2);
  console.log("dictation splits on commas, keeps 'and':",
    JSON.stringify(splitDictation("buy milk, wash and fold laundry"))==='["buy milk","wash and fold laundry"]');
  console.log("dictation single line stays whole:", splitDictation("clean the garage").length===1);
  console.log("masterTodos groups them:", masterTodos().length>=3);

  /* Johny is gone from the seed */
  console.log("no Johny in care seed:", !Object.values(items).some(t=>t.kind==="tpl"&&t.sec==="care"&&/johny/i.test(t.text||"")));
  console.log("migration tombstones a stray Johny chip:", (function(){
    items["care:0:9"]={id:"care:0:9",kind:"tpl",sec:"care",scope:0,text:"Johny — outside 3×",icon:"i-paw",order:9};
    delete items["meta:mig:nojohny"]; migrateRemoveJohny();
    return items["care:0:9"]._gone===true;
  })());

  /* shifts: dated, with start times, weekly-repeatable */
  items["shift:1"]={id:"shift:1",kind:"shift",label:"Night",date:todayISO(),start:"15:00",end:"23:00",repeat:false};
  console.log("shift shows on its date:", shiftsForDate(todayISO()).some(s=>s.id==="shift:1"));
  const wd2=(new Date(todayISO()+"T00:00:00").getDay()+6)%7;
  items["shift:2"]={id:"shift:2",kind:"shift",label:"Day",date:todayISO(),start:"07:00",end:"",repeat:true};
  const nextWk=new Date(); nextWk.setDate(nextWk.getDate()+7);
  console.log("weekly shift repeats next week:", shiftsForDate(isoOf(nextWk)).some(s=>s.id==="shift:2"));
  console.log("shifts sort by start time:", shiftsForDate(todayISO())[0].id==="shift:2");
  console.log("shift prints under Lindsay:", (function(){ selDay=todayMonIndex(); currentMonday=mondayOf(new Date()); return printWeekHTML().includes("Shifts:"); })());

  /* energy auto-derives from shifts */
  delete items["shift:1"]; delete items["shift:2"];
  (function(){
    const iso="2026-08-03", prev="2026-08-02";           // Mon / Sun, no other shifts
    console.log("energy blank with no shift:", deriveEnergy(iso)==="");
    items["shift:e1"]={id:"shift:e1",kind:"shift",date:iso,start:"15:00",end:"23:00",repeat:false};
    console.log("night shift → works tonight/light:", /works tonight/i.test(deriveEnergy(iso)) && /— light$/.test(deriveEnergy(iso)));
    items["shift:e2"]={id:"shift:e2",kind:"shift",date:iso,start:"07:00",end:"15:00",repeat:false};
    delete items["shift:e1"];
    console.log("day shift only → moderate:", /day shift/i.test(deriveEnergy(iso)) && /— moderate$/.test(deriveEnergy(iso)));
    items["shift:e1"]={id:"shift:e1",kind:"shift",date:iso,start:"15:00",end:"23:00",repeat:false};
    items["shift:e0"]={id:"shift:e0",kind:"shift",date:prev,start:"15:00",end:"23:00",repeat:false};
    console.log("off-a-shift + works → lightest:", /Off a night shift/.test(deriveEnergy(iso)) && /— lightest$/.test(deriveEnergy(iso)));
    delete items["shift:e0"]; delete items["shift:e1"]; delete items["shift:e2"];
  })();

  /* regular shifts auto-seed as repeating + skip-this-week */
  seedShiftsIfNeeded();
  console.log("seeds 3 regular repeating shifts:", Object.values(items).filter(t=>t.kind==="shift"&&t.repeat&&/^shift:reg:/.test(t.id)).length===3);
  console.log("Mon regular shows 5:30pm:", shiftsForDate("2026-08-03").some(s=>s.id==="shift:reg:mon"&&s.start==="17:30"));
  console.log("Fri regular shows 4pm:", shiftsForDate("2026-08-07").some(s=>s.id==="shift:reg:fri"&&s.start==="16:00"));
  (function(){
    const monISO="2026-08-03";
    selDay=0; currentMonday=mondayOf(new Date(monISO+"T00:00:00"));
    toggleShiftSkip("shift:reg:mon");
    console.log("skip hides it that week (active):", !shiftsForDate(monISO).some(s=>s.id==="shift:reg:mon"));
    console.log("skip keeps it visible on card (muted):", allShiftsOccurring(monISO).some(s=>s.id==="shift:reg:mon"));
    console.log("skip doesn't touch next week:", shiftsForDate("2026-08-10").some(s=>s.id==="shift:reg:mon"));
    toggleShiftSkip("shift:reg:mon");
    console.log("un-skip restores it:", shiftsForDate(monISO).some(s=>s.id==="shift:reg:mon"));
  })();

  /* Sam: toy boxes + weekly plan seed; a box comes out each day, shuffled */
  seedSamIfNeeded();
  console.log("Sam seeds 4 toy boxes + 7 plan days:", toySets().length===4 && Object.values(items).filter(t=>t.kind==="samplan").length===7);
  (function(){
    const w0=realWeekKey();
    const dN=new Date(w0+"T00:00:00"); dN.setDate(dN.getDate()+7); const w1=weekKeyOf(dN);
    const a0=samBoxAssignment(w0);
    console.log("Sam gives every day a box:", a0.length===7 && a0.every(id=>items[id]&&items[id].kind==="toyset"));
    console.log("Sam mix is stable per week (same on every device):", JSON.stringify(samBoxAssignment(w0))===JSON.stringify(a0));
    console.log("Sam mix differs across weeks:", JSON.stringify(samBoxAssignment(w0))!==JSON.stringify(samBoxAssignment(w1)));
    const beforeShuf=JSON.stringify(samBoxAssignment(curWeekKey()));
    shuffleSamBoxes();
    console.log("Sam shuffle changes the mix:", beforeShuf!==JSON.stringify(samBoxAssignment(curWeekKey())));
    const pin=toySets()[0].id; setSamBoxForDay(3, pin);
    console.log("Sam per-day pin sticks:", samBoxForDay(curWeekKey(),3).id===pin);
    saveSamDay(2, "Test AM", "Test PM");
    console.log("Sam day plan saves:", samPlan(2).am==="Test AM" && samPlan(2).pm==="Test PM");
    // v2 migration: retire an old Make & Create set + reword the toy-named afternoons
    items["toyset:3"]={id:"toyset:3",kind:"toyset",name:"Make & Create",items:["Play-Doh + tools"],order:3};
    items["samplan:1"]={id:"samplan:1",kind:"samplan",day:1,am:"Beach — sand, rocks, sticks",pm:"Fort building, toy animals, obstacle course"};
    delete items["meta:mig:samv2"];
    migrateSamV2();
    console.log("Sam v2 retires art set + rewords Tue:", !toySets().some(s=>s.name==="Make & Create") && /this week's toys/i.test(samPlan(1).pm));
    // v3 migration: from a v2-shaped state — train joins vehicles, drum kit leaves music, kitchen becomes its own set
    items["toyset:1"]={id:"toyset:1",kind:"toyset",name:"Things That Go",items:["Tonka fire truck","Small cars & trucks"],order:1};
    items["toyset:2"]={id:"toyset:2",kind:"toyset",name:"Music & Movement",items:["Toy drum kit","Xylophone","Bowling pins"],order:2};
    delete items["toyset:3"]; delete items["meta:mig:samv3"];
    migrateSamV3();
    console.log("Sam v3 train+kitchen in, drum out:",
      items["toyset:1"].items.indexOf("Ride-on train")>=0 &&
      items["toyset:2"].items.indexOf("Toy drum kit")<0 &&
      !!items["toyset:3"] && items["toyset:3"].name==="Kitchen");
  })();

  /* project sorting */
  items["proj:apple"]={id:"proj:apple",kind:"project",title:"Apple",who:"lindsay",order:5,ts:1};
  items["proj:zebra"]={id:"proj:zebra",kind:"project",title:"Zebra",who:"ben",order:2,ts:9};
  items["pstep:z1"]={id:"pstep:z1",kind:"pstep",projectId:"proj:zebra",text:"a",done:true,order:0};
  const nm=projectsAll().slice().sort(projectCompare("name")).map(p=>p.title);
  console.log("name sort A→Z:", nm.indexOf("Apple")<nm.indexOf("Zebra"));
  const wh=projectsAll().slice().sort(projectCompare("who")).map(p=>p.who);
  console.log("who sort ben before lindsay:", wh.indexOf("ben")<wh.indexOf("lindsay"));
  const rc=projectsAll().slice().sort(projectCompare("recent")).map(p=>p.id);
  console.log("recent sort newest first:", rc.indexOf("proj:zebra")<rc.indexOf("proj:apple"));
  const pg=projectsAll().slice().sort(projectCompare("progress")).map(p=>p.id);
  console.log("progress sort least-done first:", pg.indexOf("proj:apple")<pg.indexOf("proj:zebra"));

  /* auto-sort who + auto-schedule around Lindsay's recovery days */
  console.log("classifyWho picks lindsay from wording:", classifyWho("wash the walls","ben")==="lindsay");
  console.log("classifyWho inherits project who when generic:", classifyWho("second coat","ben")==="ben");
  (function(){
    // one active Monday-night shift → Tuesday is her recovery day (blocked)
    items["shift:as"]={id:"shift:as",kind:"shift",date:"2026-08-03",start:"17:30",end:"",repeat:false}; // Mon
    console.log("Lindsay blocked on recovery day (Tue):", dayBlockedFor("lindsay","2026-08-04")===true);
    console.log("Lindsay free on the work day itself (Mon):", dayBlockedFor("lindsay","2026-08-03")===false);
    console.log("Ben never blocked:", dayBlockedFor("ben","2026-08-04")===false);
    items["proj:sch"]={id:"proj:sch",kind:"project",title:"Test",who:"lindsay",order:0,ts:1};
    items["pstep:s1"]={id:"pstep:s1",kind:"pstep",projectId:"proj:sch",text:"a",who:"lindsay",done:false,schedISO:null,order:0};
    items["pstep:s2"]={id:"pstep:s2",kind:"pstep",projectId:"proj:sch",text:"b",who:"lindsay",done:false,schedISO:null,order:1};
    const n=autoScheduleProject("proj:sch");
    const dates=[items["pstep:s1"].schedISO, items["pstep:s2"].schedISO];
    console.log("auto-schedule placed both steps:", n===2 && dates.every(Boolean));
    console.log("auto-schedule kept Lindsay off recovery days:", dates.every(d=>!dayBlockedFor("lindsay",d)));
    delete items["shift:as"]; delete items["proj:sch"]; delete items["pstep:s1"]; delete items["pstep:s2"];
  })();

  /* day-capacity packing: multiple per day up to capacity + per-project cap */
  (function(){
    items["proj:cap"]={id:"proj:cap",kind:"project",title:"Cap",who:"ben",order:0,ts:1};
    for(let i=0;i<6;i++) items["pstep:c"+i]={id:"pstep:c"+i,kind:"pstep",projectId:"proj:cap",text:"s"+i,who:"ben",done:false,schedISO:null,order:i};
    const n=autoScheduleProject("proj:cap");
    const placed=Object.values(items).filter(t=>t.kind==="pstep"&&t.projectId==="proj:cap");
    const byDay={}; placed.forEach(s=>{ byDay[s.schedISO]=(byDay[s.schedISO]||0)+1; });
    console.log("packs multiple per day (some day has >1):", Object.values(byDay).some(c=>c>1));
    console.log("respects per-project cap of "+PROJ_PER_DAY+":", Object.values(byDay).every(c=>c<=PROJ_PER_DAY));
    console.log("all 6 steps placed:", n===6);
    // capacity respects existing load
    const iso=placed[0].schedISO;
    console.log("personLoad counts placed steps:", personLoad("ben", iso)>=1);
    ["proj:cap"].concat(placed.map(s=>s.id)).forEach(id=>delete items[id]);
  })();

  /* recurring to-dos + un-plan */
  (function(){
    items["c:rep"]={id:"c:rep",kind:"todo",text:"Water plants",who:"lindsay",repeat:true,day:0,weekKey:null,done:false,order:1};
    selDay=0; currentMonday=mondayOf(new Date("2026-08-03T00:00:00"));
    console.log("recurring shows on its weekday every week:", todosForSel().some(t=>t.id==="c:rep"));
    console.log("recurring stays off the master List:", !masterTodos().some(t=>t.id==="c:rep"));
    toggleTodo("c:rep");
    console.log("recurring checks per-week:", todoDone(items["c:rep"])===true);
    currentMonday=mondayOf(new Date("2026-08-10T00:00:00"));
    console.log("next week starts unchecked:", todoDone(items["c:rep"])===false);
    delete items["c:rep"]; delete items["tdone:c:rep:2026-08-03"];
    // un-plan reverses only auto-scheduled items
    items["c:mine"]={id:"c:mine",kind:"todo",text:"by hand",who:"ben",weekKey:"2026-08-03",day:2,done:false,order:1};
    items["c:auto"]={id:"c:auto",kind:"todo",text:"auto",who:"ben",weekKey:"2026-08-03",day:2,done:false,autoPlanned:true,order:2};
    const u=unplanWeek();
    console.log("un-plan moved only the auto one:", u===1 && !items["c:auto"].weekKey && items["c:mine"].weekKey==="2026-08-03");
    delete items["c:mine"]; delete items["c:auto"];
  })();
  /* friend-ready: neutral households, dynamic names, name-aware classify */
  (function(){
    // a brand-new code set up through the welcome card seeds neutral
    items={};
    localStorage.setItem("ow-pending-setup", JSON.stringify({ben:"Alex", lindsay:"Jamie", picked:"Jamie"}));
    runSeeders();
    const vals=()=>Object.values(items);
    console.log("neutral: no starter todos:", vals().filter(t=>t.kind==="todo").length===0);
    console.log("neutral: no shifts:", vals().filter(t=>t.kind==="shift").length===0);
    console.log("neutral: no partner-day template:", vals().filter(t=>t.kind==="info").length===0);
    console.log("neutral: cleaning rota seeded:", vals().filter(t=>t.kind==="tpl"&&t.sec==="clean").length===7);
    console.log("neutral: names applied:", WHO.ben==="Alex" && WHO.lindsay==="Jamie");
    console.log("neutral: picked name adopted as identity:", me==="lindsay");
    // node has Firebase keys but no SDK, so writes can't be confirmed — the
    // pending setup must survive for the next (live) look at the household
    console.log("neutral: pending kept until cloud confirms:", pendingSetup()!==null);
    // sentinels keep the original seeders out of a neutral household
    seedTodosIfNeeded(); seedTemplateIfNeeded(); seedShiftsIfNeeded();
    console.log("neutral: legacy seeders stay out:", vals().filter(t=>t.kind==="info").length===0 && vals().filter(t=>t.kind==="shift").length===0);
    // explicit names win over keyword guessing; "both" words still win overall
    console.log("classify: name beats keywords:", classify("fold laundry with Alex").who==="ben");
    console.log("classify: both still wins:", classify("family walk with Alex").who==="both");
    // new households don't inherit the original family's habits: no name → Everyone
    console.log("classify: neutral household guesses Everyone:", classify("fold laundry with Maria").who==="both");
    console.log("classify: original household still keyword-guesses:", (function(){
      const saved=items["meta:names"]; delete items["meta:names"];
      const w=classify("fold laundry").who; items["meta:names"]=saved; return w==="lindsay";
    })());
    /* members: any number of people, each with their own shifts */
    console.log("members: welcome seeded a members list:", !!membersDoc() && members().length===2);
    items["meta:members"]={id:"meta:members",kind:"members",list:[
      {id:"ben",name:"Alex",color:0},{id:"lindsay",name:"Jamie",color:1},{id:"p3",name:"Sam",color:2}]};
    applyNames();
    console.log("members: three people + Everyone:", WHO_ORDER.join(",")==="ben,lindsay,p3,both" && WHO.both==="Everyone" && WHO.p3==="Sam");
    console.log("members: shared work spreads over all three:", whoList("both").length===3);
    console.log("members: a night shift blocks ITS owner next day:", (function(){
      items["shift:p3"]={id:"shift:p3",kind:"shift",who:"p3",date:"2026-08-03",start:"17:30",repeat:false};
      const ok = dayBlockedFor("p3","2026-08-04")===true && dayBlockedFor("ben","2026-08-04")===false
              && personCapacity("p3","2026-08-03")===Math.max(1,DAY_CAPACITY-2)
              && /works tonight/i.test(deriveEnergyFor("p3","2026-08-03")) && deriveEnergyFor("ben","2026-08-03")==="";
      delete items["shift:p3"]; return ok;
    })());
    console.log("members: ownerless shift stays the second slot's:", (function(){
      items["shift:ol"]={id:"shift:ol",kind:"shift",date:"2026-08-03",start:"17:30",repeat:false};
      const ok = dayBlockedFor("lindsay","2026-08-04")===true && dayBlockedFor("p3","2026-08-04")===false;
      delete items["shift:ol"]; return ok;
    })());
    console.log("members: add-shift from a person's card is theirs:", (function(){
      addShift("p3");
      const s=Object.values(items).find(t=>t.kind==="shift"&&t.who==="p3");
      const ok=!!s; if(s) drop(s.id); editingId=null; editingFresh=false; return ok;
    })());
    console.log("members: a gone person's tag reads as shared:", normWho("ghost")==="both" && whoLabel("ghost")===WHO.both);
    console.log("members: day rules fill the note row from shifts:", (function(){
      items["rules:p3"]={id:"rules:p3",kind:"rules",mid:"p3",rowLabel:"Study",night:"Rest before work",recovery:"Recovery day",day:"",free:"~2 hrs"};
      items["shift:r1"]={id:"shift:r1",kind:"shift",who:"p3",date:"2026-08-03",start:"17:30",repeat:false};   // Mon night
      const night=rowValueFor("p3", 0, "2026-08-03");
      const rec=rowValueFor("p3", 1, "2026-08-04");
      const free=rowValueFor("p3", 2, "2026-08-05");
      items["info:0:furniture:p3"]={id:"info:0:furniture:p3",kind:"info",weekday:0,field:"furniture",mid:"p3",text:"Pinned today"};
      const pinned=rowValueFor("p3", 0, "2026-08-03");
      const lbl = noteRowLabelFor("p3")==="Study" && noteRowLabelFor("ben")==="Notes";
      const sit = shiftSituation("p3","2026-08-03")==="night" && shiftSituation("p3","2026-08-04")==="recovery" && shiftSituation("p3","2026-08-05")==="free";
      delete items["rules:p3"]; delete items["shift:r1"]; delete items["info:0:furniture:p3"];
      return sit && lbl && night.auto && night.text==="Rest before work" && rec.text==="Recovery day"
          && free.text==="~2 hrs" && pinned.auto===false && pinned.text==="Pinned today";
    })());
    console.log("members: hours auto-calc from shift length:", (function(){
      items["rules:p3"]={id:"rules:p3",kind:"rules",mid:"p3",freeHours:6};
      const free=rowValueFor("p3", 2, "2026-08-05");                                     // no shift
      items["shift:c1"]={id:"shift:c1",kind:"shift",who:"p3",date:"2026-08-05",start:"09:00",end:"12:00",repeat:false};
      const short=rowValueFor("p3", 2, "2026-08-05");                                    // 3 h day shift
      items["shift:c1"].end="16:30";
      const long=rowValueFor("p3", 2, "2026-08-05");                                     // 7.5 h day shift — full but not heavy
      items["shift:c1"]={id:"shift:c1",kind:"shift",who:"p3",date:"2026-08-05",start:"17:30",end:"",repeat:false};
      const night=rowValueFor("p3", 2, "2026-08-05");                                    // night shift
      const rec=rowValueFor("p3", 3, "2026-08-06");                                      // day after
      const huN=energyHeadsUp("p3","2026-08-05"); const huR=energyHeadsUp("p3","2026-08-06");
      items["shift:c1"]={id:"shift:c1",kind:"shift",who:"p3",date:"2026-08-05",start:"09:00",end:"15:00",repeat:false};
      const huDay=energyHeadsUp("p3","2026-08-05");                                      // moderate → no flag
      delete items["rules:p3"]; delete items["shift:c1"];
      return free.text==="~6 hrs" && short.text==="~3 hrs" && long.text==="~1 hr (evening)"
          && night.text==="Rest before work" && rec.text==="Rest — recovery"
          && /works tonight/i.test(huN||"") && /night shift/i.test(huR||"") && huDay===null;
    })());
    console.log("members: a LONG day shift (delivery-style) reads light + rest:", (function(){
      items["shift:d1"]={id:"shift:d1",kind:"shift",who:"p3",date:"2026-08-05",start:"10:40",end:"21:10",repeat:false};   // 10.5 h route
      items["rules:p3"]={id:"rules:p3",kind:"rules",mid:"p3",freeHours:4};
      const en=deriveEnergyFor("p3","2026-08-05");
      const hu=energyHeadsUp("p3","2026-08-05");
      const row=rowValueFor("p3", 2, "2026-08-05");
      const noRecovery = shiftSituation("p3","2026-08-06")==="free" && dayBlockedFor("p3","2026-08-06")===false;
      items["shift:d1"].end="22:30";                       // finishing 10:30 pm is a long DAY, not a night
      const lateEnd = !isNightShift(items["shift:d1"]) && dayBlockedFor("p3","2026-08-06")===false;
      delete items["shift:d1"]; delete items["rules:p3"];
      return /long shift/i.test(en) && /— light$/.test(en) && !!hu
          && row.text==="Rest — long day" && noRecovery && lateEnd;
    })());
    console.log("members: split blocks ADD UP to a heavy day:", (function(){
      items["rules:p3"]={id:"rules:p3",kind:"rules",mid:"p3",freeHours:4};
      items["shift:b1"]={id:"shift:b1",kind:"shift",who:"p3",date:"2026-08-05",start:"08:00",end:"12:30",repeat:false};  // 4.5 h
      items["shift:b2"]={id:"shift:b2",kind:"shift",who:"p3",date:"2026-08-05",start:"13:30",end:"18:00",repeat:false};  // + 4.5 h = 9 h
      const both=deriveEnergyFor("p3","2026-08-05");
      const row=rowValueFor("p3", 2, "2026-08-05");
      delete items["shift:b2"];
      const single=deriveEnergyFor("p3","2026-08-05");                                   // 4.5 h alone → normal
      delete items["shift:b1"]; delete items["rules:p3"];
      return /— light$/.test(both) && row.text==="Rest — long day" && /— moderate$/.test(single);
    })());
    console.log("members: early start tomorrow shows tonight:", (function(){
      items["shift:e9"]={id:"shift:e9",kind:"shift",who:"p3",date:"2026-08-06",start:"06:40",end:"15:10",repeat:false};
      const hu=energyHeadsUp("p3","2026-08-05");                 // the evening before
      const after=energyHeadsUp("p3","2026-08-07");              // day AFTER an early day shift: nothing
      delete items["shift:e9"];
      return /early start tomorrow \(6:40 AM\) — early night$/i.test(hu||"") && after===null;
    })());
    console.log("members: the heavy-day bar is tunable per person:", (function(){
      items["rules:p3"]={id:"rules:p3",kind:"rules",mid:"p3",longDay:10};
      items["shift:t1"]={id:"shift:t1",kind:"shift",who:"p3",date:"2026-08-05",start:"08:00",end:"17:00",repeat:false};  // 9 h
      const relaxed=deriveEnergyFor("p3","2026-08-05");
      items["rules:p3"].longDay=8;
      const strict=deriveEnergyFor("p3","2026-08-05");
      delete items["rules:p3"]; delete items["shift:t1"];
      return /— moderate$/.test(relaxed) && /— light$/.test(strict);
    })());
    console.log("members: an afternoon block is a DAY shift, not a night:", (function(){
      items["shift:pm"]={id:"shift:pm",kind:"shift",who:"p3",date:"2026-08-05",start:"14:00",end:"18:00",repeat:false};
      const day = !isNightShift(items["shift:pm"]) && /— moderate$/.test(deriveEnergyFor("p3","2026-08-05"));
      const noRec = dayBlockedFor("p3","2026-08-06")===false;
      const endless = isNightShift({start:"17:30",end:""});   // no end + late start stays a night (the original shifts)
      delete items["shift:pm"];
      return day && noRec && endless;
    })());
    console.log("members: first-shift default start is morning for new families:", defaultShiftStart(0,"p3")==="09:00");
    console.log("notes: got-it per person + old shape compat:", (function(){
      items["note:t"]={id:"note:t",kind:"note",text:"x",by:"ben",ts:1,seenBy:{who:"lindsay",ts:2}};
      me="p3"; const unreadBefore=unreadCount()===1;      // old shape counted as lindsay-only
      ackNote("note:t");
      const m=noteSeenMap(items["note:t"]);
      me="lindsay"; const linKept=!!m.lindsay && unreadCount()===0;
      me="ben"; delete items["note:t"];
      return unreadBefore && !!m.p3 && linKept;
    })());
    console.log("backup: restore puts every doc back, garbage is refused:", (function(){
      const saved=Object.assign({},items);
      const n=restoreBackup({ app:"our-week", items:{ "c:bk":{id:"c:bk",kind:"todo",text:"from backup",who:"both",done:false} } });
      const ok = n===1 && !!items["c:bk"] && restoreBackup([1,2])===-1 && restoreBackup({foo:1})===-1 && restoreBackup(null)===-1;
      items=saved; return ok;
    })());
    console.log("members: care chips follow their person:", (function(){
      items["care:t1"]={id:"care:t1",kind:"tpl",sec:"care",scope:0,text:"Old chip",icon:"i-paw",order:0};             // pre-members: no mid
      items["care:t2"]={id:"care:t2",kind:"tpl",sec:"care",scope:0,text:"Sam breakfast",icon:"i-child",order:1,mid:"p3"};
      const ok = careItemsFor(0,"lindsay").some(c=>c.id==="care:t1")
              && careItemsFor(0,"p3").some(c=>c.id==="care:t2")
              && careItemsFor(0,"ben").length===0;
      delete items["care:t1"]; delete items["care:t2"]; return ok;
    })());
    // Our Kitchen's shopping list arrives as one errand per store, never per item
    kitchen={shopping:[
      {id:"s1",name:"Milk",store:"Costco",checked:false},
      {id:"s2",name:"Eggs",store:"costco",checked:false},
      {id:"s3",name:"Bread",store:"",checked:false},
      {id:"s4",name:"Bought",store:"Costco",checked:true},
      {id:"s5",name:"Removed",store:"Costco",deleted:true}
    ]};
    (function(){
      const r=shopRuns();
      console.log("kitchen: one run per store, bought/removed skipped:",
        r.length===2 && r[0].items.length===2 && r[1].items.length===1);
      console.log("kitchen: stores match case-insensitively:", r[0].key==="costco");
      console.log("kitchen: a run reads as one errand:", shopRunLabel(r[0])==="Costco — 2 items");
      console.log("kitchen: the no-store pile sorts last, singular:",
        r[1].store==="" && shopRunLabel(r[1])==="Shopping list — 1 item");
      console.log("kitchen: runs are derived, never stored as tasks:",
        !Object.values(items).some(t=>String(t.id).startsWith("shoprun:")) && !masterTodos().some(t=>t.text==="Milk"));
    })();
    (function(){
      const l=kitchen.shopping, b=shopRunBought(l,"costco",true), off=shopRunBought(l,"costco",false);
      console.log("kitchen: ticking a store marks only that store, pantry owed:",
        b.ids.join()==="s1,s2" && b.next[0].checked && b.next[0].pantryDue===true && !b.next[2].checked);
      console.log("kitchen: auto restock off leaves nothing owed:", off.ids.length===2 && !off.next.some(i=>i.pantryDue));
      const u=shopRunUndone(b.next,b.ids);
      console.log("kitchen: undo before the pantry was stocked owes nothing:",
        u.ids.length===2 && !u.next[0].checked && !u.next.some(i=>i.pantryDue) && u.next[3].checked);
      const stocked=b.next.map(i=>i.pantryDue?Object.assign({},i,{restocked:true,pantryDue:undefined}):i);
      console.log("kitchen: undo after stocking asks for it back:", shopRunUndone(stocked,b.ids).next[0].pantryDue===true);
    })();
    kitchen=null;
    console.log("kitchen: no kitchen, no rows:", shopRuns().length===0);
    // names are cleaned so template injections stay safe
    items["meta:members"]={id:"meta:members",kind:"members",list:[
      {id:"ben",name:"<img src=x>Evil",color:0},{id:"lindsay",name:"O&K",color:1}]};
    applyNames();
    console.log("names sanitized:", WHO.ben==="img src=xEvil" && WHO.lindsay==="OK");
    // a household that already has data is never overwritten by a joining phone
    items={ "c:1":{id:"c:1",kind:"todo",text:"existing",who:"ben",done:false} };
    localStorage.setItem("ow-pending-setup", JSON.stringify({ben:"X", lindsay:"Y", picked:"X"}));
    runSeeders();
    console.log("existing household untouched by setup:", !items["meta:names"] && !!items["c:1"]);
    localStorage.removeItem("ow-pending-setup");
    items={}; applyNames(); me="ben";
    console.log("defaults restored:", WHO.ben==="Ben" && WHO.lindsay==="Lindsay");
  })();
  console.log("OK");
}
function saveLocalSafe(){ try{ saveLocal(); }catch(e){} }
