// Service worker: app offline openen, pushmeldingen tonen en updates (zie update.js)
const VERSIE = "3.4";                      // gelijk houden met versie.json
const CACHE = "aquarium-v" + VERSIE;
const SHELL = ["./", "index.html", "beheer.html", "css/app.css", "js/config.js", "js/logic.js", "js/anim.js", "js/bewoners.js", "js/jayden.js", "js/beheer.js",
  "manifest.webmanifest", "manifest-beheer.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/badge-96.png"];

// Welke versie heeft de gebruiker goedgekeurd? Bewaard in de cache-opslag.
const AKKOORD = "/__aquarium-akkoord";
const leesAkkoord = () => caches.open("aquarium-meta").then(c => c.match(AKKOORD)).then(r => r ? r.text() : "").catch(() => "");
const zetAkkoord = v => caches.open("aquarium-meta").then(c => c.put(AKKOORD, new Response(v))).catch(() => {});

// Nieuwe versie wordt meteen actief (skipWaiting); update.js laat dan een balk "Bijwerken" (= herladen) zien
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const ks = await caches.keys();
    await Promise.all(ks.filter(k => k !== CACHE && k !== "aquarium-meta").map(k => caches.delete(k)));
    if (!(await leesAkkoord())) await zetAkkoord(VERSIE);   // allereerste installatie: meteen goedgekeurd
    await self.clients.claim();
  })());
});

self.addEventListener("message", e => {
  const d = e.data || {}, port = e.ports && e.ports[0];
  const antwoord = v => { if (port) port.postMessage(v); };
  if (d.type === "GET_VERSION") antwoord(VERSIE);
  else if (d.type === "STATUS") e.waitUntil(zetAkkoord(VERSIE).then(() => antwoord({ versie: VERSIE, akkoord: VERSIE })));   // oude update.js: nooit meer een balk door "niet goedgekeurd"
  else if (d.type === "BIJWERKEN") e.waitUntil(zetAkkoord(VERSIE).then(() => self.skipWaiting()).then(() => antwoord(true)));
});

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;   // Supabase e.d. altijd live
  // Eerst netwerk (zodat updates meteen binnenkomen), anders uit de cache
  // cache: "no-cache" = altijd bij de server navragen of het bestand veranderd is (anders kan de browser
  // een nieuwe pagina met een oud script combineren)
  let req = e.request; try { req = new Request(e.request, { cache: "no-cache" }); } catch (_) {}
  e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});

self.addEventListener("push", e => {
  let d = {}; try { d = e.data.json(); } catch (_) { d = { title: "Aquarium", body: e.data ? e.data.text() : "" }; }
  self.clients.matchAll({ type: "window" }).then(list => list.forEach(c => c.postMessage({ type: "aq-push" })));
  e.waitUntil(self.registration.showNotification(d.title || "Aquarium", {
    body: d.body || "", icon: "icons/icon-192.png", badge: "icons/badge-96.png", tag: d.tag, renotify: true,
    data: { url: d.url || "./" }, vibrate: [120, 60, 120]
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const same = list.find(c => c.url.split("#")[0] === url.split("#")[0]);
    if (same) { same.navigate(url).catch(() => {}); return same.focus(); }
    return self.clients.openWindow(url);
  }));
});
