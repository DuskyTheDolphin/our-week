/* Our Week Mk 2 — offline cache for next/ only.
   Bump CACHE when you change files so phones pick up the update. The current
   app at ../ has its own worker; each one clears only its own old caches. */
const PREFIX = "our-week-next-";
const CACHE = PREFIX+"v1";
const ASSETS = ["./", "style.css", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png",
  "js/app.js", "js/dates.js", "js/firebase.js", "js/kitchen.js", "js/plan.js", "js/store.js", "js/ui.js", "js/views.js"];
/* pinned libraries and the font: safe to keep once fetched */
const CDN_ASSETS = ["https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js", "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"];
const CDN_HOSTS = ["www.gstatic.com", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", e => e.waitUntil(
  caches.open(CACHE).then(async c => {
    await c.addAll(ASSETS.map(url => new Request(url, { cache:"reload" })));
    await c.addAll(CDN_ASSETS).catch(() => {});       // saved on the next visit instead
  }).then(() => self.skipWaiting())));

self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k!==CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));

self.addEventListener("fetch", e => {
  const { request } = e, url = new URL(request.url);
  if(request.method!=="GET") return;
  const save = (cache, res) => { if(res.ok) cache.put(request, res.clone()).catch(() => {}); return res; };
  if(url.origin!==location.origin){
    if(CDN_HOSTS.includes(url.hostname)) e.respondWith(caches.open(CACHE).then(async c =>
      (await c.match(request)) || save(c, await fetch(request))));
    return;                                   // the database always goes to the network
  }
  /* newest files first, saved ones when there's no signal */
  e.respondWith(caches.open(CACHE).then(c => fetch(request).then(res => save(c, res))
    .catch(async err => { const hit = await c.match(request, { ignoreSearch:true }) || (request.mode==="navigate" && await c.match("./")); if(hit) return hit; throw err; })));
});
