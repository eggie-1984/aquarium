// Beheerpagina: overzicht, taken aanpassen, metingen, logboek, instellingen
{
const $ = s => document.querySelector(s);
const sb = AQ.client();
const B = { settings: {}, tasks: [], comps: [], meas: [], bew: null, vislog: null, tel: [] };

const tt = t => String(t || "").slice(0, 5);
// Meldingstijd van een taak op een bepaalde weekdag (0 = zondag): eigen tijd voor die dag, anders de standaardtijd
// Volgorde: eigen tijd van de taak voor die dag > eigen standaardtijd van de taak > standaard uit Instellingen (per dag) > standaardtijd
const stdOn = dow => tt((B.settings.remind_days || {})[String(dow)] || B.settings.remind_default || "17:00");
const timeOn = (t, dow) => tt((t.day_times || {})[String(dow)] || t.remind_time) || stdOn(dow);
const dayList = ds => ds.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(d => AQ.DAYS[d]).join("/");
const exceptions = (times, base) => {
  const by = {};
  for (const [d, v] of Object.entries(times || {})) if (v && tt(v) !== tt(base)) (by[tt(v)] ||= []).push(+d);
  return Object.entries(by).map(([v, ds]) => dayList(ds) + " " + v).join(", ");
};
const stdSummary = () => { const b = tt(B.settings.remind_default || "17:00"), ex = exceptions(B.settings.remind_days, b); return b + (ex ? ` (${ex})` : ""); };
const timeSummary = t => {
  const base = tt(t.remind_time), ex = exceptions(t.day_times, base);
  if (!base) return "standaard" + (ex ? `, eigen tijd: ${ex}` : "");
  return base + (ex ? ` (${ex})` : "");
};
const dayGrid = (id, times) => [1, 2, 3, 4, 5, 6, 0].map(d => `<div><label for="${id}${d}">${AQ.DAYS_LONG[d]}</label><input id="${id}${d}" type="time" value="${tt((times || {})[d])}"></div>`).join("");
const readGrid = (id, base) => { const o = {}; for (let d = 0; d < 7; d++) { const v = $("#" + id + d).value; if (v && v !== base) o[d] = v; } return o; };

function toast(m) { const t = $("#toast"); t.textContent = m; t.style.display = "block"; clearTimeout(t._t); t._t = setTimeout(() => t.style.display = "none", 2800); }
// Knoppen met data-confirm vragen eerst "Zeker?"
function armed(btn) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = "1"; const old = btn.textContent; btn.textContent = "Zeker?";
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; }, 3000);
  return false;
}

// ---------- Inloggen ----------
async function start() {
  if (!sb) { $("#cfg").hidden = false; return; }
  const { data } = await sb.auth.getSession();
  if (!data.session) return showLogin();
  const { data: ok } = await sb.rpc("aq_is_admin");
  if (!ok) { await sb.auth.signOut(); showLogin("Dit account is geen beheerder van het aquarium. Zie de README, stap 2."); return; }
  $("#login").hidden = true; $("#nav").hidden = false; $("#who").textContent = "Ingelogd als " + data.session.user.email;
  route(); await load(); pushUI();
}
function showLogin(msg) {
  $("#login").hidden = false; $("#nav").hidden = true; $("#l-err").textContent = msg || "";
  document.querySelectorAll("main section").forEach(s => s.classList.remove("on"));
}
$("#login").addEventListener("submit", async e => {
  e.preventDefault(); $("#l-err").textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email: $("#l-mail").value.trim(), password: $("#l-pw").value });
  if (error) { $("#l-err").textContent = "Inloggen mislukt: controleer e-mail en wachtwoord."; return; }
  start();
});
$("#btnOut").addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });

// ---------- Data ----------
async function load() {
  const from = AQ.addDays(AQ.today(), -60);
  const [st, ta, co, me, be, vl, te] = await Promise.all([
    sb.from("aq_settings").select("*").eq("id", 1).single(),
    sb.from("aq_tasks").select("*").order("sort"),
    sb.from("aq_completions").select("*").gte("done_on", from).order("done_at", { ascending: false }),
    sb.from("aq_measurements").select("*").order("measured_on", { ascending: false }).order("id", { ascending: false }).limit(200),
    sb.from("aq_bewoners").select("*").order("sort").order("id"),
    sb.from("aq_vislog").select("*").order("datum", { ascending: false }).order("id", { ascending: false }).limit(500),
    sb.from("aq_tellingen").select("*").order("done_at", { ascending: false }).limit(15)
  ]);
  if (ta.error) { toast("Laden mislukt: " + ta.error.message); return; }
  B.settings = st.data || {}; AQ.setDefs(B.settings); B.tasks = ta.data; B.comps = co.data || []; B.meas = (me.data || []).map(AQ.flat);
  B.bew = be.error ? null : be.data; B.vislog = vl.error ? null : vl.data; B.tel = te.data || [];   // null = tabel bestaat nog niet
  render();
}
const lastDone = id => B.comps.find(c => c.task_id === id);

