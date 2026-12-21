/* A problem worth telling someone about, in words they can use. */
export class PlanError extends Error {}
export function say(e){
  if(e instanceof PlanError) return e.message;
  console.error(e);
  return "Something went wrong. Try again.";
}
