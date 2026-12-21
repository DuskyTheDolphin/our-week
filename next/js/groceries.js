/* What the kitchen knows about food before anyone tells it: aisles, how long
   vegetables keep, pack sizes and units. Carried over from ../../kitchen/index.html. */
export const CATEGORIES = [["produce","Produce"],["dairy","Dairy & Eggs"],["meat","Meat & Seafood"],["bakery","Bakery"],
  ["frozen","Frozen"],["pantry","Pantry"],["beverages","Beverages"],["snacks","Snacks"],["household","Household"],["other","Other"]];
export const SLOTS = { breakfast:"Breakfast", lunch:"Lunch", dinner:"Dinner", snack:"Snack" };
/* each unit, and how far one tap moves it */
export const UNITS = { each:1, pieces:1, g:50, kg:0.5, ml:100, L:0.5, pack:1, bag:1, box:1, can:1, bottle:1, bunch:1, dozen:1 };
/* what a unit measures, and how many base units it holds */
const MEASURES = { g:["mass",1], kg:["mass",1000], ml:["vol",1], L:["vol",1000],
  each:["count",1], ea:["count",1], pcs:["count",1], pieces:["count",1], dozen:["count",12] };
export const measured = unit => /^(g|kg|ml|L)$/.test(unit||"each");
export const round3 = n => Math.round((n+Number.EPSILON)*1000)/1000;
/* an amount in another unit, or null when the two can't be compared */
export function convert(amount, from, to){
  from = from||"each"; to = to||"each";
  if(from===to) return amount;
  const a = MEASURES[from], b = MEASURES[to];
  return a && b && a[0]===b[0] ? amount*a[1]/b[1] : null;
}

/* first guess at an aisle; what the family picks is remembered and wins */
const COMMON_AISLES = {
  apple:'produce', banana:'produce', tomato:'produce', onion:'produce', potato:'produce', carrot:'produce',
  lettuce:'produce', spinach:'produce', broccoli:'produce', cauliflower:'produce', cucumber:'produce',
  pepper:'produce', capsicum:'produce', garlic:'produce', lemon:'produce', lime:'produce', avocado:'produce',
  mushroom:'produce', celery:'produce', cabbage:'produce', zucchini:'produce', courgette:'produce', kale:'produce',
  parsley:'produce', cilantro:'produce', coriander:'produce', ginger:'produce', grape:'produce', strawberry:'produce',
  blueberry:'produce', raspberry:'produce', orange:'produce', apples:'produce', berries:'produce', salad:'produce',
  milk:'dairy', egg:'dairy', butter:'dairy', cheese:'dairy', yogurt:'dairy', yoghurt:'dairy', cream:'dairy',
  feta:'dairy', mozzarella:'dairy', parmesan:'dairy', margarine:'dairy',
  chicken:'meat', beef:'meat', pork:'meat', bacon:'meat', sausage:'meat', mince:'meat', turkey:'meat',
  ham:'meat', salmon:'meat', tuna:'meat', fish:'meat', shrimp:'meat', prawn:'meat', steak:'meat', lamb:'meat',
  bread:'bakery', bagel:'bakery', baguette:'bakery', croissant:'bakery', tortilla:'bakery', bun:'bakery',
  roll:'bakery', muffin:'bakery', pita:'bakery', naan:'bakery',
  'ice cream':'frozen', 'frozen peas':'frozen', 'frozen pizza':'frozen', fries:'frozen',
  rice:'pantry', pasta:'pantry', spaghetti:'pantry', noodle:'pantry', flour:'pantry', sugar:'pantry', salt:'pantry',
  oil:'pantry', vinegar:'pantry', bean:'pantry', lentil:'pantry', chickpea:'pantry', cereal:'pantry', oat:'pantry',
  honey:'pantry', jam:'pantry', ketchup:'pantry', mustard:'pantry', mayo:'pantry', mayonnaise:'pantry',
  'soy sauce':'pantry', stock:'pantry', broth:'pantry', 'peanut butter':'pantry', sauce:'pantry', spice:'pantry',
  water:'beverages', juice:'beverages', soda:'beverages', cola:'beverages', beer:'beverages', wine:'beverages',
  coffee:'beverages', tea:'beverages',
  chip:'snacks', crisp:'snacks', cracker:'snacks', cookie:'snacks', biscuit:'snacks', chocolate:'snacks',
  candy:'snacks', popcorn:'snacks', pretzel:'snacks', nut:'snacks',
  'toilet paper':'household', 'paper towel':'household', 'dish soap':'household', detergent:'household',
  soap:'household', shampoo:'household', toothpaste:'household', sponge:'household', 'trash bag':'household',
  'bin bag':'household', foil:'household', 'cling film':'household', napkin:'household', tissue:'household',
};
/* days fresh vegetables keep, on the short side so the warning comes early */
const VEG_SHELF_LIFE = [
  {days:3,  names:['lettuce','spinach','herb','herbs','basil','cilantro','coriander','parsley','arugula','rocket','kale','salad','greens','mint','chard','watercress','dill','spring greens']},
  {days:4,  names:['broccoli','cauliflower','green bean','green beans','bean sprout','bean sprouts','asparagus','mushroom','brussels sprout','brussels sprouts','spring onion','green onion','scallion','sweetcorn','corn','okra','snap pea','snap peas','mangetout']},
  {days:5,  names:['cucumber','zucchini','courgette','pepper','capsicum','bell pepper','tomato','eggplant','aubergine','avocado','pea','peas','chili','chilli','chillies','green pea','green peas']},
  {days:11, names:['carrot','celery','cabbage','beet','beetroot','radish','turnip','leek','fennel','parsnip','swede','kohlrabi']},
  {days:24, names:['onion','potato','garlic','squash','pumpkin','sweet potato','ginger','shallot','butternut','swede potato']},
];
const VEG_DAYS = Object.fromEntries(VEG_SHELF_LIFE.flatMap(g => g.names.map(n => [n, g.days])));
/* buying one of these means this much */
export const PACKS = {
  milk:    {per:4,   unit:'L'},        // 1 = 4 L  → add 2 = 8 L
  egg:     {per:24,  unit:'pieces'},   // 1 = 2 dozen = 24 pieces
  eggs:    {per:24,  unit:'pieces'},
  rice:    {per:5,   unit:'kg'},
  pasta:   {per:500, unit:'g'},
  chicken: {per:1,   unit:'kg'},
  bread:   {per:1,   unit:'each'},     // 1 loaf
  water:   {per:12,  unit:'bottle'},   // 12 pack
};