function render() {
  const td = AQ.today(), kid = B.settings.kid_name || "Jayden";
  $("#date").textContent = (B.settings.tank_name || "Aquarium") + " · " + AQ.nice(td, true);
  const active = B.tasks.filter(t => t.active);
  const todayComps = B.comps.filter(c => c.done_on === td);
  const now = active.filter(t => AQ.status(t, todayComps).on);
  const done = now.filter(t => AQ.status(t, todayComps).done).length;

  // Op tijd: geplande dagelijkse taken van de afgelopen 14 dagen (tot gisteren)
  let plan = 0, hit = 0;
  for (let i = 1; i <= 14; i++) { const d = AQ.addDays(td, -i), dow = new Date(d + "T12:00").getDay();
    for (const t of active.filter(t => t.kind === "dagelijks" && t.days.includes(dow))) { plan++; if (B.comps.some(c => c.task_id === t.id && c.done_on === d)) hit++; } }
  const since = AQ.addDays(td, -13), who = {};
  for (const c of B.comps.filter(c => c.done_on >= since)) { const n = c.done_by_name || "onbekend"; who[n] = (who[n] || 0) + 1; }
  const whoTxt = Object.entries(who).sort((a, b) => b[1] - a[1]).map(([n, k]) => `${AQ.esc(n)} ${k}`).join(" · ") || "–";
  const next = active.filter(t => t.kind === "interval").sort((a, b) => AQ.eff(a).localeCompare(AQ.eff(b)))[0];
  const L = B.meas[0], worst = L ? AQ.PARAMS.filter(p => L[p.k] != null).map(p => AQ.stat(p, +L[p.k])) : [];
  const ws = worst.includes("bad") ? "bad" : worst.includes("warn") ? "warn" : "ok";
  $("#stats").innerHTML = `
    <div class="stat"><b>${done} / ${now.length}</b><span>vandaag gedaan</span></div>
    <div class="stat"><b>${plan ? Math.round(hit / plan * 100) : 100}%</b><span>dagtaken gedaan (14 dagen)</span></div>
    <div class="stat"><b style="font-size:17px;line-height:1.4">${whoTxt}</b><span>afgevinkt per persoon (14 dagen)</span></div>
    <div class="stat"><b>${next ? AQ.nice(AQ.eff(next)) : "–"}</b><span>${next ? AQ.esc(next.title) : "geen onderhoud"}</span></div>
    <div class="stat"><b>${L ? `<span class="dot d-${ws}"></span> ` + AQ.nice(L.measured_on) : "–"}</b><span>laatste meting</span></div>${visStat()}`;

  // Vandaag
  $("#o-today").innerHTML = now.length ? `<div class="card">${now.map(t => { const s = AQ.status(t, todayComps);
    return `<div class="res"><span class="dot d-${s.done ? "ok" : s.left < 0 ? "bad" : "warn"}"></span><div style="flex:1"><b>${AQ.esc(t.title)}</b><div class="hint">${s.done ? "Gedaan om " + AQ.time(s.row.done_at) + (s.row.done_by_name ? " door " + AQ.esc(s.row.done_by_name) : "") : s.left < 0 ? `Nog open, ${-s.left} dag${s.left === -1 ? "" : "en"} te laat` : "Nog open · melding om " + timeOn(t, new Date().getDay())}</div></div></div>`; }).join("")}</div>`
    : `<div class="card empty">Vandaag staat er niets op de lijst.</div>`;

  // Kalender 14 dagen
  const days = [...Array(14)].map((_, i) => AQ.addDays(td, i - 13));
  const rows = active.map(t => `<tr><td>${AQ.esc(t.title)}</td>${days.map(d => {
    const dow = new Date(d + "T12:00").getDay(), did = B.comps.find(c => c.task_id === t.id && c.done_on === d);
    if (did) return `<td><span class="c ok ini" title="${AQ.esc(did.done_by_name || "")} ${AQ.time(did.done_at)}">${AQ.esc((did.done_by_name || "✓")[0].toUpperCase())}</span></td>`;
    if (t.kind === "dagelijks" && t.days.includes(dow)) return d < td ? '<td><span class="c miss">✕</span></td>' : '<td><span class="c open"></span></td>';
    if (t.kind === "interval" && d === td && AQ.eff(t) <= td) return '<td><span class="c open"></span></td>';
    return '<td><span class="c off">·</span></td>'; }).join("")}</tr>`).join("");
  $("#o-cal").innerHTML = `<thead><tr><th>Taak</th>${days.map(d => `<th>${AQ.DAYS[new Date(d + "T12:00").getDay()]}<br><span class="hint">${+d.slice(8)}</span></th>`).join("")}</tr></thead><tbody>${rows}</tbody>`;

  // Onderhoud
  const iv = active.filter(t => t.kind === "interval").sort((a, b) => AQ.eff(a).localeCompare(AQ.eff(b)));
  $("#o-maint").innerHTML = `<thead><tr><th>Taak</th><th>Ritme</th><th>Laatst gedaan</th><th>Volgende keer</th><th>Status</th><th></th></tr></thead><tbody>${iv.map(t => {
    const s = AQ.status(t, todayComps), d = AQ.dueText(s), ld = lastDone(t.id);
    return `<tr><td>${AQ.esc(t.title)}</td><td>${AQ.every(t.every_days)}</td><td>${ld ? AQ.nice(ld.done_on) + (ld.done_by_name ? ` <span class="by">${AQ.esc(ld.done_by_name)}</span>` : "") : "–"}</td><td>${AQ.nice(AQ.eff(t))}${t.due_override ? ` <span class="tag">verschoven</span>` : ""}</td><td class="${d.cls}" style="font-weight:700">${d.txt.split(" · ")[0]}</td><td><button class="btn ghost" data-edit="${t.id}">Aanpassen</button></td></tr>`; }).join("")}</tbody>`;

  // Taken
  $("#t-list").innerHTML = B.tasks.map(t => {
    const sum = t.kind === "dagelijks"
      ? (t.days.length === 7 ? "Elke dag" : t.days.length ? t.days.slice().sort().map(d => AQ.DAYS[d]).join(", ") : "Geen dagen gekozen")
      : `${AQ.every(t.every_days)[0].toUpperCase() + AQ.every(t.every_days).slice(1)} · volgende keer ${AQ.nice(AQ.eff(t))}${t.due_override ? " (eenmalig verschoven, ritme " + AQ.nice(t.due_date) + ")" : ""}`;
    return `<div class="card"><div class="trow"><h3>${AQ.esc(t.title)}<span class="tag">${t.kind}</span>${t.active ? "" : '<span class="tag">uit</span>'}</h3><button class="btn ghost" data-edit="${t.id}">Aanpassen</button></div>
      <p class="hint" style="font-size:15px;margin:6px 0 4px">${AQ.esc(t.description)}</p><div style="font-weight:700;font-size:14px">${sum} · melding ${timeSummary(t)}${AQ.inputFor(t) ? ` · eerst ${AQ.inputFor(t) === "temp" ? "temperatuur" : "waterwaardes"} invullen` : ""}</div></div>`; }).join("");

  renderWater(); renderLog(); renderVis();
  $("#st-tank").value = B.settings.tank_name || ""; $("#st-l").value = B.settings.liters || 54; $("#st-r2").value = tt(B.settings.second_remind);
  $("#st-def").value = tt(B.settings.remind_default || "17:00");
  const aan = AQ.measured(B.settings);
  $("#st-params").innerHTML = AQ.PARAMS.map(p => `<div class="prow"><label><input type="checkbox" value="${p.k}" ${aan.includes(p) ? "checked" : ""}>${AQ.esc(AQ.label(p))}&nbsp;<span class="hint">${AQ.esc(p.u)} · goed ${AQ.range(p)}${p.steps && p.steps.length && p.m !== "getal" ? " · kleurvakjes" : ""}${p.eigen ? " · eigen" : ""}</span></label><button class="btn ghost" type="button" data-pedit="${p.k}">Aanpassen</button></div>`).join("");
  $("#st-times").innerHTML = dayGrid("st-t", B.settings.remind_days);
  $("#st-perday").checked = Object.values(B.settings.remind_days || {}).some(Boolean);
  $("#st-times").hidden = !$("#st-perday").checked;
}

