// Updatemelding. De nieuwe versie wordt meteen op de achtergrond actief (zie sw.js).
// Zodra dat gebeurt, verschijnt een balk: "Nieuwe versie (x.y) staat klaar" met "Bijwerken" (= herladen).
// Er is dus geen goedkeuring meer nodig die kan blijven hangen.
(function () {
  "use strict";
  if (!("serviceWorker" in navigator)) return;

  const CHECK_ELK = 30 * 60 * 1000; // elk half uur kijken
  const hadController = !!navigator.serviceWorker.controller;   // eerste installatie: geen balk
  let herladen = false;

  const css = `
    #update-balk{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:99999;
      display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:16px;background:#12385c;color:#fff;
      box-shadow:0 8px 28px rgba(0,0,0,.3);transform:translateY(160%);transition:transform .35s ease;max-width:560px;margin:0 auto;
      font-family:inherit}
    #update-balk.zichtbaar{transform:translateY(0)}
    #update-balk .vis{width:40px;height:40px;border-radius:10px;flex:none}
    #update-balk .tekst{flex:1;min-width:0}
    #update-balk .titel{font-weight:700}
    #update-balk .nieuw{opacity:.85;font-size:13px;margin-top:2px}
    #update-balk button{border:0;border-radius:99px;padding:9px 14px;font:inherit;font-weight:700;cursor:pointer}
    #update-balk .bijwerken{background:#ffb347;color:#3a2000}
    #update-balk .later{background:transparent;color:inherit;opacity:.75;padding:9px 4px}`;

  function vraag(worker, bericht) {
    return new Promise(klaar => {
      if (!worker) return klaar(null);
      const k = new MessageChannel(); let af = false;
      k.port1.onmessage = e => { af = true; klaar(e.data); };
      setTimeout(() => { if (!af) klaar(null); }, 3000);
      try { worker.postMessage(bericht, [k.port2]); } catch (x) { klaar(null); }
    });
  }

  let gewenst = false;
  function toonBalk() {
    if (herladen) return;
    gewenst = true;
    let balk = document.getElementById("update-balk");
    if (balk) { balk.classList.add("zichtbaar"); return; }
    const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    balk = document.createElement("div");
    balk.id = "update-balk"; balk.setAttribute("role", "status");
    balk.innerHTML = '<img class="vis" src="icons/goudvis-192.png" alt="" onerror="this.remove()"><div class="tekst"><div class="titel">Nieuwe versie staat klaar</div><div class="nieuw"></div></div>' +
      '<button class="later" type="button">Later</button><button class="bijwerken" type="button">Bijwerken</button>';
    document.body.appendChild(balk);
    fetch("versie.json", { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(info => {
      if (!info) return;
      if (info.versie) balk.querySelector(".titel").textContent = "Nieuwe versie staat klaar (" + info.versie + ")";
      if (info.nieuw) balk.querySelector(".nieuw").textContent = info.nieuw;
    }).catch(() => {});
    // De nieuwe versie is al actief: herladen is genoeg
    balk.querySelector(".bijwerken").addEventListener("click", () => {
      herladen = true; balk.querySelector(".bijwerken").textContent = "Bezig…"; location.reload();
    });
    balk.querySelector(".later").addEventListener("click", () => { gewenst = false; balk.classList.remove("zichtbaar"); });
    requestAnimationFrame(() => requestAnimationFrame(() => balk.classList.add("zichtbaar")));
  }

  // Een nieuwe versie heeft het overgenomen terwijl de app open was → balk tonen
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController) toonBalk(); toonVersie(); });

  // Hangt er nog een wachtende versie van vóór deze regeling? Die meteen actief maken.
  function ontstop(reg) {
    if (reg && reg.waiting) vraag(reg.waiting, { type: "BIJWERKEN" });
  }

  // Versienummer tonen in elk element met id="app-versie" of class="app-versie"
  let versie = "";
  function vulVersie() {
    if (!versie) return;
    document.querySelectorAll("#app-versie, .app-versie").forEach(el => {
      const t = "Versie " + versie; if (el.textContent !== t) el.textContent = t;
    });
  }
  async function toonVersie() {
    const v = await vraag(navigator.serviceWorker.controller, { type: "GET_VERSION" });
    if (v) { versie = v; vulVersie(); }
  }
  // Tekent de pagina zichzelf opnieuw en is de balk daardoor weg? Dan terugzetten.
  function bewaak() { if (gewenst && document.body && !document.getElementById("update-balk")) toonBalk(); }
  new MutationObserver(() => { vulVersie(); bewaak(); }).observe(document.documentElement, { childList: true, subtree: true });

  // Zelf ook registreren (zelfde bestand, dus geen dubbele service worker)
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});

  navigator.serviceWorker.ready.then(reg => {
    ontstop(reg);
    reg.addEventListener("updatefound", () => {
      const w = reg.installing;
      if (w) w.addEventListener("statechange", () => { if (w.state === "installed") ontstop(reg); });
    });
    toonVersie();
    reg.update().catch(() => {});
    setInterval(() => reg.update().catch(() => {}), CHECK_ELK);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") { reg.update().catch(() => {}); ontstop(reg); }
    });
  });
})();
