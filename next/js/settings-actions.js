/* What the buttons in Settings do, apart from people and the kitchen's own settings. */
import { todayISO } from "./dates.js";
import { say } from "./errors.js";
import { merge, normalize } from "./kitchen-merge.js";
import { setReminders, stopReminders, wanted } from "./reminders.js";
import { ask, openSheet } from "./sheet.js";
import { allSent, refreshCopy, session, usePlace } from "./store.js";
import { count, esc } from "./ui.js";
import { importTasks, restoreItems } from "./week-edits.js";

const inviteLink = () => location.origin+location.pathname+"#join="+encodeURIComponent(session.code);
/* a backup from Mk 2, the current app's Week or its Kitchen, as { items, kitchen } */
export function readBackup(file){
  if(!file || typeof file!=="object" || Array.isArray(file)) return null;
  const kitchen = file.kitchen || file.data || (["shopping","pantry","meals"].some(k => k in file) ? file : null), items = file.items && typeof file.items==="object" && !Array.isArray(file.items) ? file.items : null;
  return items || kitchen && typeof kitchen==="object" ? { items:items||{}, kitchen } : null;
}
/* everything in it, as if changed just now, so it wins over what's there */
const fresh = (x, at) => Array.isArray(x) ? x.map(i => i && typeof i==="object" && i.id!=null ? { ...i, updatedAt:at } : i) : x;
export function putBack(state, kitchen){
  const at = Date.now(), old = normalize(kitchen);
  const stamped = Object.fromEntries(Object.entries(old).map(([k, v]) => [k, k==="meals" ? Object.fromEntries(Object.entries(v).map(([d, m]) => [d, fresh(m, at)]))
    : ["itemDefaults","storeAisleOrder","packs"].includes(k) ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, { ...x, updatedAt:at }])) : k.endsWith("At") ? at : fresh(v, at)]));
  Object.assign(state, merge(state, stamped));
}

export function settingsActions(app){
  const { ui } = app;
  const move = async (place, done) => { ui.busy = true; app.draw(); try { if(place==="practice") await stopReminders(); await usePlace(place); app.open(); app.toast(done); } catch(e){ return say(e); } finally { ui.busy = false; app.draw(); } };

  return {
    me(id){ session.me = id; app.draw(); if(ui.reminders==="on") setReminders(ui.prefs, id).catch(say); },
    async remind(key){
      const prefs = ui.reminders==="on" ? { ...ui.prefs, [key]:!ui.prefs[key] } : { shifts:false, appts:false, food:false, late:false, [key]:true };
      try { ui.reminders = await setReminders(prefs, app.me); ui.prefs = wanted(); if(ui.reminders==="denied") app.toast("Reminders are blocked. Allow notifications in the phone's settings."); } catch(e){ app.toast(say(e)); }
      app.draw();
    },
    async refresh(){
      if(ui.busy) return;
      ui.busy = true; app.draw();
      try { await refreshCopy(); app.toast("Copied. This matches your real plan again."); } catch(e){ app.toast(say(e)); }
      ui.busy = false; app.draw();
    },
    place(place){
      if(place==="real") ask("Use your real plan?", "From now on, what you change in Mk 2 on this phone changes your family's real plan, the one the current app shows. Other phones stay as they are until they do this too. If you turn on reminders here, turn them off in the current app or you'll get each one twice.", "Use the real plan", () => move("real", "This is your real plan now"));
      else ask("Go back to the practice copy?", "Your real plan stays as it is. This phone shows the practice copy again, which may be out of date.", "Go back", () => move("practice", "Back on the practice copy"));
    },
    invite(){
      openSheet({ title:"Invite someone", lead:"Anyone with this code can see and change your plan, so only send it to people at home.", html:`<p class="code">${esc(session.code)}</p>`,
        more:[{ label:"Send an invite", tone:"main", async run(){
          const text = "Join our plan on Our Week";
          if(navigator.share){ try { await navigator.share({ title:"Our Week", text, url:inviteLink() }); } catch(e){ return ""; } return; }
          return await app.copy(inviteLink()) ? "Link copied." : "Couldn't copy on this phone. Read out the code instead.";
        } }, { label:"Copy the code", async run(){ return await app.copy(session.code) ? "Copied." : "Couldn't copy on this phone."; } }] });
    },
    backup(){
      openSheet({ title:"Back up or restore", lead:"A backup is one file with everything in it, for the week and the kitchen.", more:[{ label:"Download a backup", tone:"main", run(){
          const { "meta:mk2copy":copy, ...items } = app.plan.items, url = URL.createObjectURL(new Blob([JSON.stringify({ app:"our-week", version:2, exportedAt:new Date().toISOString(), items, kitchen:app.state })], { type:"application/json" }));
          const a = Object.assign(document.createElement("a"), { href:url, download:`our-week-backup-${todayISO()}.json` });
          a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
        } }, { label:"Restore from a file", async run(){
          const text = await app.file(); if(text==null) return "";
          let old = null; try { old = readBackup(JSON.parse(text)); } catch(e){}
          if(!old) return "That isn't an Our Week backup.";
          restore(old);
        } }] });
    },
    import(){
      openSheet({ title:"Import tasks", lead:"One job per line. Add a day at the end if it has one, such as \"Rake the lawn on Saturday\".", fields:[{ name:"text", label:"Jobs", type:"area", rows:6 }], saveLabel:"Add them",
        save:v => bringIn(v.text), more:[{ label:"Choose a file", async run(){ const text = await app.file(); return text==null ? "" : bringIn(text); } }] });
    },
    leave(){
      let warned = false;
      ask("Leave on this phone?", "This takes the plan off this phone. The plan itself stays, and you can join again with the code.", "Leave", async () => {
        if(!warned && !await allSent()){ warned = true; return "Some changes haven't been sent yet and would be lost. Wait for a signal to keep them, or press Leave again."; }
        app.leave();
      });
    },
    leaveNow(){ app.leave(); },
    print(){ app.print(); },
  };

  function bringIn(text){
    let list = null; try { list = JSON.parse(text); } catch(e){}
    if(list && readBackup(list)) return void restore(readBackup(list));
    if(!Array.isArray(list)) list = text.split("\n").map(s => s.replace(/^[-*•]\s*/, "").trim()).filter(Boolean);
    const steps = importTasks(app.plan, list);
    if(!steps.length) return "Nothing to add there.";
    app.week(steps, `Added ${count(steps.length, "job")}`);
  }
  function restore({ items, kitchen }){
    const steps = restoreItems(items).filter(s => !s.put.id.startsWith("meta:mk2"));
    ask("Restore this backup?", `Puts back ${count(steps.length, "thing")} on the Week side${kitchen ? " and the kitchen as it was" : ""}. Anything added since then stays.`, "Restore it", () => {
      if(steps.length) app.week(steps); if(kitchen) app.cook(k => putBack(k.state, kitchen)); app.toast("Restored");
    });
  }
}