function renderWater() {
  const asc = [...B.meas].reverse();
  $("#w-spark").innerHTML = AQ.shown(B.settings, B.meas).map(p => {
    const pts = asc.filter(m => m[p.k] != null).slice(-20);
    if (!pts.length) return "";
    const vals = pts.map(m => +m[p.k]), lo = Math.min(p.o[0], ...vals), hi = Math.max(p.o[1], ...vals) || 1, span = hi - lo || 1;
    const y = v => 64 - (v - lo) / span * 58, n = pts.length;
    const line = pts.map((m, i) => `${n === 1 ? 150 : i / (n - 1) * 300},${y(+m[p.k]).toFixed(1)}`).join(" ");
    const last = vals[vals.length - 1], s = AQ.stat(p, last);
    return `<div class="card"><div class="trow"><b>${p.n}</b><span><span class="dot d-${s}"></span> <b>${last}</b> ${p.u}</span></div>
      <svg viewBox="0 0 300 70" preserveAspectRatio="none" aria-label="Verloop ${p.n}"><rect x="0" y="${y(p.g[1]).toFixed(1)}" width="300" height="${Math.max(2, y(p.g[0]) - y(p.g[1])).toFixed(1)}" fill="var(--ok)" opacity=".15"/>
      <polyline points="${n === 1 ? "0," + y(last) + " 300," + y(last) : line}" fill="none" stroke="var(--deep)" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>
      <div class="hint">Goed: ${AQ.range(p)} ${p.u} · ${n} meting${n === 1 ? "" : "en"}</div></div>`; }).join("");
  $("#w-table").innerHTML = B.meas.length ? `<table><thead><tr><th>Datum</th><th style="text-align:left">Door</th>${AQ.shown(B.settings, B.meas).map(p => `<th>${p.n}</th>`).join("")}<th style="text-align:left">Notitie</th><th></th></tr></thead><tbody>${B.meas.map(r => `<tr><td>${AQ.nice(r.measured_on)}</td><td style="text-align:left">${AQ.esc(r.by_name || "")}</td>${AQ.shown(B.settings, B.meas).map(p => r[p.k] == null ? "<td>–</td>" : `<td class="c-${AQ.stat(p, +r[p.k])}">${+r[p.k]}</td>`).join("")}<td style="text-align:left;white-space:normal;min-width:140px">${AQ.esc(r.note)}</td><td><button class="btn ghost" data-delm="${r.id}">Wissen</button></td></tr>`).join("")}</tbody></table>`
    : '<p class="empty">Nog geen metingen.</p>';
}

function renderLog() {
  const byDay = {};
  for (const c of B.comps) (byDay[c.done_on] ||= []).push(c);
  const title = id => B.tasks.find(t => t.id === id)?.title || id;
  $("#g-list").innerHTML = Object.keys(byDay).sort().reverse().map(d => `<div class="day">${AQ.nice(d, true)}</div>${byDay[d].map(c =>
    `<div class="logi"><span><b>${AQ.time(c.done_at)}</b> &nbsp;${AQ.esc(title(c.task_id))}${c.done_by_name ? ` <span class="by">· ${AQ.esc(c.done_by_name)}</span>` : ""}</span><button class="btn ghost" data-delc="${c.id}">Wissen</button></div>`).join("")}`).join("")
    || '<p class="empty">Nog niets afgevinkt.</p>';
}

