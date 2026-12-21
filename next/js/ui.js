/* Small building blocks the screens share. Everything here returns HTML text;
   anything a person typed must go through esc() first. Buttons say what they do
   with data-act and data-value, and app.js carries it out. */
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));

const ICONS = {
  check:'<path d="M5 13l4 4L19 7"/>',
  today:'<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>',
  week:'<rect x="4" y="5" width="16" height="16" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  list:'<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  kitchen:'<path d="M4 10h16v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM2 10h20M9 6V3M15 6V3"/>',
  child:'<circle cx="12" cy="5" r="2.4"/><path d="M12 7.4V15M8 10.5h8M12 15l-2.5 5M12 15l2.5 5"/>',
  note:'<path d="M4 4h16v11l-5 5H4zM20 15h-5v5"/>',
  settings:'<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/>',
  down:'<path d="m6 9 6 6 6-6"/>', up:'<path d="m6 15 6-6 6 6"/>', right:'<path d="m9 18 6-6-6-6"/>', left:'<path d="m15 18-6-6 6-6"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', close:'<path d="M6 6l12 12M18 6 6 18"/>',
  camera:'<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  chart:'<path d="M5 20V10M12 20V4M19 20v-7"/>',
};
export const icon = (name, size=22, width=2) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
/* the attributes that make something do something: does("tick", id, { on:iso }) */
export const does = (act, value="", more={}) => `data-act="${act}" data-value="${esc(value)}"${Object.entries(more).map(([k,v]) => v==null ? "" : ` data-${k}="${esc(v)}"`).join("")}`;

export const header = ({ title, sub="", right="", below="", tone="" }) => `<header class="${tone}"><div class="headrow"><div class="headtext"><h1>${title}</h1><p>${sub}</p></div>${right}</div>${below}</header>`;
export const iconLink = (name, label, href, badge=0) => `<a class="hbtn" href="${href}" aria-label="${esc(label)}">${icon(name)}${badge ? `<span class="badge">${badge}</span>` : ""}</a>`;
export const iconButton = (name, label, attrs) => `<button class="hbtn" ${attrs} aria-label="${esc(label)}">${icon(name)}</button>`;
export const addButton = (value="", label="Add", more) => iconButton("plus", label, does("add", value, more));
export const textLink = (label, href) => `<a class="hbtn text" href="${href}">${label}</a>`;
export const segments = (items, on) => `<nav class="segs" aria-label="Sections">${items.map(([label, href]) => `<a href="${href}"${label===on ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</nav>`;
export const chips = (act, items, on) => `<div class="chips">${items.map(([value, label]) => `<button ${does(act, value)} aria-pressed="${value===on}">${esc(label)}</button>`).join("")}</div>`;
export const heading = (text, side="") => `<div class="h2"><h2>${text}</h2>${side ? `<span>${side}</span>` : ""}</div>`;
export const empty = (title, text) => `<div class="empty"><b>${title}</b><p>${text}</p></div>`;
/* a coloured block; one with attrs can be tapped */
export const card = (tone, title, text="", attrs="") => `<${attrs ? "button" : "div"} class="card ${tone}" ${attrs}><b>${title}</b>${text ? `<span>${text}</span>` : ""}</${attrs ? "button" : "div"}>`;
export const button = (label, attrs, cls="") => `<button class="btn ${cls}" ${attrs}>${label}</button>`;
export const buttons = (...list) => `<div class="btns">${list.filter(Boolean).join("")}</div>`;
export const fold = (key, open, title, side, body, cls="") => `<section class="fold ${cls}"><button ${does("fold", key)} aria-expanded="${open}"><b>${title}</b><span>${side}</span>${icon("down", 18)}</button>${open ? body : ""}</section>`;
/* a settings line that opens something, or carries a control on its right */
export const line = (title, sub, { href="", attrs="", right="" }={}) => {
  const text = `<span class="what"><b>${title}</b>${sub ? `<span>${sub}</span>` : ""}</span>`;
  if(right) return `<div class="line-row">${attrs ? `<button class="grow" ${attrs}>${text}</button>` : text}${right}</div>`;
  return href ? `<a class="line-row" href="${href}">${text}${icon("right", 18)}</a>` : `<button class="line-row" ${attrs}>${text}${icon("right", 18)}</button>`;
};
export const toggle = (label, on, attrs) => `<button class="switch" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" ${attrs}><span></span></button>`;
export const stepper = (name, value, less, more) => `<div class="stepper"><button ${less} aria-label="Less ${esc(name)}">−</button><span>${esc(value)}</span><button ${more} aria-label="More ${esc(name)}">+</button></div>`;
/* a one-line box with a button beside it; app.js handles it by its id */
export const addBar = (id, label, value="", button="Add") => `<form class="addbar" id="${id}"><input id="${id}-text" name="text" aria-label="${esc(label)}" placeholder="${esc(label)}" value="${esc(value)}" autocomplete="off" enterkeyhint="done">${button ? `<button>${button}</button>` : ""}</form>`;

/* The circle that says whose job it is. Two people whose names start alike get two letters. */
export function whoMark(plan, who, done){
  if(done) return `<span class="mark done">${icon("check", 16, 3)}</span>`;
  const m = plan.member(who);
  if(!m) return '<span class="mark all"></span>';
  const first = m.name.slice(0,1).toUpperCase();
  const clash = plan.members.some(x => x.id!==m.id && x.name.slice(0,1).toUpperCase()===first);
  return `<span class="mark c${m.color}">${esc(clash ? m.name.slice(0,2) : first)}</span>`;
}
/* tick and edit are what tapping the circle and the words do; href replaces edit */
export const job = (plan, { who, text, done=false, side="", href="", tick, edit }) => {
  const label = `${text}, ${plan.nameOf(who)}`;
  return `<li class="job${done ? " done" : ""}"><button class="tick" ${tick} role="checkbox" aria-checked="${!!done}" aria-label="${esc(label)}">${whoMark(plan, who, done)}</button>${
    href ? `<a class="what" href="${href}" ${edit||""}>${esc(text)}</a>` : `<button class="what" ${edit}>${esc(text)}</button>`}${side ? `<span class="side">${esc(side)}</span>` : ""}</li>`;
};
export const jobs = rows => rows.length ? `<ul class="jobs">${rows.join("")}</ul>` : "";
export const count = (n, one, many=one+"s") => n+" "+(n===1 ? one : many);
export const sentence = names => names.length<2 ? names.join("") : names.slice(0,-1).join(", ")+" and "+names[names.length-1];
