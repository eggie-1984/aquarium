// Jayden-app: afvinken, metingen invullen, meldingen en installeren
{
const $ = s => document.querySelector(s);
const sb = AQ.client();
let S = { settings: { tank_name: "Mijn aquarium", liters: 54 }, tasks: [], comps: [], meas: [], bew: null };
let loaded = false, ME = null;
const myName = () => (ME && ME.name) || "kanjer";

function toast(m) { const t = $("#toast"); t.textContent = m; t.style.display = "block"; clearTimeout(t._t); t._t = setTimeout(() => t.style.display = "none", 2600); }

async function load() {
  if (!sb || !ME) return;
  const td = AQ.today();
  const [st, ta, co, me] = await Promise.all([
    sb.from("aq_settings").select("*").eq("id", 1).single(),
    sb.from("aq_tasks").select("*").eq("active", true).order("sort"),
    sb.from("aq_completions").select("*").eq("done_on", td),
    sb.from("aq_measurements").select("*").order("measured_on", { ascending: false }).order("id", { ascending: false }).limit(20)
  ]);
  if (ta.error) { toast("Geen verbinding. Probeer het zo nog eens."); return; }
  if (st.data) S.settings = st.data;
  AQ.setDefs(S.settings);
  S.tasks = ta.data; S.comps = co.data || []; S.meas = (me.data || []).map(AQ.flat);
  try { S.bew = await AQB.laad(sb); } catch (e) { S.bew = null; }   // null = tabel bestaat nog niet
  S.bord = await bordOpen(td);
  loaded = true; render();
}

// ---- Planbord: is alles van vandaag klaar en hangt de magneet daar nog op "nog doen"? Dan sturen we hem naar het bord.
// Alleen lezen: de magneet verschuift hij zelf op het planbord. Welke magneet dit is, staat in Planbord beheer ("zelf:alles").
const BORD_URL = "../planbord/?aquarium";
async function bordOpen(td) {
  try {
    const nu = S.tasks.map(t => AQ.status(t, S.comps)).filter(s => s.on);
    if (!nu.length || !nu.every(s => s.done)) return null;
    const { data: items } = await sb.from("pb_items").select("id,day,days,from_day,until_day,skip").eq("aq_task", "zelf:alles").eq("tick", true);
    const dow = new Date(td + "T12:00").getDay();
    const hier = (items || []).filter(i => !(i.skip || []).includes(td) && (i.days ? i.days.includes(dow) && i.from_day <= td && (!i.until_day || td <= i.until_day) : i.day === td));
    if (!hier.length) return null;
    const [d, st] = await Promise.all([sb.from("pb_done").select("item_id").eq("day", td).in("item_id", hier.map(i => i.id)), sb.from("pb_settings").select("kid_name,texts").eq("id", 1).single()]);
    if (d.error || hier.every(i => d.data.some(x => x.item_id === i.id))) return null;
    const s = st.data || {};
    return { tekst: ((s.texts || {}).aquarium || "Alles in het aquarium is klaar! Schuif nu je magneet naar klaar.").replaceAll("{naam}", s.kid_name || myName()) };
  } catch (e) { return null; }       // planbord niet bereikbaar: de aquarium-app werkt gewoon door
}
const bordKnop = () => `<a class="btn" href="${BORD_URL}" style="font-size:20px;min-height:60px;width:100%;box-sizing:border-box">Naar mijn planbord</a>`;
function naarBord() {
  const ov = document.createElement("div");
  ov.className = "modal on"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-label", "Naar mijn planbord");
  ov.innerHTML = `<div class="card" style="text-align:center"><h2 style="margin:0 0 6px">Alles klaar!</h2><p style="font-size:18px;margin:0 0 16px">${AQ.esc(S.bord.tekst)}</p>${bordKnop()}<button class="btn ghost" type="button" data-later style="margin-top:12px;min-height:44px">Straks</button></div>`;
  const sluit = () => { ov.remove(); document.removeEventListener("keydown", esc); }, esc = e => { if (e.key === "Escape") sluit(); };
  ov.addEventListener("click", e => { if (e.target.closest("[data-later]")) sluit(); });
  document.addEventListener("keydown", esc); document.body.appendChild(ov); ov.querySelector("a").focus();
}

function taskCard(t, maint) {
  const s = AQ.status(t, S.comps), d = AQ.dueText(s);
  let extra = "";
  if (t.kind === "interval") {
    const pct = s.done ? 100 : Math.max(0, Math.min(100, (t.every_days - Math.max(s.left, 0)) / t.every_days * 100));
    extra = `<div class="meta ${d.cls}">${d.txt}</div>${maint ? `<div class="bar"><i style="width:${pct}%"></i></div><div class="hint">${AQ.every(t.every_days)}</div>` : ""}`;
  }
  return `<button class="card task${s.done ? " done" : ""}" data-id="${t.id}"><span class="ck">${s.done ? "✓" : ""}</span><span style="flex:1"><h3>${AQ.esc(t.title)}</h3><p>${AQ.esc(t.description)}</p>${extra}</span></button>`;
}

function render() {
  const td = AQ.today(), dow = new Date().getDay(), kid = myName();
  $("#title").textContent = S.settings.tank_name; document.title = S.settings.tank_name;
  $("#date").textContent = AQ.nice(td, true);
  $("#kwart").textContent = Math.round((S.settings.liters || 54) / 4);
  const now = S.tasks.filter(t => AQ.status(t, S.comps).on);
  const done = now.filter(t => AQ.status(t, S.comps).done).length;
  $("#prog").textContent = !now.length ? "Vandaag niets te doen" : done >= now.length ? "Alles klaar voor vandaag!" : `Vandaag ${done} van ${now.length} klaar`;
  const feed = S.tasks.find(t => t.anim === "vis" && t.kind === "dagelijks");
  let h = feed && !(feed.days || []).includes(dow) ? `<div class="card fast"><h3>Vastendag</h3><p style="margin:4px 0 0">Vandaag krijgen de vissen geen eten. Dat is gezond voor hun buikjes en houdt het water schoon.</p></div>` : "";
  if (S.bord) h = `<div class="card"><p style="margin:0 0 12px;font-weight:700">${AQ.esc(S.bord.tekst)}</p>${bordKnop()}</div>` + h;
  h += now.map(t => taskCard(t)).join("") || `<div class="card empty">Niks te doen vandaag. Geniet van je aquarium, ${AQ.esc(kid)}!</div>`;
  $("#today").innerHTML = h;
  // Binnenkort: onderhoud van de komende 7 dagen; is er niets, dan in elk geval de eerstvolgende
  const later = S.tasks.filter(t => t.kind === "interval" && !AQ.status(t, S.comps).on)
    .sort((a, b) => AQ.status(a, S.comps).left - AQ.status(b, S.comps).left);
  const soon = later.filter(t => AQ.status(t, S.comps).left <= 7);
  $("#soon").innerHTML = (soon.length ? soon : later.slice(0, 1)).map(t => taskCard(t)).join("")
    || `<div class="card empty">${loaded ? "Er staat geen onderhoud gepland." : "Laden…"}</div>`;
  $("#maint").innerHTML = S.tasks.filter(t => t.kind === "interval").sort((a, b) => AQ.status(a, S.comps).left - AQ.status(b, S.comps).left).map(t => taskCard(t, true)).join("");
  renderFields(); renderWater(); renderBew();
}

function renderBew() {
  const el = $("#bewoners"); if (!el) return;
  el.hidden = S.bew === null;
  if (S.bew === null) return;
  const lijst = S.bew.filter(r => r.aantal > 0);
  el.innerHTML = `<h3>Wie zitten er in mijn aquarium?</h3>${lijst.length
    ? `<p style="margin:6px 0 10px">${lijst.map(r => `<b>${r.aantal}</b> ${AQ.esc(r.naam)}`).join(" · ")}</p>`
    : `<p class="hint" style="font-size:15px;margin:6px 0 10px">Nog niets ingevuld. Schrijf op welke dieren erin zitten, dan kun je ze bij het tellen controleren.</p>`}
    <button class="btn ghost" type="button" id="btnBew">${lijst.length ? "Lijst aanpassen" : "Lijst invullen"}</button>`;
}
document.addEventListener("click", async e => {
  if (!e.target.closest("#btnBew") || !sb) return;
  if (await AQB.lijst(sb)) { toast("Lijst opgeslagen"); load(); }
});

function renderWater() {
  const L = S.meas[0];
  if (!L) { $("#latest").innerHTML = ""; $("#hist").innerHTML = '<p class="empty">Nog geen metingen. Doe je eerste test en vul hem hierboven in.</p>'; return; }
  const rows = AQ.shown(S.settings, [L]).filter(p => L[p.k] != null).map(p => { const v = +L[p.k]; return `<div class="res"><span class="dot d-${AQ.stat(p, v)}"></span><div><b>${p.n}: ${v} ${p.u}</b> <span class="hint">(goed: ${AQ.range(p)} ${p.u})</span><div class="hint" style="font-size:15px">${AQ.tip(p, v)}</div>${AQ.adviesHtml(p, v, S.settings.liters)}</div></div>`; }).join("");
  const bad = AQ.PARAMS.some(p => L[p.k] != null && AQ.stat(p, +L[p.k]) === "bad");
  $("#latest").innerHTML = `<div class="card"><h3>Laatste meting · ${AQ.nice(L.measured_on)}</h3>${bad ? '<p class="late" style="font-weight:700;margin:6px 0">Let op: er is iets niet goed. Doe vandaag wat er staat en vraag papa mee te kijken.</p>' : ""}${rows}${L.note ? `<p class="hint">Notitie: ${AQ.esc(L.note)}</p>` : ""}</div>`;
  $("#hist").innerHTML = `<table><thead><tr><th>Datum</th>${AQ.shown(S.settings, S.meas).map(p => `<th>${p.n}</th>`).join("")}</tr></thead><tbody>${S.meas.map(r => `<tr><td>${AQ.nice(r.measured_on)}</td>${AQ.shown(S.settings, S.meas).map(p => r[p.k] == null ? "<td>–</td>" : `<td class="c-${AQ.stat(p, +r[p.k])}">${+r[p.k]}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

const MSG = (scene, kid, t) =>
  scene === "vis" ? { title: "Mmm, lekker!", sub: `Dank je wel, ${kid}!` } :
  scene === "garnalen" ? { title: "De garnalen smullen!", sub: `Goed gedaan, ${kid}!` } :
  { title: "Duim omhoog!", sub: `${t.title}: klaar. Goed gedaan, ${kid}!` };

// Eerst invullen: temperatuur of alle waterwaardes. Geeft de opgeslagen meting terug, of null als hij sluit.
function vraagMeting(t, soort) {
  return new Promise(klaar => {
    // Water testen = de waardes van de teststrip (temperatuur heeft een eigen taak)
    const velden = soort === "temp" ? AQ.PARAMS.filter(p => p.k === "temp") : AQ.measured(S.settings).filter(p => p.k !== "temp");
    if (!velden.length) velden.push(...AQ.PARAMS.filter(p => p.k !== "temp"));
    const ov = document.createElement("div");
    ov.className = "modal on"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true");
    ov.innerHTML = `<form class="card">
      <h2 style="margin:0 0 6px">${AQ.esc(t.title)}</h2>
      <p class="hint" style="font-size:15px;margin:0 0 12px">${soort === "temp" ? "Kijk op de thermometer en vul de temperatuur in." : "Doe de test en tik bij elke rij de kleur aan die het meest lijkt op je teststrip, of typ het getal. Overslaan mag."}</p>
      <div class="grid">${velden.map(p => AQ.field(p, "m", "", soort === "temp" ? "required" : "")).join("")}</div>
      ${soort === "water" ? `<label for="m-note" style="margin-top:10px">Notitie <span class="hint">(mag leeg)</span></label><input id="m-note" maxlength="300">` : ""}
      <p class="late" id="m-err" style="font-weight:700;min-height:1em;margin:8px 0"></p>
      <div class="row"><button class="btn" type="submit" style="flex:1">Opslaan en afvinken</button><button class="btn ghost" type="button" data-nee style="min-height:44px">Annuleren</button></div></form>`;
    const sluit = v => { ov.remove(); klaar(v); };
    ov.addEventListener("click", e => { if (e.target.closest("[data-nee]") || e.target === ov) sluit(null); });
    ov.querySelector("form").addEventListener("submit", async e => {
      e.preventDefault();
      const r = { measured_on: AQ.today(), note: (ov.querySelector("#m-note")?.value || "").trim() || null }; let any = false;
      for (const p of velden) { const v = ov.querySelector("#m-" + p.k).value.replace(",", ".").trim(); if (v !== "") { if (isNaN(+v)) { ov.querySelector("#m-err").textContent = `${p.n}: vul een getal in.`; return; } r[p.k] = +v; any = true; } }
      if (!any) { ov.querySelector("#m-err").textContent = "Vul minstens één waarde in."; return; }
      const knop = ov.querySelector("button[type=submit]"); knop.disabled = true;
      const { error } = await sb.from("aq_measurements").insert(AQ.split(r));
      if (error) { knop.disabled = false; ov.querySelector("#m-err").textContent = "Opslaan lukte niet. Heb je internet?"; return; }
      sluit(r);
    });
    document.body.appendChild(ov);
    (soort === "temp" ? ov.querySelector("input") : ov.querySelector(".chip"))?.focus();   // geen toetsenbord bij kleuren
  });
}

// Bevestigen voordat een afgevinkte taak weer open gezet wordt
function vraagZeker(t, s) {
  return new Promise(klaar => {
    const ov = document.createElement("div");
    ov.className = "modal on"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true");
    const wie = s.row && s.row.done_by_name ? ` door ${AQ.esc(s.row.done_by_name)}` : "";
    const hoe = s.row && s.row.done_at ? ` om ${AQ.time(s.row.done_at)}` : "";
    ov.innerHTML = `<div class="card" style="text-align:center">
      <h2 style="margin:0 0 6px">Weer uitvinken?</h2>
      <p style="margin:0 0 6px"><b>${AQ.esc(t.title)}</b> is vandaag al gedaan${wie}${hoe}.</p>
      <p class="hint" style="font-size:15px;margin:0 0 16px">Wil je het echt weer open zetten? Doe dat alleen als het nog niet gedaan is.</p>
      <div class="row" style="justify-content:center"><button class="btn" type="button" data-nee style="flex:1">Nee, laten staan</button><button class="btn ghost" type="button" data-ja style="flex:1;min-height:44px">Ja, uitvinken</button></div></div>`;
    const sluit = v => { ov.remove(); document.removeEventListener("keydown", esc); klaar(v); };
    const esc = e => { if (e.key === "Escape") sluit(false); };
    ov.addEventListener("click", e => {
      if (e.target.closest("[data-ja]")) sluit(true);
      else if (e.target.closest("[data-nee]") || e.target === ov) sluit(false);
    });
    document.addEventListener("keydown", esc);
    document.body.appendChild(ov);
    ov.querySelector("[data-nee]").focus();
  });
}

document.addEventListener("click", async e => {
  const b = e.target.closest(".task[data-id]"); if (!b || !sb) return;
  const t = S.tasks.find(x => x.id === b.dataset.id), s = AQ.status(t, S.comps);
  if (s.done && !(await vraagZeker(t, s))) return;       // per ongeluk getikt: niets doen
  b.classList.add("busy");
  if (s.done) {
    const { error } = await sb.rpc("aq_undo", { p_id: s.row.id });
    if (error) toast("Dat lukte niet: " + error.message); else toast("Ongedaan gemaakt");
    return load();
  }
  const scene = AQAnim.sceneFor(t);
  let msg = MSG(scene, myName(), t);
  if (scene === "kijken" && S.bew !== null) {
    const r = await AQB.tellen(sb);
    if (!r) { b.classList.remove("busy"); return; }        // gesloten zonder opslaan
    if (!r.alles_er) msg = { title: "Goed gekeken!", sub: `Je telling is opgeslagen. Zeg het even tegen papa, ${myName()}.` };
    else msg = { title: "Iedereen is er!", sub: `Goed geteld, ${myName()}!` };
  }
  const soort = AQ.inputFor(t);
  let nietGoed = [];
  if (soort) {
    const r = await vraagMeting(t, soort);
    if (!r) { b.classList.remove("busy"); return; }        // gesloten zonder invullen: niet afvinken
    nietGoed = AQ.PARAMS.filter(p => r[p.k] != null && AQ.stat(p, r[p.k]) !== "ok");
    msg = soort === "temp" ? { title: "Temperatuur genoteerd!", sub: `${r.temp} °C. Lekker bezig, ${myName()}!` } : { title: "Meting opgeslagen!", sub: `Lekker bezig, ${myName()}!` };
    if (nietGoed.length) msg = { title: "Opgeslagen, maar let op!", sub: `${nietGoed.map(p => p.n).join(", ")} is niet goed. Zo meteen zie je wat je moet doen, ${myName()}.` };
  }
  const anim = AQAnim.play(soort === "temp" ? "temp" : soort === "water" ? "test" : scene, msg);
  const { error } = await sb.rpc("aq_complete", { p_task: t.id });
  if (error) { toast("Opslaan lukte niet. Heb je internet?"); b.classList.remove("busy"); return; }
  await load(); await anim;
  if (S.bord && !nietGoed.length) naarBord();             // alles klaar: door naar het planbord
  if (nietGoed.length) toonWater();                       // meteen het stappenplan laten zien
});
// Naar het tabblad Water en naar het stappenplan scrollen
function toonWater() {
  location.hash = "water";
  setTimeout(() => document.querySelector("#latest .advies")?.scrollIntoView({ behavior: "smooth", block: "center" }), 300);
}

function renderFields() {
  const keep = {}; for (const i of document.querySelectorAll("#fields input")) keep[i.id] = i.value;   // ingevulde waardes niet kwijtraken
  $("#fields").innerHTML = AQ.measured(S.settings).map(p => AQ.field(p, "f", keep["f-" + p.k] || "")).join("");
}
renderFields();
$("#f-date").value = AQ.today(); $("#f-date").max = AQ.today(); $("#f-date").min = AQ.addDays(AQ.today(), -7);
$("#form").addEventListener("submit", async e => {
  e.preventDefault(); if (!sb) return;
  const r = { measured_on: $("#f-date").value || AQ.today(), note: $("#f-note").value.trim() || null }; let any = false;
  for (const p of AQ.PARAMS) { const el = $("#f-" + p.k); if (!el) continue; const v = el.value.replace(",", "."); if (v !== "" && !isNaN(+v)) { r[p.k] = +v; any = true; } }
  if (!any) { toast("Vul minstens één waarde in"); return; }
  $("#btnSave").disabled = true;
  const { error } = await sb.from("aq_measurements").insert(AQ.split(r));
  $("#btnSave").disabled = false;
  if (error) { toast("Opslaan lukte niet: " + error.message); return; }
  for (const i of document.querySelectorAll("#fields input")) i.value = ""; $("#f-note").value = "";
  // Meting via het tabblad Water: taken die op invullen wachten meteen afvinken
  if (r.measured_on === AQ.today()) for (const t of S.tasks) {
    const soort = AQ.inputFor(t), st = AQ.status(t, S.comps);
    if (!soort || st.done || (t.kind === "interval" ? st.left > 2 : !st.on)) continue;
    if (soort === "temp" ? r.temp != null : AQ.PARAMS.some(p => p.k !== "temp" && r[p.k] != null)) await sb.rpc("aq_complete", { p_task: t.id });
  }
  const bad = AQ.PARAMS.some(p => r[p.k] != null && AQ.stat(p, r[p.k]) !== "ok");
  await load();
  if (bad) { toast("Opgeslagen. Kijk even wat er moet gebeuren!"); toonWater(); }
  else {
    const onlyTemp = AQ.PARAMS.every(p => p.k === "temp" ? r.temp != null : r[p.k] == null);   // alleen temperatuur ingevuld
    AQAnim.play(onlyTemp ? "temp" : "test", { title: onlyTemp ? "Temperatuur genoteerd!" : "Meting opgeslagen!", sub: `Lekker bezig, ${myName()}!` });
  }
});

function route() {
  const t = (location.hash || "#vandaag").slice(1), ok = ["vandaag", "onderhoud", "water", "uitleg"].includes(t) ? t : "vandaag";
  document.querySelectorAll("main section").forEach(s => s.classList.toggle("on", s.id === "s-" + ok));
  document.querySelectorAll("#tabs a").forEach(a => a.classList.toggle("on", a.dataset.t === ok));
}
addEventListener("hashchange", route); route();

// ---- Installeren en meldingen ----
let deferred = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferred = e; setup(); });
addEventListener("appinstalled", () => { deferred = null; setup(); });
async function setup() {
  const box = $("#setup"), inst = $("#btnInstall"), push = $("#btnPush");
  const standalone = AQ.isStandalone(), ios = AQ.isIOS();
  const ps = "serviceWorker" in navigator ? await AQ.pushState().catch(() => "niet") : "niet";
  inst.hidden = standalone || !deferred;
  push.hidden = !(ps === "uit") || (ios && !standalone) || !sb || !ME;
  let txt = "Zet de app op je beginscherm en zet meldingen aan, dan krijg je een seintje als je aquarium iets nodig heeft.";
  if (ios && !standalone) txt = "Op een iPhone: tik onderin op het deel-icoon (vierkantje met pijl) en kies 'Zet op beginscherm'. Open daarna de app vanaf je beginscherm om meldingen aan te zetten.";
  else if (ps === "geblokkeerd") txt = "Meldingen staan uit in je instellingen. Zet ze aan bij Instellingen > Meldingen voor deze app.";
  else if (!deferred && !standalone && ps !== "uit") txt = "Installeren: open het menu van je browser (drie puntjes) en kies 'App installeren' of 'Toevoegen aan startscherm'.";
  $("#setupTxt").textContent = txt;
  if (!ME) push.hidden = true;
  // Installeren altijd tonen zolang de app niet geïnstalleerd is (ook vóór het inloggen)
  box.hidden = standalone && (ps === "aan" || ps === "niet" || !ME);
  if (!standalone && !ME) txt = ios ? "Zet de app eerst op je beginscherm: tik onderin op het deel-icoon (vierkantje met pijl) en kies 'Zet op beginscherm'. Open hem daarna vanaf je beginscherm en log in."
    : deferred ? "Installeer de app eerst, dan staat hij als app op je telefoon. Log daarna in." : "Installeer de app via het menu van je browser (drie puntjes) > 'App installeren' of 'Toevoegen aan startscherm'. Log daarna in.";
  $("#setupTxt").textContent = txt;
}
$("#btnInstall").addEventListener("click", async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; setup(); });
$("#btnPush").addEventListener("click", async () => {
  try { await AQ.enablePush(sb, "kind"); toast("Meldingen staan aan!"); } catch (e) { toast(e.message || "Meldingen aanzetten lukte niet"); }
  setup();
});

// ---- Inloggen ----
function showApp(on) {
  $("#login").hidden = on || !sb; $("nav").hidden = !on;
  document.querySelectorAll("main section").forEach(s => s.hidden = !on);
}
async function auth() {
  if (!sb) { showApp(false); return; }
  const { data } = await sb.auth.getSession();
  if (!data.session) { ME = null; showApp(false); setup(); $("#prog").textContent = "Log eerst in"; try { $("#l-mail").value = localStorage.getItem("aq-mail") || ""; } catch (e) {} return; }
  const { data: me, error } = await sb.rpc("aq_me");
  ME = me && me[0];
  if (!ME) {
    showApp(false);
    $("#l-err").textContent = error ? "Geen verbinding, probeer het zo nog eens." : "Dit account hoort nog niet bij het aquarium. Vraag papa om je toe te voegen.";
    if (!error) await sb.auth.signOut();
    return;
  }
  $("#who").textContent = "Ingelogd als " + ME.name;
  $("#btnBeheer").hidden = $("#topBeheer").hidden = ME.role !== "beheer";
  showApp(true); route(); setup(); load();
}
$("#login").addEventListener("submit", async e => {
  e.preventDefault(); if (!sb) return; $("#l-err").textContent = ""; $("#l-btn").disabled = true;
  const email = $("#l-mail").value.trim().toLowerCase();
  const { error } = await sb.auth.signInWithPassword({ email, password: $("#l-pw").value });
  $("#l-btn").disabled = false;
  if (error) { $("#l-err").textContent = "Dat klopt niet. Controleer je e-mail en wachtwoord."; return; }
  try { localStorage.setItem("aq-mail", email); } catch (e) {}
  $("#l-pw").value = ""; auth();
});
$("#btnOut").addEventListener("click", async () => {
  try { const reg = await navigator.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription(); if (sub) await sb.rpc("aq_remove_sub", { p_endpoint: sub.endpoint, p_role: "kind" }); } catch (e) {}
  await sb.auth.signOut(); ME = null; $("#btnBeheer").hidden = $("#topBeheer").hidden = true; S.tasks = []; S.comps = []; S.meas = []; render(); auth();
});

if (!sb) { $("#cfg").hidden = false; $("#prog").textContent = "Niet gekoppeld"; }
render(); AQAnim.preload();
AQ.registerSW().then(setup);
auth();
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
setInterval(() => { if (!document.hidden) load(); }, 5 * 60 * 1000);
}