// ---------- Visbestand ----------
const dieren = n => n === 1 ? "1 dier" : n + " dieren";
const plusmin = v => v > 0 ? "+" + v : "−" + Math.abs(v);
const datumJaar = d => new Date(d + "T12:00").toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
const echt = () => (B.vislog || []).filter(l => l.soort !== "start");
const visTotaal = () => (B.bew || []).reduce((n, r) => n + r.aantal, 0);
const wijzigTekst = l => `${AQB.REDEN[l.soort] || l.soort}: ${Math.abs(l.verschil)} × ${AQ.esc(l.naam)}`;
function visStat() {
  if (!B.bew) return "";
  const l = echt()[0];
  return `<div class="stat"><b>${visTotaal()}</b><span>dieren${l ? " · laatste wijziging " + AQ.nice(l.datum) : ""}</span></div>`;
}
// Waterwaardes die niet goed waren in de laatste meting tot en met die dag (hooguit 14 dagen oud)
function waterRond(dag) {
  const gezien = new Set(), uit = [];
  for (const m of B.meas) {
    const d = AQ.diff(dag, m.measured_on); if (d < 0 || d > 14) continue;
    for (const p of AQ.PARAMS) if (m[p.k] != null && !gezien.has(p.k)) { gezien.add(p.k); if (AQ.stat(p, +m[p.k]) !== "ok") uit.push(`${p.n} ${+m[p.k]} ${p.u}`.trim()); }
  }
  return { gemeten: gezien.size > 0, uit };
}
function signaalKaart() {
  if (!B.vislog) return "";
  const s = AQB.signaal(B.vislog), kop = { ok: s.n30 ? "Niet opvallend veel dode dieren" : "Geen dode dieren de afgelopen 30 dagen", warn: "Let op: er gaan vaker dieren dood", bad: "Er gaan veel dieren dood" }[s.niveau];
  const w = waterRond(AQ.today());
  return `<div class="card sig ${s.niveau}"><h3>${kop}</h3>
    <p style="margin:6px 0 0"><b>${s.n30}</b> dood in de laatste 30 dagen${s.n30 ? `, op ${s.dagen} ${s.dagen === 1 ? "dag" : "verschillende dagen"}` : ""}. De 30 dagen daarvoor: <b>${s.vorige}</b>.</p>
    ${s.niveau === "ok" ? "" : `<p style="margin:6px 0 0">${!w.gemeten ? "Er is de laatste 14 dagen geen water gemeten. Doe dat vandaag." : w.uit.length ? `Water nu niet goed: <b>${AQ.esc(w.uit.join(", "))}</b>. <a href="#water">Bekijk de metingen</a>` : "De laatste waterwaardes waren goed. Kijk of je ziektes ziet, en of nieuwe dieren iets meegebracht kunnen hebben."}</p>`}
    <p class="hint" style="margin:8px 0 0">Oranje: dode dieren op 2 dagen, of 3 dood binnen 30 dagen. Rood: dode dieren op 3 dagen binnen 30 dagen, of 3 dood binnen een week.</p></div>`;
}
const telTekst = t => {
  const mis = (t.resultaat || []).filter(r => r.geteld < r.verwacht), meer = (t.resultaat || []).filter(r => r.geteld > r.verwacht);
  const wat = (r, anders) => r.reden && AQB.REDEN[r.reden] ? AQB.REDEN[r.reden].toLowerCase() : anders;
  return [...mis.map(r => `${r.verwacht - r.geteld} × ${AQ.esc(r.naam)} ${wat(r, "niet gezien")}`), ...meer.map(r => `${r.geteld - r.verwacht} × ${AQ.esc(r.naam)} ${wat(r, "extra geteld")}`)].join(", ") || "Iedereen gezien";
};
function renderVis() {
  const log = echt(), l = log[0], t = B.tel[0], s = B.vislog ? AQB.signaal(B.vislog) : null;
  $("#o-vis").innerHTML = !B.bew ? "" : (s && s.niveau !== "ok" ? signaalKaart() : "") + `<div class="card"><div class="trow"><h3>Visbestand: ${dieren(visTotaal())}</h3><a class="btn ghost" href="#vissen">Bekijken</a></div>
    <p style="margin:8px 0 0">${B.bew.filter(r => r.aantal > 0).map(r => `<b>${r.aantal}</b> ${AQ.esc(r.naam)}`).join(" · ") || "Nog niets ingevuld."}</p>
    <p class="hint" style="margin:8px 0 0;font-size:14px">${l ? `Laatste wijziging: ${datumJaar(l.datum)}, ${wijzigTekst(l)}<br>` : ""}${t ? `Laatste telling: ${AQ.nice(t.done_on)}${t.done_by_name ? " door " + AQ.esc(t.done_by_name) : ""}. ${telTekst(t)}` : "Nog niet geteld."}</p></div>`;

  $("#v-knoppen").hidden = !B.vislog;
  $("#v-signaal").innerHTML = B.vislog ? signaalKaart() : `<div class="card sig warn"><h3>Het logboek staat nog niet aan</h3><p style="margin:6px 0 0">Draai één keer <b>supabase/visbestand.sql</b> in de SQL Editor van Supabase. Vanaf dan wordt elke wijziging bewaard.</p></div>`;
  if (!B.bew) { $("#v-lijst").innerHTML = '<p class="empty">De lijst met dieren bestaat nog niet in de database (zie README).</p>'; }
  else $("#v-lijst").innerHTML = `<div class="trow"><h3>Nu in het aquarium: ${dieren(visTotaal())}</h3><button class="btn ghost" data-vislijst>Lijst aanpassen</button></div>` + (B.bew.map(r => {
    const w = log.find(x => x.bewoner_id === r.id), dood = log.filter(x => x.bewoner_id === r.id && x.soort === "sterfte").reduce((n, x) => n - x.verschil, 0);
    return `<div class="logi"><span class="vn">${r.aantal}</span><span style="flex:1"><b>${AQ.esc(r.naam)}</b><br><span class="hint">${w ? `${datumJaar(w.datum)}: ${(AQB.REDEN[w.soort] || w.soort).toLowerCase()} ${plusmin(w.verschil)}` : "nog geen wijzigingen"}${dood ? ` · ${dood} dood in totaal` : ""}</span></span>${B.vislog ? `<span class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn ghost" data-vis="eraf" data-id="${r.id}" aria-label="${AQ.esc(r.naam)} eraf" ${r.aantal ? "" : "disabled"}>−</button><button class="btn ghost" data-vis="erbij" data-id="${r.id}" aria-label="${AQ.esc(r.naam)} erbij">+</button></span>` : ""}</div>`;
  }).join("") || '<p class="empty">Nog geen dieren ingevuld.</p>');

  // Laatste 6 maanden
  const nu = new Date(AQ.today() + "T12:00"), som = (r, ...k) => r.filter(x => k.includes(x.soort)).reduce((n, x) => n + Math.abs(x.verschil), 0) || "–";
  $("#v-maand").innerHTML = `<table><thead><tr><th>Maand</th><th>Dood</th><th>Gekocht</th><th>Geboren</th><th>Weggegeven</th></tr></thead><tbody>${[0, 1, 2, 3, 4, 5].map(i => {
    const d = new Date(nu.getFullYear(), nu.getMonth() - i, 1, 12), m = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"), r = log.filter(x => x.datum.startsWith(m)), dood = som(r, "sterfte");
    return `<tr><td>${d.toLocaleDateString("nl-NL", { month: "long", year: "numeric" })}</td><td${dood === "–" ? "" : ' class="late" style="font-weight:800"'}>${dood}</td><td>${som(r, "aankoop")}</td><td>${som(r, "geboren")}</td><td>${som(r, "weggegeven")}</td></tr>`; }).join("")}</tbody></table>`;

  $("#v-log").innerHTML = (B.vislog || []).map(x => {
    const w = x.soort === "sterfte" ? waterRond(x.datum) : null, vast = ["start", "verwijderd"].includes(x.soort);
    return `<div class="logi vlog"><span class="vn ${x.soort === "sterfte" ? "late" : ""}">${x.soort === "start" ? x.verschil : plusmin(x.verschil)}</span><span style="flex:1"><b>${AQ.esc(x.naam)}</b> <span class="by">· ${datumJaar(x.datum)}${x.done_by_name ? " · " + AQ.esc(x.done_by_name) : ""}</span>
      ${x.notitie ? `<br>${AQ.esc(x.notitie)}` : ""}${w ? `<br><span class="hint">${!w.gemeten ? "Water in de 14 dagen ervoor niet gemeten" : w.uit.length ? "Water toen niet goed: " + AQ.esc(w.uit.join(", ")) : "Water toen goed"}</span>` : ""}</span>
      <span class="row" style="gap:6px;justify-content:flex-end">${vast ? `<span class="hint">${AQB.REDEN[x.soort]}</span>` : `<select data-visreden="${x.id}" aria-label="Reden">${AQB.redenen(x.verschil).map(k => `<option value="${k}"${k === x.soort ? " selected" : ""}>${AQB.REDEN[k]}</option>`).join("")}</select><button class="btn ghost" data-visweg="${x.id}" title="Haalt de regel weg en zet het aantal terug">Ongedaan</button>`}</span></div>`;
  }).join("") || '<p class="empty">Nog geen wijzigingen.</p>';

  $("#v-tel").innerHTML = B.tel.map(x => `<div class="logi"><span><span class="dot d-${x.alles_er ? "ok" : "warn"}"></span> <b>${AQ.nice(x.done_on)}</b>${x.done_by_name ? ` <span class="by">· ${AQ.esc(x.done_by_name)}</span>` : ""}<br><span class="hint">${telTekst(x)}</span></span></div>`).join("") || '<p class="empty">Nog niet geteld.</p>';
}
document.addEventListener("click", async e => {
  const v = e.target.closest("[data-vis]"), weg = e.target.closest("[data-visweg]");
  if (v && await AQB.wijzig(sb, B.bew || [], v.dataset.vis, v.dataset.id)) { toast("Opgeslagen"); load(); }
  if (e.target.closest("[data-vislijst]") && await AQB.lijst(sb)) { toast("Lijst opgeslagen"); load(); }
  if (weg && armed(weg)) { const { error } = await sb.rpc("aq_vis_ongedaan", { p_id: +weg.dataset.visweg }); if (error) toast(error.message); else { toast("Ongedaan gemaakt"); load(); } }
});
document.addEventListener("change", async e => {
  const r = e.target.closest("[data-visreden]"); if (!r) return;
  const { error } = await sb.from("aq_vislog").update({ soort: r.value }).eq("id", +r.dataset.visreden);
  toast(error ? "Opslaan mislukt: " + error.message : "Reden aangepast"); load();
});

