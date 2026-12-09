// Gedeelde logica voor de Jayden-app en de beheerpagina
(function () {
  const z = n => String(n).padStart(2, "0");
  const key = d => d.getFullYear() + "-" + z(d.getMonth() + 1) + "-" + z(d.getDate());
  const today = () => key(new Date());
  const addDays = (k, n) => { const d = new Date(k + "T12:00"); d.setDate(d.getDate() + n); return key(d); };
  const diff = (a, b) => Math.round((new Date(a + "T12:00") - new Date(b + "T12:00")) / 864e5);
  const nice = (k, long) => new Date(k + "T12:00").toLocaleDateString("nl-NL", long ? { weekday: "long", day: "numeric", month: "long" } : { weekday: "short", day: "numeric", month: "short" });
  const time = iso => new Date(iso).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DAYS = ["zo", "ma", "di", "wo", "do", "vr", "za"];
  const DAYS_LONG = ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"];
  const eff = t => t.due_override || t.due_date;
  const every = n => n === 1 ? "elke dag" : n === 7 ? "elke week" : n === 14 ? "elke 2 weken" : n % 7 === 0 ? `elke ${n / 7} weken` : n === 30 || n === 31 ? "elke maand" : `elke ${n} dagen`;

  // Status van een taak op een dag. comps = completions van die dag.
  function status(t, comps, day = today()) {
    const doneRow = comps.find(c => c.task_id === t.id && c.done_on === day);
    const dow = new Date(day + "T12:00").getDay();
    if (t.kind === "dagelijks") {
      const on = (t.days || []).includes(dow);
      return { on, done: !!doneRow, row: doneRow, left: on ? 0 : null };
    }
    const due = eff(t);
    const left = due ? diff(due, day) : 0;
    return { on: left <= 0 || !!doneRow, done: !!doneRow, row: doneRow, left, due };
  }
  function dueText(s) {
    if (s.done) return { txt: "Vandaag gedaan, top!", cls: "fine" };
    if (s.left < 0) return { txt: `${-s.left} dag${s.left === -1 ? "" : "en"} te laat`, cls: "late" };
    if (s.left === 0) return { txt: "Vandaag doen", cls: "soon" };
    if (s.left === 1) return { txt: "Morgen", cls: "soon" };
    return { txt: `Over ${s.left} dagen · ${nice(s.due)}`, cls: "fine" };
  }

  // Waardes en kleuren zoals op de teststrip (6-in-1). steps = de vakjes op het potje, c = hun kleur.
  // g = goed (groen "OK" op het potje), o = daarbuiten is het echt niet goed (rood).
  const PARAMS = [
    { k: "temp", n: "Temperatuur", u: "°C", g: [22, 26], o: [20, 28], lo: "Te koud. Staat de verwarming aan en goed ingesteld?", hi: "Te warm. Lamp korter aan, deksel even open en geen zon op het aquarium." },
    { k: "ph", n: "pH", u: "", g: [7.2, 7.8], o: [6.5, 8.2], steps: [6.2, 6.8, 7.2, 7.6, 7.8, 8.4], c: ["#f0a540", "#f39a55", "#f5904a", "#f47d45", "#ef5f3c", "#e23b3b"],
      lo: "Het water is wat zuur. Ververs wat vaker en vraag advies bij de dierenwinkel als het zo blijft.", hi: "Het water is erg basisch. Meestal komt dat door het kraanwater; vraag advies als het zo blijft." },
    { k: "kh", n: "KH", l: "KH (carbonaat)", u: "mg/l", g: [40, 120], o: [20, 180], steps: [0, 40, 80, 120, 180, 300], c: ["#e6d84a", "#c3c460", "#a9bb6a", "#8eae6c", "#4e9a74", "#1f7f7a"],
      lo: "Lage KH: de pH kan ineens schommelen. Niet te veel water tegelijk verversen.", hi: "Hoge KH. Meestal geen probleem, wel in de gaten houden." },
    { k: "gh", n: "GH", l: "GH (hardheid)", u: "mg/l", g: [50, 250], o: [25, 500], steps: [0, 50, 100, 250, 500, 1000], c: ["#3e5a9a", "#3d5fae", "#4a55a8", "#6a4aa0", "#6c3d98", "#7a3a8f"],
      lo: "Te zacht voor garnalen: ze vervellen dan slecht. Vraag naar GH-plus of garnalenmineralen.", hi: "Erg hard water. Vraag advies bij de dierenwinkel als het zo blijft." },
    { k: "cl2", n: "Chloor", l: "Chloor (vrij)", u: "mg/l", g: [0, 0], o: [0, 0], steps: [0, 0.5, 1, 3, 5, 10], c: ["#ffffff", "#dff1ee", "#cdeceb", "#a8dde0", "#7cc9db", "#4aaed3"],
      hi: "Er zit chloor in het water, dat is giftig! Gebruik bij nieuw water altijd waterconditioner. Ververs nu een kwart met water mét conditioner." },
    { k: "no3", n: "Nitraat", u: "mg/l", g: [0, 25], o: [0, 50], steps: [0, 10, 25, 50, 100, 250], c: ["#ffffff", "#f3e4ea", "#f0cfdc", "#e9aecb", "#e48fb6", "#dc6a9d"],
      hi: "Te veel nitraat. Ververs wat meer of vaker en voer iets minder." },
    { k: "no2", n: "Nitriet", u: "mg/l", g: [0, 0], o: [0, 0], steps: [0, 1, 5, 10], c: ["#ffffff", "#f6e3ec", "#f0c6da", "#e39bbf"],
      hi: "Giftig! Ververs vandaag 30% water, voer minder en spoel het filter nu niet uit." },
    { k: "nh3", n: "Ammoniak", u: "mg/l", g: [0, 0], o: [0, 0.25], hi: "Giftig! Ververs vandaag 30% water en voer 2 dagen niet. Morgen opnieuw testen." },
    // Waardes die druppeltests vaak meten (standaard uit; aanzetten bij Instellingen > Waterwaardes)
    { k: "nh4", n: "Ammonium", l: "Ammonium (NH₄)", u: "mg/l", g: [0, 0.1], o: [0, 0.5], hi: "Te veel ammonium: dat kan giftig worden. Ververs 30% water en voer minder." },
    { k: "po4", n: "Fosfaat", l: "Fosfaat (PO₄)", u: "mg/l", g: [0, 0.5], o: [0, 1.5], hi: "Veel fosfaat geeft algen. Voer minder en ververs wat vaker." },
    { k: "fe", n: "IJzer", l: "IJzer (Fe)", u: "mg/l", g: [0.02, 0.2], o: [0, 0.5], lo: "Weinig ijzer: planten kunnen geel worden. Vraag naar plantenvoeding.", hi: "Te veel ijzer: minder plantenvoeding geven, garnalen kunnen hier slecht tegen." },
    { k: "cu", n: "Koper", l: "Koper (Cu)", u: "mg/l", g: [0, 0], o: [0, 0.05], hi: "Koper is giftig voor garnalen! Ververs meteen 30% water en zoek waar het vandaan komt (medicijnen, koperen leidingen)." },
    { k: "co2", n: "CO₂", u: "mg/l", g: [10, 30], o: [5, 40], lo: "Weinig CO₂: planten groeien langzamer. Geen probleem voor de dieren.", hi: "Te veel CO₂: dieren krijgen het benauwd. Minder CO₂ geven en de lucht beter laten bewegen." },
    { k: "o2", n: "Zuurstof", l: "Zuurstof (O₂)", u: "mg/l", g: [6, 12], o: [4, 20], lo: "Te weinig zuurstof! Laat het wateroppervlak meer bewegen (filter hoger, luchtpompje)." }
  ];
  const DEFAULTS = JSON.parse(JSON.stringify(PARAMS));          // zoals ingebouwd, om terug te zetten
  // Deze waardes hebben een eigen kolom in de database; alle andere gaan in de kolom "extra"
  const COLS = ["temp", "ph", "gh", "kh", "nh3", "no2", "no3", "cl2"];
  // Instellingen uit het beheer toepassen: eigen namen, grenzen, vakjes en zelf toegevoegde waardes
  const setDefs = settings => {
    const eigen = settings && Array.isArray(settings.param_defs) && settings.param_defs.length ? settings.param_defs : null;
    const lijst = (eigen || DEFAULTS).filter(p => p && p.k && Array.isArray(p.g) && Array.isArray(p.o));
    PARAMS.length = 0; lijst.forEach(p => PARAMS.push(JSON.parse(JSON.stringify(p))));
  };
  // Meting uit de database → één plat object (extra-waardes erbij)
  const flat = r => r && r.extra && typeof r.extra === "object" ? { ...r.extra, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v != null)) } : r;
  // Meting om op te slaan → vaste kolommen + extra
  const split = r => { const out = { extra: {} }; for (const [k, v] of Object.entries(r)) { if (["measured_on", "note"].includes(k) || COLS.includes(k)) out[k] = v; else out.extra[k] = v; } return out; };
  // Kleuren maken voor vakjes zonder eigen kleur: van wit naar de gekozen kleur
  const mix = (a, b, t) => "#" + [1, 3, 5].map(i => Math.round(parseInt(a.substr(i, 2), 16) * (1 - t) + parseInt(b.substr(i, 2), 16) * t).toString(16).padStart(2, "0")).join("");
  const kleuren = (n, basis = "#3fa9f5") => Array.from({ length: n }, (_, i) => mix("#ffffff", basis, n === 1 ? 1 : i / (n - 1)));

  // Invulvak voor een waarde: bij waardes van de teststrip tik je de kleur aan, anders typ je een getal.
  // Het (verborgen) invoerveld heeft altijd id prefix-k, zodat het uitlezen hetzelfde blijft.
  const field = (p, prefix, value = "", extra = "") => {
    const id = `${prefix}-${p.k}`, lab = `<label for="${id}">${p.l || p.n} <span class="hint">${p.u} · goed ${p.g[1] === 0 ? "0" : p.g[0] + "–" + p.g[1]}</span></label>`;
    if (!p.steps || !p.steps.length || p.m === "getal") return `<div>${lab}<input id="${id}" type="text" inputmode="decimal" autocomplete="off" value="${value}" ${extra}></div>`;
    if (!p.c || p.c.length !== p.steps.length) p = { ...p, c: kleuren(p.steps.length, p.basis) };
    return `<div class="strip-wrap">${lab}<div class="strip" role="radiogroup" aria-label="${p.n}">${p.steps.map((v, i) =>
      `<button type="button" class="chip${String(v) === String(value) ? " on" : ""}" data-for="${id}" data-v="${v}" role="radio" aria-checked="${String(v) === String(value)}" style="--c:${p.c[i]}"><span></span>${v}</button>`).join("")}</div>
      <div class="typ"><span class="hint">of typ het getal:</span><input id="${id}" class="strip-in" type="text" inputmode="decimal" autocomplete="off" value="${value}" aria-label="${p.n} als getal"></div></div>`;
  };
  if (typeof document !== "undefined") {
    const st = document.createElement("style");
    st.textContent = `.strip-wrap{grid-column:1/-1}.strip{display:flex;gap:6px;flex-wrap:wrap;margin-top:2px}
.chip{flex:1 1 0;min-width:44px;max-width:72px;display:flex;flex-direction:column;align-items:center;gap:3px;padding:4px 2px 5px;border:2px solid transparent;border-radius:10px;background:transparent;color:inherit;font:600 13px Nunito,sans-serif;cursor:pointer}
.chip span{display:block;width:100%;height:30px;border-radius:6px;background:var(--c);border:1px solid rgba(0,0,0,.18)}
.chip.on{border-color:var(--coral,#ff6b4a);background:rgba(255,107,74,.12)}
.typ{display:flex;align-items:center;gap:8px;margin-top:6px}.typ input{width:110px;min-height:38px;padding:6px 10px}`;
    document.head.appendChild(st);
    document.addEventListener("click", e => {
      const b = e.target.closest(".chip[data-for]"); if (!b) return;
      const inp = document.getElementById(b.dataset.for); if (!inp) return;
      const zelfde = inp.value === b.dataset.v;                       // nog eens tikken = leegmaken
      inp.value = zelfde ? "" : b.dataset.v;
      b.parentElement.querySelectorAll(".chip").forEach(x => { const on = !zelfde && x === b; x.classList.toggle("on", on); x.setAttribute("aria-checked", on); });
    });
    // Getal getypt? Dan het vakje met precies die waarde oplichten
    document.addEventListener("input", e => {
      const inp = e.target.closest(".strip-in"); if (!inp) return;
      const v = inp.value.replace(",", ".").trim();
      inp.closest(".strip-wrap").querySelectorAll(".chip").forEach(x => { const on = v !== "" && +x.dataset.v === +v; x.classList.toggle("on", on); x.setAttribute("aria-checked", on); });
    });
  }
  // Welke waardes meten jullie? Ingesteld in het beheer (Instellingen > Waterwaardes); leeg = alles
  const measured = settings => { const k = settings && settings.params; return Array.isArray(k) && k.length ? PARAMS.filter(p => k.includes(p.k)) : PARAMS.filter(p => COLS.includes(p.k)); };
  // Voor tabellen: wat jullie meten plus alles wat al eens is ingevuld
  const shown = (settings, rows) => { const m = measured(settings); return PARAMS.filter(p => m.includes(p) || (rows || []).some(r => r[p.k] != null)); };
  const label = p => p.l || p.n;
  const stat = (p, v) => v < p.o[0] || v > p.o[1] ? "bad" : v < p.g[0] || v > p.g[1] ? "warn" : "ok";
  const range = p => p.g[1] === 0 ? "0" : `${p.g[0]}–${p.g[1]}`;
  const tip = (p, v) => { const s = stat(p, v); return s === "ok" ? "Prima!" : (v < p.g[0] ? p.lo : p.hi); };

  // ---- Stappenplan: wat moet je doen om een waarde weer goed te krijgen? ----
  // verdun = deze stof gaat omlaag door water te verversen (kraanwater + conditioner bevat er weinig van)
  const VERDUN = ["no3", "no2", "nh3", "nh4", "po4", "cu", "fe"];
  const STAPPEN = {
    temp: { lo: ["Kijk of de verwarming aan staat en zet hem op 24 °C.", "Zet het aquarium niet bij een raam of deur waar het tocht.", "Laat het langzaam warmer worden: hooguit 1 graad per uur."],
            hi: ["Zet de lamp een paar uur uit.", "Doe het deksel even open, of zet een ventilator over het water.", "Zorg dat er geen zon op het aquarium schijnt.", "Gebruik nooit ijsblokjes direct in het water."] },
    ph:   { lo: ["Ververs vaker een klein beetje water (20%).", "Meet ook KH: als die laag is, zakt de pH sneller.", "Haal hout of turf eruit als je dat er net in hebt gedaan."],
            hi: ["Haal kalkstenen of schelpen eruit, die maken het water basischer.", "Ververs een deel met osmose- of demiwater (vraag de dierenwinkel).", "Verander het langzaam: elke dag een klein beetje."] },
    kh:   { lo: ["Ververs 20–30% met gewoon kraanwater (met conditioner): daar zit meestal genoeg KH in.", "Meet over 2 dagen opnieuw."],
            hi: ["Ververs een deel met osmose- of demiwater in plaats van kraanwater.", "Meet over 2 dagen opnieuw."] },
    gh:   { lo: ["Gebruik bij het verversen garnalenmineralen of GH-plus (vraag de dierenwinkel).", "Garnalen hebben dit nodig om goed te vervellen."],
            hi: ["Ververs een deel met osmose- of demiwater in plaats van kraanwater.", "Haal kalkstenen of schelpen eruit."] },
    cl2:  { hi: ["Doe meteen waterconditioner in het aquarium: de hoeveelheid voor het hele aquarium.", "Voer vandaag niet.", "Gebruik voortaan altijd conditioner bij nieuw water.", "Test morgen opnieuw: chloor moet 0 zijn."] },
    no3:  { hi: ["Voer minder: alleen wat in 2 minuten op is, en houd de vastendag.", "Zuig bij het verversen de bodem af (voerresten en poep).", "Snelgroeiende planten eten nitraat op.", "Test over 2 dagen opnieuw."] },
    no2:  { hi: ["Voer vandaag en morgen niet.", "Maak het filter nu NIET schoon: de goede bacteriën ruimen nitriet op.", "Haal dode dieren en voerresten eruit.", "Test elke dag tot nitriet weer 0 is."] },
    nh3:  { hi: ["Voer 2 dagen niet.", "Haal dode dieren en voerresten eruit.", "Maak het filter nu NIET schoon.", "Test elke dag tot het weer 0 is."] },
    nh4:  { hi: ["Voer minder of 1 dag niet.", "Haal voerresten en dode blaadjes eruit.", "Test over 2 dagen opnieuw."] },
    po4:  { hi: ["Voer minder.", "Geef minder plantenvoeding.", "Zuig de bodem af bij het verversen."] },
    cu:   { hi: ["Gebruik geen medicijnen of middelen met koper.", "Laat de kraan even doorlopen voor je water tapt (koperen leidingen).", "Test morgen opnieuw: garnalen kunnen hier echt slecht tegen."] },
    fe:   { lo: ["Geef een beetje plantenvoeding met ijzer."], hi: ["Geef minder of even geen plantenvoeding."] },
    co2:  { lo: ["Geen probleem voor de dieren: planten groeien alleen wat langzamer."], hi: ["Geef minder CO₂ of zet de CO₂ 's nachts uit.", "Laat het wateroppervlak meer bewegen."] },
    o2:   { lo: ["Laat het wateroppervlak meer bewegen: filteruitstroom hoger of een luchtpompje.", "Het is ook vaak te warm: zie temperatuur."] }
  };
  const fmt = n => String(Math.round(n * 10) / 10).replace(".", ",");
  // Verversplan: hoeveel keer 30% om van v naar het doel te komen
  function verversPlan(p, v, liters) {
    const L = Math.round((liters || 35) * 0.3), doel = p.g[1];
    if (doel <= 0) return [`Ververs vandaag 30% (ongeveer ${L} liter) en morgen nog eens 30%.`];
    const nodig = 1 - doel / v;                                        // fractie die eruit moet
    if (nodig <= 0.3) { const pct = Math.max(20, Math.ceil(nodig * 100 / 5) * 5); return [`Ververs ${pct}% van het water (ongeveer ${Math.round((liters || 35) * pct / 100)} liter). Dan komt ${p.n.toLowerCase()} op ongeveer ${fmt(v * (1 - pct / 100))} ${p.u}.`]; }
    const keer = Math.ceil(Math.log(doel / v) / Math.log(0.7));
    return [`Ververs ${keer} keer 30% (ongeveer ${L} liter per keer), met 1 à 2 dagen ertussen. Nooit meer dan 30% tegelijk: daar schrikken de garnalen van.`,
            `Dan gaat ${p.n.toLowerCase()} van ${fmt(v)} naar ongeveer ${fmt(v * Math.pow(0.7, keer))} ${p.u}.`];
  }
  const advies = (p, v, liters) => {
    const s = stat(p, v); if (s === "ok") return null;
    const kant = v < p.g[0] ? "lo" : "hi";
    const eigen = kant === "lo" ? p.doe_lo : p.doe_hi;                 // zelf ingevuld in het beheer
    const std = (STAPPEN[p.k] || {})[kant] || [];
    const stappen = [...(kant === "hi" && VERDUN.includes(p.k) ? verversPlan(p, v, liters) : []), ...(Array.isArray(eigen) && eigen.length ? eigen : std)];
    return { kant, ernst: s, stappen, titel: `${p.n} is te ${kant === "lo" ? "laag" : "hoog"}: ${fmt(v)} ${p.u} (goed: ${range(p)} ${p.u})` };
  };
  const adviesHtml = (p, v, liters) => {
    const a = advies(p, v, liters); if (!a || !a.stappen.length) return "";
    return `<div class="advies ${a.ernst}"><b>Zo krijg je ${p.n.toLowerCase()} weer goed:</b><ol>${a.stappen.map(x => `<li>${esc(x)}</li>`).join("")}</ol></div>`;
  };
  if (typeof document !== "undefined") {
    const st2 = document.createElement("style");
    st2.textContent = `.advies{margin:8px 0 2px;padding:10px 12px;border-radius:12px;background:rgba(201,129,0,.12);border-left:4px solid var(--warn,#c98100);font-size:15px}
.advies.bad{background:rgba(217,58,43,.1);border-left-color:var(--bad,#d93a2b)}.advies ol{margin:6px 0 0;padding-left:20px}.advies li{margin:3px 0}`;
    document.head.appendChild(st2);
  }

  function client() {
    const c = window.AQ_CONFIG || {};
    if (!c.SUPABASE_URL || c.SUPABASE_URL.includes("JOUWPROJECT")) return null;
    return window.supabase.createClient(c.SUPABASE_URL, c.SUPABASE_ANON_KEY);
  }

  // Service worker + push
  async function registerSW() {
    if (!("serviceWorker" in navigator)) return null;
    try { return await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }); } catch (e) { return null; }
  }
  const b64 = s => { const p = "=".repeat((4 - s.length % 4) % 4); const r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from([...r].map(c => c.charCodeAt(0))); };
  async function pushState() {
    if (!("PushManager" in window) || !("Notification" in window)) return "niet";
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return "niet";
    const sub = await reg.pushManager.getSubscription();
    return Notification.permission === "granted" && sub ? "aan" : Notification.permission === "denied" ? "geblokkeerd" : "uit";
  }
  async function enablePush(sb, role) {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") throw new Error("Meldingen zijn niet toegestaan.");
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(window.AQ_CONFIG.VAPID_PUBLIC_KEY) });
    const { error } = await sb.rpc("aq_save_sub", { p_sub: sub.toJSON(), p_role: role });
    if (error) throw error;
  }
  const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  // App open en er komt een melding binnen? Speel dan het aquariumgeluid af.
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", e => {
    if (e.data && e.data.type === "aq-push" && document.visibilityState === "visible") {
      try { const a = new Audio("sounds/aquarium-melding.mp3"); a.volume = .8; a.play().catch(() => {}); } catch (x) {}
    }
  });
  // Moet er bij het afvinken eerst iets ingevuld worden? "temp" = temperatuur, "water" = alle waterwaardes
  const inputFor = t => {
    if (!t) return "";
    if (t.input !== undefined && t.input !== null) return t.input;          // ingesteld in het beheer
    if (t.id === "test") return "water";                                     // oude database zonder kolom
    return /temp/i.test(t.title || "") ? "temp" : "";
  };
  window.AQ = { advies, adviesHtml, STAPPEN, DEFAULTS, COLS, setDefs, flat, split, kleuren, field, measured, shown, label, inputFor, today, addDays, diff, nice, time, esc, DAYS, DAYS_LONG, eff, every, status, dueText, PARAMS, stat, range, tip, client, registerSW, pushState, enablePush, isStandalone, isIOS };
})();