const singulars = w => [w, /ies$/.test(w) && w.replace(/ies$/, "y"), /es$/.test(w) && w.replace(/es$/, ""), /s$/.test(w) && w.replace(/s$/, "")].filter(Boolean);
/* look a food up whole, then word by word from the end */
function look(table, name){
  const n = String(name||"").trim().toLowerCase();
  for(const phrase of [n, ...n.split(/\s+/).reverse()])
    for(const w of singulars(phrase)) if(Object.hasOwn(table, w)) return table[w];
  return null;
}
/* a food by its whole name: "green onions" yes, "wash the apples" no */
export const isFood = name => { const n = String(name||"").trim().toLowerCase(); return [COMMON_AISLES, VEG_DAYS].some(t => singulars(n).some(w => Object.hasOwn(t, w))); };
export const guessAisle = name => look(COMMON_AISLES, name);
export const keepsFor = name => look(VEG_DAYS, name);

/* "500 g beef", "2 tortillas" or "1 1/2 cups flour" as { name, qty, unit }. qty is
   null when no amount was written, and unit when it isn't one the kitchen uses. */
const UNIT_WORDS = { gram:"g", grams:"g", kilo:"kg", kilos:"kg", l:"L", litre:"L", litres:"L", liter:"L", liters:"L", piece:"pieces", pcs:"pieces", packs:"pack", package:"pack", packages:"pack",
  bags:"bag", boxes:"box", cans:"can", tin:"can", tins:"can", bottles:"bottle", bunches:"bunch" };
export function readAmount(line){
  const text = String(line||"").trim(), m = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d*\.?\d+)\s*(.*)$/.exec(text);
  if(!m || !m[2]) return { name:text, qty:null, unit:null };
  const qty = m[1].split(/\s+/).reduce((n, part) => { const [a, b] = part.split("/").map(Number); return n+(b ? a/b : a); }, 0);
  const [, word, rest] = /^([a-z]+)\.?\s+(?:of\s+)?(.+)$/i.exec(m[2]) || [], unit = word && (UNITS[word] ? word : UNIT_WORDS[word.toLowerCase()] || (UNITS[word.toLowerCase()] && word.toLowerCase()));
  if(!Number.isFinite(qty) || qty<=0) return { name:text, qty:null, unit:null };
  return unit ? { name:rest, qty:round3(qty), unit } : { name:m[2], qty:round3(qty), unit:null };
}
export const writeAmount = g => [g.qty==null || g.qty==="" ? "" : +round3(parseFloat(g.qty)||1), g.unit && g.unit!=="each" ? g.unit : "", g.name].filter(x => x!=="").join(" ");
