// Bewoners van het aquarium: lijst invullen en tellen of ze er nog allemaal zijn.
// AQB.tellen(sb)  → Promise<{ alles_er, resultaat } | null>   (null = gesloten zonder opslaan)
// AQB.lijst(sb)   → Promise<boolean>                          (true = lijst opgeslagen)
// AQB.wijzig(sb, rijen, "erbij" | "eraf", id) → Promise<boolean>  (aankoop, sterfte enz. met datum en notitie)
// AQB.signaal(log) → sterfte van de laatste tijd, met niveau ok/warn/bad
(function () {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const css = `
.aqb-ov{position:fixed;inset:0;z-index:45;display:grid;place-items:center;background:rgba(3,25,35,.7);padding:14px}
.aqb-box{width:min(560px,100%);max-height:92vh;overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:18px;box-shadow:0 20px 60px rgba(0,0,0,.4)}
.aqb-box h2{margin:0 0 4px}
.aqb-rij{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line)}
.aqb-rij:last-of-type{border-bottom:0}
.aqb-naam{flex:1;min-width:0}
.aqb-naam b{display:block;font-size:17px}
.aqb-tel{display:flex;align-items:center;gap:6px}
.aqb-tel button{width:44px;height:44px;border-radius:50%;border:0;background:var(--deep);color:#fff;font:800 22px Nunito,sans-serif;cursor:pointer}
.aqb-tel button:active{transform:scale(.9)}
.aqb-tel output{min-width:46px;text-align:center;font:800 22px Nunito,sans-serif}
.aqb-rij.goed output{color:var(--ok)}
.aqb-rij.goed .aqb-naam b::after{content:" ✓";color:var(--ok)}
.aqb-rij.meer output{color:var(--warn)}
.aqb-knoppen{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
.aqb-knoppen .btn{flex:1}
.aqb-let{background:color-mix(in srgb,var(--warn) 18%,transparent);border-radius:12px;padding:10px 12px;margin-top:12px;font-weight:700}
.aqb-edit{display:grid;grid-template-columns:1fr 84px 44px;gap:8px;align-items:center;margin-bottom:8px}
.aqb-edit button{height:44px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--soft);font-size:20px;cursor:pointer}
.aqb-waarom{grid-column:1/-1;margin:-2px 0 6px}
.aqb-link{background:none;border:0;color:var(--soft);text-decoration:underline;font:inherit;font-size:14px;cursor:pointer;margin-top:12px;padding:6px 0}`;
  let styled = false;
  function overlay() {
    if (!styled) { const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st); styled = true; }
    const ov = document.createElement("div"); ov.className = "aqb-ov";
    ov.innerHTML = '<div class="aqb-box" role="dialog" aria-modal="true"></div>';
    document.body.appendChild(ov);
    return { ov, box: ov.firstChild, close: () => ov.remove() };
  }

  async function laad(sb) {
    const { data, error } = await sb.from("aq_bewoners").select("*").order("sort").order("id");
    if (error) throw error;
    return data || [];
  }

  // ---------- Redenen en sterfte ----------
  const REDEN = { aankoop: "Gekocht", geboren: "Geboren", sterfte: "Gestorven", weggegeven: "Weggegeven", aangepast: "Aangepast", verwijderd: "Uit de lijst gehaald", start: "Beginstand" };
  const redenen = verschil => verschil > 0 ? ["aankoop", "geboren", "aangepast"] : ["sterfte", "weggegeven", "aangepast"];
  const opties = (verschil, nu) => redenen(verschil).map(k => `<option value="${k}"${k === nu ? " selected" : ""}>${k === "aangepast" ? "Lijst klopte niet" : REDEN[k]}</option>`).join("");
  const wijzigRpc = (sb, id, naam, soort, verschil, datum, notitie) => sb.rpc("aq_vis_wijzig", { p_id: id, p_naam: naam, p_soort: soort, p_verschil: verschil, p_datum: datum || null, p_notitie: notitie || null });
  const bestaatNiet = e => e && (e.code === "PGRST202" || e.code === "42883");      // visbestand.sql nog niet gedraaid

  // Regelmatig sterfte? Telt dieren en verschillende dagen, want één slechte dag is iets anders dan elke week een dode vis.
  function signaal(log, vandaag = AQ.today()) {
    const dood = (log || []).filter(l => l.soort === "sterfte");
    const tussen = (van, tot) => dood.filter(l => { const d = AQ.diff(vandaag, l.datum); return d >= van && d < tot; });
    const som = r => r.reduce((n, l) => n - l.verschil, 0);
    const maand = tussen(0, 30), n30 = som(maand), n7 = som(tussen(0, 7)), vorige = som(tussen(30, 60)), dagen = new Set(maand.map(l => l.datum)).size;
    const niveau = dagen >= 3 || n7 >= 3 ? "bad" : dagen >= 2 || n30 >= 3 ? "warn" : "ok";
    return { niveau, n30, n7, vorige, dagen };
  }

  // ---------- Erbij of eraf ----------
  function wijzig(sb, rijen, kant, id) {
    const o = overlay(), plus = kant === "erbij", teken = plus ? 1 : -1;
    const keuze = plus ? rijen : rijen.filter(r => r.aantal > 0);
    return new Promise(klaar => {
      const stop = v => { o.close(); klaar(v); };
      o.box.innerHTML = `<form><h2>${plus ? "Erbij gekomen" : "Gestorven of weg"}</h2>
        <label for="aqb-s" style="margin-top:12px">Soort</label><select id="aqb-s">${keuze.map(r => `<option value="${r.id}"${String(r.id) === String(id) ? " selected" : ""}>${esc(r.naam)} (nu ${r.aantal})</option>`).join("")}${plus ? '<option value="">Nieuwe soort…</option>' : ""}</select>
        <div data-nieuw hidden><label for="aqb-n" style="margin-top:10px">Naam van de nieuwe soort</label><input id="aqb-n" maxlength="40" autocomplete="off" placeholder="bijv. Neontetra"></div>
        <div class="grid" style="margin-top:10px"><div><label for="aqb-r">Wat is er gebeurd?</label><select id="aqb-r">${opties(teken, plus ? "aankoop" : "sterfte")}</select></div>
          <div><label for="aqb-a">Hoeveel?</label><input id="aqb-a" type="number" inputmode="numeric" min="1" max="999" value="1" required></div>
          <div><label for="aqb-d">Datum</label><input id="aqb-d" type="date" max="${AQ.today()}" value="${AQ.today()}" required></div></div>
        <label for="aqb-t" style="margin-top:10px">Notitie <span class="hint">(mag leeg)</span></label><input id="aqb-t" maxlength="200" autocomplete="off" placeholder="${plus ? "bijv. winkel of prijs" : "bijv. witte stippen, lag op de bodem"}">
        <p class="late" data-fout role="alert" style="font-weight:700;min-height:1em;margin:8px 0 0"></p>
        <div class="aqb-knoppen"><button class="btn ghost" type="button" data-terug>Annuleren</button><button class="btn" type="submit">Opslaan</button></div></form>`;
      const q = s => o.box.querySelector(s);
      const nieuw = () => { q("[data-nieuw]").hidden = q("#aqb-s").value !== ""; };
      nieuw(); q("#aqb-s").onchange = nieuw; q("[data-terug]").onclick = () => stop(false); q("#aqb-a").focus();
      q("form").onsubmit = async e => {
        e.preventDefault();
        const knop = q("[type=submit]"), bid = q("#aqb-s").value;
        knop.disabled = true; q("[data-fout]").textContent = "";
        const { error } = await wijzigRpc(sb, bid ? +bid : null, bid ? null : q("#aqb-n").value.trim(), q("#aqb-r").value, teken * Math.abs(parseInt(q("#aqb-a").value, 10) || 0), q("#aqb-d").value, q("#aqb-t").value.trim());
        if (!error) return stop(true);
        q("[data-fout]").textContent = bestaatNiet(error) ? "Draai eerst supabase/visbestand.sql in Supabase (zie README)." : "Opslaan lukte niet: " + error.message;
        knop.disabled = false;
      };
    });
  }

  // ---------- Lijst invullen ----------
  function lijstScherm(sb, box, rijen, klaar) {
    let werk = rijen.map(r => ({ id: r.id, naam: r.naam, aantal: r.aantal, was: r.aantal }));
    if (!werk.length) werk.push({ naam: "", aantal: 1 });
    const weg = [];
    const teken = () => {
      box.innerHTML = `<h2>Wie zitten er in je aquarium?</h2>
        <p class="hint" style="font-size:15px;margin:0 0 12px">Schrijf op welke dieren erin zitten en hoeveel. Dan kun je straks bij het tellen zien of ze er nog allemaal zijn.</p>
        <div class="aqb-edit hint" style="margin-bottom:2px"><span>Soort</span><span>Aantal</span><span></span></div>
        ${werk.map((r, i) => `<div class="aqb-edit"><input data-n="${i}" value="${esc(r.naam)}" placeholder="bijv. Neontetra" maxlength="40" autocomplete="off">
          <input data-a="${i}" type="number" inputmode="numeric" min="0" max="999" value="${r.aantal}"><button type="button" data-weg="${i}" aria-label="Weghalen">×</button><div class="aqb-waarom" data-w="${i}" hidden></div></div>`).join("")}
        <p class="hint" style="margin:0 0 10px">Zijn ze allemaal dood? Zet het aantal dan op 0. Met × haal je een soort weg die op 0 staat.</p>
        <button class="btn ghost" type="button" data-plus>+ Soort toevoegen</button>
        <p class="late" data-fout style="font-weight:700;min-height:1em;margin:8px 0 0"></p>
        <div class="aqb-knoppen"><button class="btn ghost" type="button" data-terug>Annuleren</button><button class="btn" type="button" data-opslaan>Opslaan</button></div>`;
      werk.forEach((_, i) => waarom(i));
    };
    // Aantal veranderd bij een bestaande soort? Dan vragen waarom, voor het logboek
    const waarom = i => {
      const r = werk[i], el = box.querySelector(`[data-w="${i}"]`), nu = parseInt(box.querySelector(`[data-a="${i}"]`).value, 10);
      const v = r.id && !isNaN(nu) ? nu - r.was : 0, kant = Math.sign(v);
      if (kant === (+el.dataset.kant || 0)) return;
      el.dataset.kant = kant; el.hidden = !kant;
      el.innerHTML = kant ? `<select data-r="${i}" aria-label="Waarom is het aantal anders?"><option value="">Kies wat er gebeurd is…</option>${opties(v, r.reden)}</select>` : "";
    };
    box.oninput = e => { if (e.target.dataset.a !== undefined) waarom(+e.target.dataset.a); };
    const lees = () => werk.forEach((r, i) => {
      r.reden = box.querySelector(`[data-r="${i}"]`)?.value;
      r.naam = box.querySelector(`[data-n="${i}"]`).value.trim();
      r.aantal = Math.max(0, Math.min(999, parseInt(box.querySelector(`[data-a="${i}"]`).value, 10) || 0));
    });
    teken();
    box.onclick = async e => {
      const t = e.target;
      if (t.dataset.plus !== undefined) { lees(); werk.push({ naam: "", aantal: 1 }); teken(); box.querySelector(`[data-n="${werk.length - 1}"]`).focus(); }
      else if (t.dataset.weg !== undefined) {
        lees(); const i = +t.dataset.weg, r = werk[i];
        // Zitten er nog dieren in? Dan eerst op 0 en een reden kiezen, anders verdwijnen ze zonder uitleg
        if (r.id && r.was > 0) { r.aantal = 0; teken(); box.querySelector("[data-fout]").textContent = `Kies eerst wat er met ${r.naam || "deze soort"} gebeurd is.`; box.querySelector(`[data-r="${i}"]`).focus(); return; }
        werk.splice(i, 1); if (r.id) weg.push(r.id); teken();
      }
      else if (t.dataset.terug !== undefined) klaar(false);
      else if (t.dataset.opslaan !== undefined) {
        lees();
        const fout = box.querySelector("[data-fout]");
        if (werk.some(r => !r.naam && r.id && r.was > 0)) { fout.textContent = "Er staat een soort zonder naam. Vul de naam in."; return; }
        const zonder = werk.findIndex(r => r.id && r.aantal !== r.was && !r.reden);
        if (zonder >= 0) { fout.textContent = `Het aantal van ${werk[zonder].naam} is anders. Kies wat er gebeurd is.`; box.querySelector(`[data-r="${zonder}"]`).focus(); return; }
        const goed = werk.filter(r => r.naam);
        if (!goed.length) { fout.textContent = "Vul minstens één soort in."; return; }
        const dubbel = goed.map(r => r.naam.toLowerCase()).find((n, i, a) => a.indexOf(n) !== i);
        if (dubbel) { fout.textContent = "Deze soort staat er twee keer in: " + dubbel; return; }
        t.disabled = true; t.textContent = "Bezig…";
        try {
          // Lege regels met een id tellen als weghalen
          for (const r of werk) if (!r.naam && r.id) weg.push(r.id);
          if (weg.length) { const { error } = await sb.from("aq_bewoners").delete().in("id", weg); if (error) throw error; }
          for (const [i, r] of goed.entries()) {
            const rij = { naam: r.naam, aantal: r.aantal, sort: i };
            if (r.id && r.aantal !== r.was && r.reden) {              // met reden, zodat het goed in het logboek komt
              const { error } = await wijzigRpc(sb, r.id, null, r.reden, r.aantal - r.was);
              if (error && !bestaatNiet(error)) throw error;
              if (!error) { delete rij.aantal; r.was = r.aantal; }
            }
            const { data, error } = r.id ? await sb.from("aq_bewoners").update(rij).eq("id", r.id) : await sb.from("aq_bewoners").insert(rij).select("id").single();
            if (error) throw error;
            if (!r.id && data) { r.id = data.id; r.was = r.aantal; }   // bij opnieuw proberen niet dubbel toevoegen
          }
          klaar(true);
        } catch (err) {
          fout.textContent = "Opslaan lukte niet. Heb je internet?" + (err && err.message ? " (" + err.message + ")" : "");
          t.disabled = false; t.textContent = "Opslaan";
        }
      }
    };
  }

  // ---------- Tellen ----------
  function telScherm(sb, box, rijen, klaar, naarLijst) {
    const geteld = rijen.map(() => 0), verwerkt = new Set(), redenVan = {};
    let gewaarschuwd = false;
    const teken = () => {
      box.innerHTML = `<h2>Even kijken en tellen</h2>
        <p class="hint" style="font-size:15px;margin:0 0 6px">Tel de dieren en tik op <b>+</b> voor elke die je ziet. Kijk ook achter de planten en stenen!</p>
        ${rijen.map((r, i) => `<div class="aqb-rij" data-rij="${i}"><div class="aqb-naam"><b>${esc(r.naam)}</b><span class="hint">er horen er ${r.aantal} te zijn</span></div>
          <div class="aqb-tel"><button type="button" data-min="${i}" aria-label="Eén minder">−</button><output data-o="${i}">0</output><button type="button" data-plus="${i}" aria-label="Eén meer">+</button></div></div>`).join("")}
        <div data-let></div>
        <div class="aqb-knoppen"><button class="btn ghost" type="button" data-sluit>Sluiten</button><button class="btn" type="button" data-klaar>Klaar met tellen</button></div>
        <button class="aqb-link" type="button" data-lijst>Klopt de lijst niet meer? Pas hem aan</button>`;
      rijen.forEach((_, i) => zet(i));
    };
    const zet = i => {
      box.querySelector(`[data-o="${i}"]`).textContent = geteld[i];
      const rij = box.querySelector(`[data-rij="${i}"]`);
      rij.classList.toggle("goed", geteld[i] === rijen[i].aantal);
      rij.classList.toggle("meer", geteld[i] > rijen[i].aantal);
    };
    teken();
    box.onclick = async e => {
      const t = e.target;
      if (t.dataset.plus !== undefined) { const i = +t.dataset.plus; geteld[i] = Math.min(999, geteld[i] + 1); zet(i); gewaarschuwd = false; box.querySelector("[data-let]").innerHTML = ""; }
      else if (t.dataset.min !== undefined) { const i = +t.dataset.min; geteld[i] = Math.max(0, geteld[i] - 1); zet(i); gewaarschuwd = false; box.querySelector("[data-let]").innerHTML = ""; }
      else if (t.dataset.sluit !== undefined) klaar(null);
      else if (t.dataset.lijst !== undefined) naarLijst();
      else if (t.dataset.klaar !== undefined) {
        const resultaat = rijen.map((r, i) => ({ naam: r.naam, verwacht: r.aantal, geteld: geteld[i] }));
        const minder = resultaat.filter(r => r.geteld < r.verwacht), anders = resultaat.map((r, i) => ({ ...r, i, v: r.geteld - r.verwacht })).filter(r => r.v && !verwerkt.has(r.i));
        if (anders.length && !gewaarschuwd) {
          gewaarschuwd = true;
          box.querySelector("[data-let]").innerHTML = `<div class="aqb-let">${minder.length ? `<div style="margin-bottom:8px">Kijk nog even goed, ze kunnen zich goed verstoppen.</div>` : ""}${
            anders.map(r => { const n = Math.abs(r.v); return `<label for="aqb-w${r.i}" style="font-size:16px;margin-top:8px">${esc(r.naam)}: ${n} ${r.v < 0 ? "minder" : "meer"}. Wat is er gebeurd?</label>
              <select id="aqb-w${r.i}" data-waarom="${r.i}"><option value="">Kies…</option>${(r.v < 0
                ? [["sterfte", `${n} gestorven`], ["weggegeven", `${n} weggegeven`], ["gemist", "Niet gezien, misschien verstopt"]]
                : [["geboren", `${n} geboren`], ["aankoop", `${n} gekocht`], ["gemist", "Weet ik niet, misschien verkeerd geteld"]]).map(([k, x]) => `<option value="${k}">${x}</option>`).join("")}</select>`; }).join("")}
            <p class="late" data-telfout role="alert" style="margin:8px 0 0"></p>
            <div class="hint" style="font-weight:400;font-size:14px">Tik daarna nog een keer op <b>Klaar met tellen</b>.</div></div>`;
          box.querySelector("[data-let]").scrollIntoView({ behavior: "smooth", block: "nearest" });
          return;
        }
        for (const r of anders) {
          const sel = box.querySelector(`[data-waarom="${r.i}"]`);
          if (!sel.value) { box.querySelector("[data-telfout]").textContent = `Kies eerst wat er met ${r.naam} gebeurd is.`; sel.focus(); return; }
          resultaat[r.i].reden = redenVan[r.i] = r.reden = sel.value;
        }
        for (const i of verwerkt) resultaat[i].reden = redenVan[i];
        const telfout = m => { t.disabled = false; t.textContent = "Klaar met tellen"; box.querySelector("[data-let]").insertAdjacentHTML("beforeend", `<div class="aqb-let">${esc(m)}</div>`); };
        t.disabled = true; t.textContent = "Bezig…";
        // Gestorven, gekocht enz.: meteen de lijst bijwerken. "Niet gezien" verandert de lijst niet.
        for (const r of anders) {
          if (r.reden === "gemist" || verwerkt.has(r.i)) continue;
          const { error } = await wijzigRpc(sb, rijen[r.i].id, null, r.reden, r.v, null, "Bij het tellen");
          if (error && !bestaatNiet(error)) return telfout("Opslaan lukte niet: " + error.message);
          verwerkt.add(r.i);                                  // bij opnieuw proberen niet dubbel
          box.querySelectorAll(`[data-waarom="${r.i}"],[data-plus="${r.i}"],[data-min="${r.i}"]`).forEach(x => { x.disabled = true; });
        }
        const alles_er = !minder.length;
        const { error } = await sb.from("aq_tellingen").insert({ resultaat, alles_er });
        if (error) return telfout("Opslaan lukte niet. Heb je internet? Tik nog een keer op Klaar met tellen.");
        klaar({ alles_er, resultaat });
      }
    };
  }

  async function tellen(sb) {
    const o = overlay();
    o.box.innerHTML = '<p class="empty">Laden…</p>';
    return new Promise(async klaar => {
      const stop = v => { o.close(); klaar(v); };
      let rijen;
      try { rijen = await laad(sb); } catch (e) { o.box.innerHTML = '<p class="late" style="font-weight:700">Laden lukte niet. Heb je internet?</p><div class="aqb-knoppen"><button class="btn" type="button">Sluiten</button></div>'; o.box.onclick = e => { if (e.target.closest("button")) stop(null); }; return; }
      const naarTellen = () => telScherm(sb, o.box, rijen.filter(r => r.aantal > 0), stop, naarLijst);
      const naarLijst = () => lijstScherm(sb, o.box, rijen, async opgeslagen => {
        if (opgeslagen) rijen = await laad(sb);
        if (!rijen.some(r => r.aantal > 0)) return stop(null);
        naarTellen();
      });
      if (!rijen.some(r => r.aantal > 0)) naarLijst(); else naarTellen();
    });
  }

  async function lijst(sb) {
    const o = overlay();
    o.box.innerHTML = '<p class="empty">Laden…</p>';
    let rijen = [];
    try { rijen = await laad(sb); } catch (e) {}
    return new Promise(klaar => lijstScherm(sb, o.box, rijen, v => { o.close(); klaar(v); }));
  }

  window.AQB = { tellen, lijst, laad, wijzig, signaal, redenen, REDEN };
})();
