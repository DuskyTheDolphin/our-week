/* Things to do with a small child, and a gentle shape for the day. */
const MENU = {
  "Outdoor":"Playground, Beach, Splash pad, Nature scavenger hunt, Balance bike or scooter, Soccer, Tee-ball, Low basketball hoop, Kite, Sidewalk chalk, Bubbles, Water table",
  "Moving":"Fort building, Obstacle course, Dance party, Simon Says, Animal hops, Kids' yoga, Bean-bag toss, Balloon volleyball",
  "Creative":"Play-Doh, Finger painting, Colouring, Sticker books, Dot markers, Water painting, Toddler scissors, Pipe-cleaner crafts, Stamps",
  "Sensory":"Kinetic sand, Rice bin, Water beads (stay close), Shaving-cream play, Mud kitchen, Ice-cube rescue",
  "Learning":"Read together, Alphabet puzzle, Counting games, Shape hunt, Matching cards, Memory game, Nursery rhymes, Library story time",
  "Pretend play":"Grocery store, Restaurant, Doctor kit, Construction site, Dinosaur adventure, Blanket-fort camping, Toy car wash",
  "Helping":"Make breakfast together, Wash vegetables, Fold towels, Water the plants, Sweep, Feed the dog together, Wash the toy cars, Sort laundry",
};
const groups = Object.entries(MENU).map(([kind, list]) => list.split(", ").map(name => [kind, name]));
/* one from each kind in turn, so the next idea is always different */
export const IDEAS = Array.from({ length:12 }, (_,i) => groups.map(g => g[i]).filter(Boolean)).flat();
export const RHYTHM = [["8 to 9 am","Breakfast and get ready"],["9 to 11:30","Morning outing"],["11:30","Lunch"],["12:30 to 2","Rest or quiet time"],
  ["2 to 4 pm","Creative or sensory play"],["4 to 5 pm","Outdoor play or sports"],["Evening","Dinner, books, bath, bed"]];
/* what the first family keeps out all the time */
export const ALWAYS_OUT = ["Books, teddy, drum kit, climbing set and monster trucks.","Craft supplies for creative and quiet afternoons: Play-Doh, colouring, paint, sensory bins and puzzles."];
