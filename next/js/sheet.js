/* The panel that slides up to add or change something.
 *
 * openSheet({ title, lead, fields, html, save, saveLabel, more, onChange })
 *   fields   what to fill in: { name, label, type, value, options, hint, placeholder, show(values) }
 *            type is text, area, number, date, time, select, chips, days (pick several),
 *            check or note (a line of text that onChange fills in)
 *   html     anything else, below the fields
 *   save     gets the values and the form. A returned string is a problem to show; the sheet stays open
 *   more     other buttons: { label, run(values), tone }, same rule for what run returns
 *   onChange gets (values, name) as someone types, and can return fields to set */
import { say } from "./errors.js";
import { does, esc, icon } from "./ui.js";

const box = document.getElementById("sheet");
let now = null;

const option = ([value, label], on) => `<option value="${esc(value)}"${value===on ? " selected" : ""}>${esc(label)}</option>`;
function input(f){
  if(f.type==="note") return `<p class="goes" id="f-${f.name}" aria-live="polite"></p>`;
  const id = "f-"+f.name, attrs = `id="${id}" name="${f.name}"`;
  const hint = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : "";
  if(f.type==="area") return `<textarea ${attrs}${hint} rows="${f.rows||4}">${esc(f.value)}</textarea>`;
  if(f.type==="select") return `<select ${attrs}>${f.options.map(o => option(o, f.value)).join("")}</select>`;
  if(f.type==="chips" || f.type==="days") return `<div class="chips" role="group" aria-labelledby="l-${f.name}">${f.options.map(([value, label]) =>
    `<label class="chip"><input type="${f.type==="chips" ? "radio" : "checkbox"}" name="${f.name}" value="${esc(value)}"${(f.type==="chips" ? value===f.value : (f.value||[]).includes(value)) ? " checked" : ""}><span>${esc(label)}</span></label>`).join("")}</div>`;
  const kind = f.type==="number" ? 'type="text" inputmode="decimal"' : `type="${f.type||"text"}"`;
  return `<input ${attrs} ${kind}${hint} value="${esc(f.value)}" autocomplete="off">`;
}
const field = f => f.type==="check"
  ? `<label class="check" data-field="${f.name}"><input type="checkbox" name="${f.name}"${f.value ? " checked" : ""}><span>${esc(f.label)}${f.hint ? `<small>${esc(f.hint)}</small>` : ""}</span></label>`
  : `<div class="field" data-field="${f.name}">${["chips","days","note"].includes(f.type) ? `<b id="l-${f.name}">${esc(f.label)}</b>` : `<label for="f-${f.name}">${esc(f.label)}</label>`}${input(f)}${f.hint ? `<small>${esc(f.hint)}</small>` : ""}</div>`;

function values(){
  const form = box.querySelector("form"), out = {};
  now.fields.filter(f => f.type!=="note").forEach(f => {
    const el = form.elements[f.name];
    out[f.name] = f.type==="check" ? el.checked : f.type==="days" ? [...form.querySelectorAll(`[name="${f.name}"]:checked`)].map(x => x.value) : String(el.value||"").trim();
  });
  return out;
}
function set(name, value){
  const el = box.querySelector("form").elements[name], f = now.fields.find(x => x.name===name);
  if(f.type==="note") box.querySelector("#f-"+name).textContent = value;
  else if(f.type==="check") el.checked = !!value; else el.value = value ?? "";
}
function refresh(){
  const v = values();
  now.fields.forEach(f => { if(f.show) box.querySelector(`[data-field="${f.name}"]`).hidden = !f.show(v); });
}
export function openSheet(sheet){
  now = { fields:[], more:[], saveLabel:"Save", ...sheet };
  const main = now.fields.filter(f => !f.extra), extra = now.fields.filter(f => f.extra);
  box.innerHTML = `<form method="dialog" novalidate><div class="sheethead"><h2 id="sheet-title">${esc(now.title)}</h2><button type="button" class="round" ${does("closeSheet")} aria-label="Close">${icon("close", 20)}</button></div>
    <div class="sheetbody">${now.lead ? `<p>${esc(now.lead)}</p>` : ""}${main.map(field).join("")}${extra.length ? `<details><summary>${esc(now.extraLabel||"More")}</summary>${extra.map(field).join("")}</details>` : ""}${(now.html||"").replaceAll("<button ", '<button type="button" ')}</div>
    <div class="sheetfoot"><p class="problem" role="alert"></p>${now.save ? `<button class="btn main">${esc(now.saveLabel)}</button>` : ""}${
      now.more.length ? `<div class="btns">${now.more.map((m,i) => `<button type="button" class="btn ${m.tone||""}" ${does("sheetMore", i)}>${esc(m.label)}</button>`).join("")}</div>` : ""}</div></form>`;
  if(!box.open) box.showModal();
  box.querySelector(".sheetbody").scrollTop = 0;
  if(now.onChange) change("");
  refresh();
  const first = now.focus && box.querySelector("#f-"+now.focus);
  if(first) first.focus(); else box.querySelector("#sheet-title").focus?.();
}
export const closeSheet = () => { if(box.open) box.close(); };
export const sheetOpen = () => box.open;

async function run(fn, pressed){
  const mine = now, says = box.querySelector(".problem");
  if(mine.busy) return;
  mine.busy = true; says.textContent = "";
  if(pressed) pressed.setAttribute("aria-busy", "true");
  let problem;
  try { problem = await fn(values(), box.querySelector("form")); } catch(e){ problem = say(e); }
  mine.busy = false;
  if(now!==mine) return;                            // closed, or it opened another sheet
  if(pressed) pressed.removeAttribute("aria-busy");
  if(typeof problem==="string") says.textContent = problem; else closeSheet();
}
export const sheetMore = (i, _, button) => run(now.more[i].run, button);
function change(name){
  const next = now.onChange && now.onChange(values(), name);
  if(next) Object.entries(next).forEach(([k, v]) => set(k, v));
}
box.addEventListener("submit", e => { e.preventDefault(); if(now.save) run(now.save, e.submitter); });
box.addEventListener("input", e => { change(e.target.name); refresh(); });
box.addEventListener("click", e => { if(e.target===box) closeSheet(); });          // a tap outside the panel
box.addEventListener("close", () => { if(!box.open){ box.innerHTML = ""; now = null; } });

/* asks before something that can't be taken back */
export const ask = (title, lead, label, run) => openSheet({ title, lead, saveLabel:label, save:run });