// ---------- Taak bewerken ----------
let editing = null;
function openEdit(t) {
  const isNew = !t;
  t = t || { id: "", title: "", description: "", kind: "interval", days: [0, 1, 2, 3, 4, 5, 6], every_days: 7, due_date: AQ.today(), remind_time: null, anim: "duim", active: true, sort: (B.tasks.at(-1)?.sort || 0) + 1 };
  editing = { t, isNew };
  $("#edit").innerHTML = `
   <h2>${isNew ? "Nieuwe taak" : "Taak aanpassen"}</h2>
   <label for="e-title">Titel</label><input id="e-title" required maxlength="60" value="${AQ.esc(t.title)}">
   <label for="e-desc" style="margin-top:10px">Uitleg voor Jayden</label><textarea id="e-desc" rows="3" maxlength="300">${AQ.esc(t.description)}</textarea>
   <div class="grid" style="margin-top:10px">
    <div><label for="e-kind">Soort</label><select id="e-kind"><option value="dagelijks">Op vaste dagen</option><option value="interval">Elke zoveel dagen (onderhoud)</option></select></div>
    <div><label for="e-time">Melding om <span class="hint">(leeg = standaard)</span></label><input id="e-time" type="time" value="${tt(t.remind_time)}"></div>
    <div><label for="e-input">Bij afvinken eerst invullen</label><select id="e-input"><option value="">Niets</option><option value="temp">Temperatuur</option><option value="water">Alle waterwaardes</option></select></div>
    <div><label for="e-anim">Animatie <button type="button" class="btn ghost" id="e-play" style="min-height:28px;padding:2px 10px;margin-left:6px">Bekijk</button></label><select id="e-anim">${Object.entries(AQAnim.SCENES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("")}</select></div>
   </div>
   <label class="opt"><input type="checkbox" id="e-perday" ${Object.values(t.day_times || {}).some(Boolean) ? "checked" : ""}><span>Eigen meldingstijd op sommige dagen<br><span class="hint">Alleen voor deze taak. Lege dagen volgen de tijd hierboven, of anders de standaard: ${AQ.esc(stdSummary())}.</span></span></label>
   <div id="e-times" class="grid" style="grid-template-columns:repeat(auto-fill,minmax(120px,1fr))">${dayGrid("e-t", t.day_times)}</div>
   <div id="e-dag" style="margin-top:12px"><label>Op welke dagen?</label><div class="days">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label><input type="checkbox" value="${d}" ${t.days.includes(d) ? "checked" : ""}>${AQ.DAYS_LONG[d]}</label>`).join("")}</div></div>
   <div id="e-int" style="margin-top:12px">
    <div class="grid"><div><label for="e-every">Elke … dagen</label><input id="e-every" type="number" min="1" max="365" value="${t.every_days || 7}"></div>
    <div><label for="e-next">Volgende keer</label><input id="e-next" type="date" value="${AQ.eff(t) || AQ.today()}"></div></div>
    ${isNew ? "" : `<label class="opt"><input type="radio" name="mode" value="eenmalig" checked><span>Alleen deze keer verschuiven<br><span class="hint">Daarna gaat het verder in het oude ritme (${AQ.nice(t.due_date)}, ${AQ.nice(AQ.addDays(t.due_date, t.every_days))}, …)</span></span></label>
    <label class="opt"><input type="radio" name="mode" value="ritme"><span>Nieuw ritme vanaf deze datum<br><span class="hint">Alle volgende keren schuiven mee</span></span></label>`}
    <div class="preview" id="e-prev"></div>
   </div>
   <label class="opt" style="margin-top:12px"><input type="checkbox" id="e-active" ${t.active ? "checked" : ""}><span>Actief (Jayden ziet deze taak)</span></label>
   <div class="row" style="margin-top:14px;justify-content:space-between"><div class="row"><button class="btn" type="submit">Opslaan</button><button class="btn ghost" type="button" id="e-cancel">Annuleren</button></div>${isNew ? "" : '<button class="btn ghost" type="button" id="e-del" style="color:var(--bad)">Verwijderen</button>'}</div>`;
  $("#e-kind").value = t.kind; $("#e-anim").value = AQAnim.sceneFor(t); $("#e-input").value = AQ.inputFor(t);
  editToggle(); $("#modal").classList.add("on"); $("#e-title").focus();
}
function editToggle() {
  $("#e-times").hidden = !$("#e-perday").checked;
  const iv = $("#e-kind").value === "interval";
  $("#e-dag").hidden = iv; $("#e-int").hidden = !iv;
  if (!iv) return;
  const n = Math.max(1, +$("#e-every").value || 7), next = $("#e-next").value || AQ.today();
  const mode = document.querySelector('input[name=mode]:checked')?.value || "ritme";
  let after = [];
  if (mode === "ritme" || !editing.t.due_date) { for (let i = 1; i <= 3; i++) after.push(AQ.addDays(next, n * i)); }
  else { let r = editing.t.due_date; while (after.length < 3) { if (r > next) after.push(r); r = AQ.addDays(r, n); } }
  $("#e-prev").innerHTML = `<b>Planning:</b> ${AQ.nice(next)}, daarna ${after.map(d => AQ.nice(d)).join(", ")}, …`;
}
$("#edit").addEventListener("input", editToggle);
$("#edit").addEventListener("click", async e => {
  if (e.target.id === "e-cancel") closeEdit();
  if (e.target.id === "e-play") AQAnim.play($("#e-anim").value, { title: "Voorbeeld", sub: $("#e-title").value || "Zo ziet Jayden het" });
  if (e.target.id === "e-del" && armed(e.target)) {
    const { error } = await sb.from("aq_tasks").delete().eq("id", editing.t.id);
    if (error) return toast("Verwijderen mislukt: " + error.message);
    closeEdit(); toast("Taak verwijderd"); load();
  }
});
$("#edit").addEventListener("submit", async e => {
  e.preventDefault();
  const { t, isNew } = editing;
  const row = { title: $("#e-title").value.trim(), description: $("#e-desc").value.trim(), kind: $("#e-kind").value, remind_time: $("#e-time").value || null, anim: $("#e-anim").value, input: $("#e-input").value, active: $("#e-active").checked, day_times: {} };
  if ($("#e-perday").checked) row.day_times = readGrid("e-t", row.remind_time);
  if (row.kind === "dagelijks") {
    row.days = [...document.querySelectorAll("#e-dag input:checked")].map(i => +i.value);
    row.every_days = null; row.due_date = null; row.due_override = null;
  } else {
    row.every_days = Math.max(1, +$("#e-every").value || 7);
    const next = $("#e-next").value || AQ.today();
    const mode = document.querySelector('input[name=mode]:checked')?.value || "ritme";
    if (mode === "ritme" || !t.due_date || t.kind !== "interval") { row.due_date = next; row.due_override = null; }
    else { row.due_date = t.due_date; row.due_override = next === t.due_date ? null : next; }
  }
  let res;
  if (isNew) {
    row.id = row.title.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) + "-" + Date.now().toString(36);
    row.sort = t.sort; res = await sb.from("aq_tasks").insert(row);
  } else res = await sb.from("aq_tasks").update(row).eq("id", t.id);
  if (res.error) return toast("Opslaan mislukt: " + res.error.message);
  closeEdit(); toast("Opgeslagen"); load();
});
function closeEdit() { $("#modal").classList.remove("on"); editing = null; }
$("#modal").addEventListener("click", e => { if (e.target.id === "modal") closeEdit(); });
addEventListener("keydown", e => { if (e.key === "Escape" && editing) closeEdit(); });
$("#btnNew").addEventListener("click", () => openEdit(null));

document.addEventListener("click", async e => {
  const ed = e.target.closest("[data-edit]"), dm = e.target.closest("[data-delm]"), dc = e.target.closest("[data-delc]");
  if (ed) openEdit(B.tasks.find(t => t.id === ed.dataset.edit));
  if (dm && armed(dm)) { const { error } = await sb.from("aq_measurements").delete().eq("id", dm.dataset.delm); if (error) toast(error.message); else { toast("Meting gewist"); load(); } }
  if (dc && armed(dc)) { const { error } = await sb.rpc("aq_undo", { p_id: +dc.dataset.delc }); if (error) toast(error.message); else { toast("Gewist"); load(); } }
});

// ---------- Instellingen ----------
$("#st-perday").addEventListener("change", () => { $("#st-times").hidden = !$("#st-perday").checked; });
$("#setForm").addEventListener("submit", async e => {
  e.preventDefault();
  const { error } = await sb.from("aq_settings").update({ tank_name: $("#st-tank").value.trim(), liters: +$("#st-l").value, second_remind: $("#st-r2").value || null, remind_default: $("#st-def").value || "17:00", remind_days: $("#st-perday").checked ? readGrid("st-t", $("#st-def").value) : {}, params: [...document.querySelectorAll("#st-params input:checked")].map(i => i.value), updated_at: new Date().toISOString() }).eq("id", 1);
  if (error) toast("Opslaan mislukt: " + error.message); else { toast("Instellingen opgeslagen"); load(); }
});

let deferred = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferred = e; $("#btnInstall").hidden = false; });
$("#btnInstall").addEventListener("click", async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $("#btnInstall").hidden = true; });
async function pushUI() {
  const ps = await AQ.pushState().catch(() => "niet");
  $("#btnPush").hidden = ps === "aan" || ps === "niet"; $("#btnPushOff").hidden = ps !== "aan";
  $("#pushTxt").textContent = ps === "aan" ? "Meldingen staan aan op dit apparaat." : ps === "geblokkeerd" ? "Meldingen zijn geblokkeerd in de instellingen van je browser of telefoon." :
    ps === "niet" ? (AQ.isIOS() && !AQ.isStandalone() ? "Op een iPhone: zet deze pagina eerst op je beginscherm (Deel > Zet op beginscherm) en open hem daar." : "Meldingen worden op dit apparaat niet ondersteund.") : "";
}
$("#btnPush").addEventListener("click", async () => { try { await AQ.enablePush(sb, "beheer"); toast("Meldingen staan aan"); } catch (e) { toast(e.message || "Lukte niet"); } pushUI(); });
$("#btnPushOff").addEventListener("click", async () => {
  const reg = await navigator.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription();
  if (sub) await sb.rpc("aq_remove_sub", { p_endpoint: sub.endpoint, p_role: "beheer" });
  toast("Meldingen voor beheer staan uit"); $("#btnPushOff").hidden = true; $("#btnPush").hidden = false;
});

// ---------- Gezinsleden ----------
let M = [];
async function memberCall(body) {
  const { data, error } = await sb.functions.invoke("aq-members", { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); if (j.error) msg = j.error; } catch (e) {}
    if (/Failed to send|not found|404/i.test(msg)) msg = "De functie aq-members staat nog niet in Supabase (README stap 4).";
    throw new Error(msg);
  }
  return data;
}
async function loadMembers() {
  try { M = (await memberCall({ action: "list" })).members || []; }
  catch (e) { $("#m-list").innerHTML = `<div class="card"><p class="late" style="font-weight:700;margin:0">${AQ.esc(e.message)}</p></div>`; return; }
  const me = (await sb.auth.getUser()).data.user?.email;
  $("#m-list").innerHTML = M.map(m => `<div class="card"><div class="trow"><h3>${AQ.esc(m.name)}<span class="tag">${m.role === "beheer" ? "beheer" : "kind"}</span>${m.email === me ? '<span class="tag">jij</span>' : ""}</h3>
    <div class="row"><button class="btn ghost" data-medit="${AQ.esc(m.email)}">Aanpassen</button>${m.email === me ? "" : `<button class="btn ghost" data-mdel="${AQ.esc(m.email)}" style="color:var(--bad)">Verwijderen</button>`}</div></div>
    <p class="hint" style="font-size:15px;margin:6px 0 0">${AQ.esc(m.email)} · ${!m.has_account ? '<span class="late">nog geen account</span>' : m.last_sign_in_at ? "laatst ingelogd " + AQ.nice(m.last_sign_in_at.slice(0, 10)) : "nog nooit ingelogd"}</p></div>`).join("")
    || '<div class="card empty">Nog geen gezinsleden.</div>';
}
function openMember(m) {
  const isNew = !m; m = m || { name: "", email: "", role: "kind" };
  $("#medit").innerHTML = `<h2>${isNew ? "Gezinslid toevoegen" : "Gezinslid aanpassen"}</h2>
    <label for="m-name">Naam</label><input id="m-name" required maxlength="30" value="${AQ.esc(m.name)}">
    <label for="m-mail" style="margin-top:10px">E-mail (om mee in te loggen)</label><input id="m-mail" type="email" required value="${AQ.esc(m.email)}" ${isNew ? "" : "readonly"}>
    <label for="m-pw" style="margin-top:10px">${isNew || !m.has_account ? "Wachtwoord" : "Nieuw wachtwoord <span class='hint'>(leeg = niet wijzigen)</span>"}</label><input id="m-pw" type="text" autocomplete="off" minlength="6" ${isNew || !m.has_account ? "required" : ""} placeholder="minstens 6 tekens">
    <label for="m-role" style="margin-top:10px">Rol</label><select id="m-role"><option value="kind">Kind: afvinken en metingen invullen</option><option value="beheer">Beheer: alles zien en aanpassen</option></select>
    <p class="late" id="m-err" style="font-weight:700;min-height:1em"></p>
    <div class="row"><button class="btn" type="submit" id="m-save">Opslaan</button><button class="btn ghost" type="button" id="m-cancel">Annuleren</button></div>`;
  $("#m-role").value = m.role; $("#mmodal").classList.add("on"); $(isNew ? "#m-name" : "#m-pw").focus();
}
$("#btnMember").addEventListener("click", () => openMember(null));
$("#mmodal").addEventListener("click", e => { if (e.target.id === "mmodal" || e.target.id === "m-cancel") $("#mmodal").classList.remove("on"); });
$("#medit").addEventListener("submit", async e => {
  e.preventDefault(); $("#m-err").textContent = ""; $("#m-save").disabled = true;
  try {
    await memberCall({ action: "save", name: $("#m-name").value.trim(), email: $("#m-mail").value.trim(), password: $("#m-pw").value, role: $("#m-role").value });
    $("#mmodal").classList.remove("on"); toast("Opgeslagen"); loadMembers();
  } catch (x) { $("#m-err").textContent = x.message; }
  $("#m-save").disabled = false;
});
document.addEventListener("click", async e => {
  const ed = e.target.closest("[data-medit]"), del = e.target.closest("[data-mdel]");
  if (ed) openMember(M.find(m => m.email === ed.dataset.medit));
  if (del && armed(del)) {
    try { await memberCall({ action: "remove", email: del.dataset.mdel, delete_account: true }); toast("Verwijderd"); loadMembers(); } catch (x) { toast(x.message); }
  }
});

// ---------- Testmelding ----------
async function testPush(target, btn) {
  btn.disabled = true; $("#testTxt").textContent = "Versturen…";
  try {
    const r = await memberCall({ action: "test", target });
    $("#testTxt").textContent = !r.devices
      ? (target === "kinderen" ? "Er is nog geen kind met meldingen aan. Laat ze in de app op 'Meldingen aanzetten' tikken." : "Op geen enkel apparaat van jou staan de meldingen aan. Klik eerst op 'Meldingen aanzetten'.")
      : `Verstuurd naar ${r.sent} van ${r.devices} apparaat${r.devices === 1 ? "" : "en"} (${r.names.join(", ")}).${r.failed.length ? " Niet gelukt bij: " + r.failed.join(", ") + "." : " Kijk op de telefoon!"}`;
  } catch (e) { $("#testTxt").textContent = "Lukte niet: " + e.message; }
  btn.disabled = false;
}
$("#btnTestMe").addEventListener("click", e => testPush("mij", e.target));
$("#btnTestKids").addEventListener("click", e => testPush("kinderen", e.target));

// ---------- Waterwaardes aanpassen ----------
const num = v => { const x = String(v ?? "").replace(",", ".").trim(); return x === "" || isNaN(+x) ? null : +x; };
let pEdit = null;
async function saveDefs(defs, msg) {
  const { error } = await sb.from("aq_settings").update({ param_defs: defs, updated_at: new Date().toISOString() }).eq("id", 1);
  if (error) { toast("Opslaan lukte niet: " + error.message); return false; }
  toast(msg); await load(); return true;
}
const mengKleur = (a, b, t) => "#" + [1, 3, 5].map(i => Math.round(parseInt(a.substr(i, 2), 16) * (1 - t) + parseInt(b.substr(i, 2), 16) * t).toString(16).padStart(2, "0")).join("");
function stepColors(p, steps) {
  const bekend = p.steps && p.c && p.steps.length === p.c.length ? p.steps.map((v, i) => [+v, p.c[i]]).sort((a, b) => a[0] - b[0]) : [];
  const auto = AQ.kleuren(steps.length, p.basis);
  return steps.map((v, i) => {
    const zelf = bekend.find(([w]) => w === v); if (zelf) return zelf[1];
    // Nieuw vakje: kleur tussen de buren in mengen, zodat hij in de reeks past
    const voor = [...bekend].reverse().find(([w]) => w < v), na = bekend.find(([w]) => w > v);
    if (voor && na) return mengKleur(voor[1], na[1], (v - voor[0]) / (na[0] - voor[0]));
    return (voor || na) ? (voor || na)[1] : auto[i];
  });
}
function drawColors() {
  const steps = $("#p-steps").value.split(/[;\s]+|,(?=\s)|,(?!\d)/).map(num).filter(v => v != null);
  const huidig = [...document.querySelectorAll("#p-cols input")].map(i => i.value);
  const oudeSteps = (pEdit.lastSteps || []);
  const c = steps.map((v, i) => { const j = oudeSteps.indexOf(v); return j >= 0 && huidig[j] ? huidig[j] : stepColors(pEdit.p, steps)[i]; });
  pEdit.lastSteps = steps;
  $("#p-cols").innerHTML = steps.map((v, i) => `<label><input type="color" value="${c[i]}">${v}</label>`).join("") || '<span class="hint">Vul eerst de waardes van de vakjes in.</span>';
  $("#p-colwrap").hidden = $("#p-m").value === "getal";
}
function openParam(k) {
  const isNew = !k, p = isNew ? { k: "", n: "", u: "mg/l", g: [0, 0], o: [0, 0], m: "getal", eigen: true } : AQ.PARAMS.find(x => x.k === k);
  const std = AQ.DEFAULTS.find(x => x.k === p.k);
  pEdit = { p, isNew, lastSteps: p.steps || [] };
  $("#pedit").innerHTML = `<h2>${isNew ? "Waarde toevoegen" : "Waarde aanpassen"}</h2>
    <div class="grid"><div><label for="p-n">Naam</label><input id="p-n" required maxlength="30" value="${AQ.esc(AQ.label(p))}"></div>
    <div><label for="p-u">Eenheid</label><input id="p-u" maxlength="12" value="${AQ.esc(p.u)}" placeholder="bv. mg/l"></div></div>
    <p class="hint" style="margin:10px 0 4px"><b>Goed</b> = groen. Buiten <b>rood</b> = echt niet goed: dan krijg jij een melding. Daartussen is oranje.</p>
    <div class="grid"><div><label for="p-g0">Goed vanaf</label><input id="p-g0" inputmode="decimal" value="${p.g[0]}"></div><div><label for="p-g1">Goed tot en met</label><input id="p-g1" inputmode="decimal" value="${p.g[1]}"></div>
    <div><label for="p-o0">Rood onder</label><input id="p-o0" inputmode="decimal" value="${p.o[0]}"></div><div><label for="p-o1">Rood boven</label><input id="p-o1" inputmode="decimal" value="${p.o[1]}"></div></div>
    <label for="p-m" style="margin-top:10px">Invullen met</label><select id="p-m"><option value="strip">Kleurvakjes aantikken of getal typen (teststrip, kleurenkaart)</option><option value="getal">Alleen een getal typen (druppeltest, thermometer)</option></select>
    <label for="p-steps" style="margin-top:10px">Waardes van de vakjes <span class="hint">(zoals op het potje of de kaart, gescheiden door ; of spaties)</span></label><input id="p-steps" value="${(p.steps || []).join("; ")}" placeholder="bv. 0; 0,5; 1; 3; 5; 10">
    <div id="p-colwrap" style="margin-top:8px"><span class="hint">Kleur per vakje (tik om te kiezen):</span><div class="cols" id="p-cols" style="margin-top:4px"></div></div>
    <label for="p-lo" style="margin-top:10px">Advies als het te laag is <span class="hint">(mag leeg)</span></label><input id="p-lo" maxlength="200" value="${AQ.esc(p.lo || "")}">
    <label for="p-hi" style="margin-top:10px">Advies als het te hoog is <span class="hint">(mag leeg)</span></label><input id="p-hi" maxlength="200" value="${AQ.esc(p.hi || "")}">
    <label for="p-dlo" style="margin-top:10px">Stappenplan als het te laag is <span class="hint">(één stap per regel, leeg = standaard)</span></label><textarea id="p-dlo" rows="3" placeholder="${AQ.esc(((AQ.STAPPEN[p.k] || {}).lo || []).join("\n"))}">${AQ.esc((p.doe_lo || []).join("\n"))}</textarea>
    <label for="p-dhi" style="margin-top:10px">Stappenplan als het te hoog is <span class="hint">(één stap per regel, leeg = standaard)</span></label><textarea id="p-dhi" rows="3" placeholder="${AQ.esc(((AQ.STAPPEN[p.k] || {}).hi || []).join("\n"))}">${AQ.esc((p.doe_hi || []).join("\n"))}</textarea>
    <p class="hint">Bij stoffen die door verversen omlaag gaan (zoals nitraat) rekent de app er zelf bij uit hoeveel water er ververst moet worden.</p>
    <p class="late" id="p-err" style="font-weight:700;min-height:1em"></p>
    <div class="row" style="justify-content:space-between"><div class="row"><button class="btn" type="submit">Opslaan</button><button class="btn ghost" type="button" data-pclose>Annuleren</button></div>
    ${isNew ? "" : p.eigen ? '<button class="btn ghost" type="button" id="p-del" style="color:var(--bad)">Verwijderen</button>' : std ? '<button class="btn ghost" type="button" id="p-std">Standaard terugzetten</button>' : ""}</div>`;
  $("#p-m").value = p.m === "getal" || (!isNew && !(p.steps && p.steps.length)) ? "getal" : "strip";
  if (isNew) $("#p-m").value = "getal";
  drawColors();
  $("#pmodal").classList.add("on"); $("#p-n").focus();
}
$("#pedit").addEventListener("input", e => { if (e.target.id === "p-steps" || e.target.id === "p-m") drawColors(); });
$("#pedit").addEventListener("change", e => { if (e.target.id === "p-m") drawColors(); });
$("#pmodal").addEventListener("click", async e => {
  if (e.target.id === "pmodal" || e.target.closest("[data-pclose]")) return $("#pmodal").classList.remove("on");
  const k = pEdit && pEdit.p.k;
  if (e.target.id === "p-del" && armed(e.target)) {
    if (await saveDefs(AQ.PARAMS.filter(p => p.k !== k), "Waarde verwijderd")) $("#pmodal").classList.remove("on");
  }
  if (e.target.id === "p-std" && armed(e.target)) {
    const std = AQ.DEFAULTS.find(x => x.k === k);
    if (await saveDefs(AQ.PARAMS.map(p => p.k === k ? std : p), "Standaard teruggezet")) $("#pmodal").classList.remove("on");
  }
});
$("#pedit").addEventListener("submit", async e => {
  e.preventDefault();
  const err = t => { $("#p-err").textContent = t; };
  const n = $("#p-n").value.trim(), g = [num($("#p-g0").value), num($("#p-g1").value)], o = [num($("#p-o0").value), num($("#p-o1").value)];
  if (!n) return err("Vul een naam in.");
  if (g.includes(null) || o.includes(null)) return err("Vul bij de grenzen overal een getal in.");
  if (g[0] > g[1]) return err("'Goed vanaf' moet kleiner zijn dan 'goed tot en met'.");
  o[0] = Math.min(o[0], g[0]); o[1] = Math.max(o[1], g[1]);               // rood ligt altijd buiten groen
  const m = $("#p-m").value;
  const steps = $("#p-steps").value.split(/[;\s]+|,(?=\s)|,(?!\d)/).map(num).filter(v => v != null);
  if (m === "strip" && steps.length < 2) return err("Vul minstens twee waardes voor de vakjes in, of kies 'Alleen een getal typen'.");
  const c = [...document.querySelectorAll("#p-cols input")].map(i => i.value);
  const p = { ...pEdit.p, n, l: n, u: $("#p-u").value.trim(), g, o, m, lo: $("#p-lo").value.trim() || undefined, hi: $("#p-hi").value.trim() || undefined };
  const regels = id => $(id).value.split("\n").map(x => x.trim()).filter(Boolean);
  p.doe_lo = regels("#p-dlo"); p.doe_hi = regels("#p-dhi"); if (!p.doe_lo.length) delete p.doe_lo; if (!p.doe_hi.length) delete p.doe_hi;
  if (steps.length) { p.steps = steps; p.c = c.length === steps.length ? c : AQ.kleuren(steps.length); } else { delete p.steps; delete p.c; }
  let defs = AQ.PARAMS.map(x => ({ ...x }));
  if (pEdit.isNew) {
    let k = "x_" + n.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 20);
    while (defs.some(x => x.k === k) || AQ.COLS.includes(k)) k += "2";
    p.k = k; p.eigen = true; defs.push(p);
  } else defs = defs.map(x => x.k === p.k ? p : x);
  if (await saveDefs(defs, "Opgeslagen")) {
    $("#pmodal").classList.remove("on");
    if (pEdit.isNew) toast("Toegevoegd. Vink hem aan en klik op Opslaan om hem in de app te zetten.");
  }
});
$("#btnParamNew").addEventListener("click", () => openParam(null));
$("#btnParamReset").addEventListener("click", async e => { if (armed(e.target)) await saveDefs([], "Alles staat weer op standaard"); });
document.addEventListener("click", e => { const b = e.target.closest("[data-pedit]"); if (b) openParam(b.dataset.pedit); });

// ---------- Vernieuwen ----------
$("#btnRefresh").addEventListener("click", async () => {
  if ($("#nav").hidden) return location.reload();          // nog niet ingelogd: hele pagina opnieuw
  const ic = $("#refIcon"), btn = $("#btnRefresh"); ic.classList.add("draait"); btn.disabled = true;
  try {
    await load();
    if ((location.hash || "").slice(1) === "gezin") await loadMembers();
    await pushUI();
    toast("Bijgewerkt");
  } catch (e) { toast("Vernieuwen lukte niet. Heb je internet?"); }
  ic.classList.remove("draait"); btn.disabled = false;
});

function route() {
  if ($("#nav").hidden) return;
  const t = (location.hash || "#overzicht").slice(1), ok = ["overzicht", "taken", "water", "vissen", "logboek", "gezin", "instellingen"].includes(t) ? t : "overzicht";
  if (ok === "gezin") loadMembers();
  document.querySelectorAll("main section").forEach(s => s.classList.toggle("on", s.id === "s-" + ok));
  document.querySelectorAll("#tabs a").forEach(a => a.classList.toggle("on", a.dataset.t === ok));
}
addEventListener("hashchange", route);
document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("#nav").hidden) load(); });
AQ.registerSW();
start();
}
