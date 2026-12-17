// Supabase Edge Function: aq-reminders
// Wordt elke minuut aangeroepen door pg_cron (zie cron.sql) en stuurt web push-meldingen.
// Secrets nodig: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, CRON_SECRET, APP_URL
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
// "high" = telefoon direct wakker maken (anders wacht Android soms tot hij uit de slaapstand komt)
const PUSH_OPTS = { urgency: "high" as const, TTL: 4 * 3600 };

const env = (k: string) => Deno.env.get(k) ?? "";
webpush.setVapidDetails(env("VAPID_SUBJECT") || "mailto:beheer@example.com", env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
const APP = (env("APP_URL") || "/").replace(/\/?$/, "/");

// Standaardgrenzen, gelijk aan js/logic.js: g = goed (groen), o = daarbuiten rood. Daartussen is oranje.
type Grens = { n: string; u: string; g: [number, number]; o: [number, number] };
const STD: Record<string, Grens> = {
  temp: { n: "Temperatuur", u: "°C", g: [22, 26], o: [20, 28] }, ph: { n: "pH", u: "", g: [7.2, 7.8], o: [6.5, 8.2] },
  kh: { n: "KH", u: "mg/l", g: [40, 120], o: [20, 180] }, gh: { n: "GH", u: "mg/l", g: [50, 250], o: [25, 500] },
  cl2: { n: "Chloor", u: "mg/l", g: [0, 0], o: [0, 0] }, no3: { n: "Nitraat", u: "mg/l", g: [0, 25], o: [0, 50] },
  no2: { n: "Nitriet", u: "mg/l", g: [0, 0], o: [0, 0] }, nh3: { n: "Ammoniak", u: "mg/l", g: [0, 0], o: [0, 0.25] },
};
const getal = (x: number) => String(Math.round(x * 100) / 100).replace(".", ",");

function amsterdamNow() {
  const now = new Date();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  return { day, hm, dow: new Date(day + "T12:00:00Z").getUTCDay() };
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== env("CRON_SECRET")) return new Response("nee", { status: 401 });
  const { day, hm, dow } = amsterdamNow();

  const [{ data: settings }, { data: tasks }, { data: done }, { data: subs }, { data: meas }, { data: members }, { data: dood }, { data: bewoners }] = await Promise.all([
    db.from("aq_settings").select("*").eq("id", 1).single(),
    db.from("aq_tasks").select("*").eq("active", true).order("sort"),
    db.from("aq_completions").select("task_id").eq("done_on", day),
    db.from("aq_push_subs").select("*"),
    db.from("aq_measurements").select("*").gte("created_at", new Date(Date.now() - 864e5).toISOString()),
    db.from("aq_members").select("email,name"),
    db.from("aq_vislog").select("*").eq("soort", "sterfte").gte("created_at", new Date(Date.now() - 30 * 864e5).toISOString()).order("id"),
    db.from("aq_bewoners").select("id,aantal"),
  ]);
  const nameOf = new Map((members ?? []).map((m) => [m.email, m.name]));
  const doneSet = new Set((done ?? []).map((d) => d.task_id));
  const eff = (t: any) => t.due_override ?? t.due_date;
  const open = (tasks ?? []).filter((t) =>
    !doneSet.has(t.id) && (t.kind === "dagelijks" ? (t.days ?? []).includes(dow) : eff(t) && eff(t) <= day)
  );

  // Volgorde: eigen tijd van de taak voor vandaag > eigen standaardtijd van de taak > standaard uit Instellingen (per dag) > standaardtijd
  const std = String((settings?.remind_days ?? {})[String(dow)] || settings?.remind_default || "17:00");
  const at = (t: any, _def?: string) => String((t.day_times ?? {})[String(dow)] || t.remind_time || std).slice(0, 5);

  // Welke meldingen zijn al eens verstuurd?
  const keys: string[] = [];
  const msgs: { role: string; key: string; title: string; body: string; url: string; niet?: string }[] = [];   // niet = e-mail die deze melding niet hoeft

  // 1. Herinnering op het tijdstip van elke taak
  const nu = open.filter((t) => hm >= at(t, "17:00"));
  if (nu.length) {
    const key = "r:" + nu.map((t) => t.id).join(",") + ":" + day;
    msgs.push({ role: "kind", key, title: "Hoi {naam}, je aquarium roept!", body: nu.map((t) => t.title).join(" · "), url: APP });
  }
  // 2. Tweede herinnering als er 's avonds nog iets openstaat (ook naar beheer)
  const second = settings?.second_remind ? String(settings.second_remind).slice(0, 5) : "";
  if (second && hm >= second && open.length) {
    const body = open.map((t) => t.title).join(" · ");
    msgs.push({ role: "kind", key: "r2:" + day, title: "{naam}, dit staat nog open", body, url: APP });
    msgs.push({ role: "beheer", key: "b2:" + day, title: "Aquarium: nog niet alles gedaan", body, url: APP + "beheer.html" });
  }
  // 3. Onderhoud te laat → beheer
  for (const t of open.filter((t) => t.kind === "interval" && eff(t) < day && hm >= at(t, "10:00"))) {
    const late = daysBetween(eff(t), day);
    msgs.push({ role: "beheer", key: `l:${t.id}:${eff(t)}`, title: "Onderhoud te laat", body: `${t.title} is ${late} dag${late === 1 ? "" : "en"} te laat.`, url: APP + "beheer.html" });
  }
  // 4. Waterwaarde niet goed (oranje of rood) → kinderen én beheer
  // Grenzen uit het beheer (Instellingen > Waterwaardes), anders de standaard hierboven
  const defs = Array.isArray(settings?.param_defs) && settings.param_defs.length ? settings.param_defs : null;
  const grens: Record<string, Grens> = defs
    ? Object.fromEntries(defs.filter((d: any) => d?.k && Array.isArray(d.o) && Array.isArray(d.g))
        .map((d: any) => [d.k, { n: d.l || d.n, u: d.u || "", g: [+d.g[0], +d.g[1]], o: [+d.o[0], +d.o[1]] }]))
    : STD;
  for (const m0 of meas ?? []) {
    const m: any = { ...(m0.extra ?? {}), ...m0 };
    const fout = Object.entries(grens).filter(([k, r]) => m[k] != null && (+m[k] < r.g[0] || +m[k] > r.g[1]))
      .map(([k, r]) => ({ r, v: +m[k], rood: +m[k] < r.o[0] || +m[k] > r.o[1], laag: +m[k] < r.g[0] }));
    if (!fout.length) continue;
    const tekst = fout.map(({ r, v, laag }) => `${r.n} ${getal(v)}${r.u ? " " + r.u : ""} is te ${laag ? "laag" : "hoog"} (goed: ${r.g[1] === 0 ? "0" : getal(r.g[0]) + "–" + getal(r.g[1])})`).join(" · ");
    const rood = fout.some((f) => f.rood);
    msgs.push({ role: "kind", key: "mk:" + m.id, title: rood ? "{naam}, je water is niet goed!" : "{naam}, je water kan beter", body: tekst + ". Tik hier: de app laat zien wat je moet doen.", url: APP + "#water" });
    msgs.push({ role: "beheer", key: "m:" + m.id, title: rood ? "Waterwaarde niet goed" : "Waterwaarde net niet goed", body: tekst + (m.by_name ? ` (gemeten door ${m.by_name})` : ""), url: APP + "beheer.html#water" });
  }
  // 5. Dier dood gemeld → beheer (niet naar degene die het zelf invulde)
  const aantalDood = (dood ?? []).reduce((n: number, l: any) => n - l.verschil, 0);
  for (const l of (dood ?? []).filter((l: any) => Date.parse(l.created_at) > Date.now() - 864e5)) {
    const n = -l.verschil, over = (bewoners ?? []).find((b) => b.id === l.bewoner_id)?.aantal;
    msgs.push({
      role: "beheer", key: "d:" + l.id, niet: l.done_by || undefined, title: `${n} × ${l.naam} dood`,
      body: [l.done_by_name ? `Gemeld door ${l.done_by_name}.` : "", over != null ? `Er ${over === 1 ? "is" : "zijn"} er nog ${over}.` : "", aantalDood > n ? `In 30 dagen zijn er ${aantalDood} dieren dood gemeld.` : ""].filter(Boolean).join(" "),
      url: APP + "beheer.html#vissen",
    });
  }

  if (!msgs.length) return Response.json({ ok: true, sent: 0 });
  const { data: sent } = await db.from("aq_sent").select("key").in("key", msgs.map((m) => m.key));
  const already = new Set((sent ?? []).map((s) => s.key));
  // Herinnering 1: één taak die al gemeld is, niet opnieuw melden als er later een taak bij komt
  const { data: prevR } = await db.from("aq_sent").select("key").like("key", "r:%:" + day);
  const remindedIds = new Set((prevR ?? []).flatMap((s) => s.key.split(":")[1].split(",")));
  let count = 0;
  for (const m of msgs) {
    if (already.has(m.key)) continue;
    if (m.key.startsWith("r:")) {
      const fresh = m.key.split(":")[1].split(",").filter((id) => !remindedIds.has(id));
      if (!fresh.length) continue;
    }
    const targets = (subs ?? []).filter((s) => (s.roles ?? []).some((r: string) => r === m.role || (m.role === "kind" && r === "jayden")) && !(m.niet && s.email === m.niet));
    for (const s of targets) {
      try {
        const naam = nameOf.get(s.email) || "";
        const title = m.title.replace("{naam}", naam).replace(/^, /, "").replace(/^Hoi , /, "Hoi! ").replace(/^\w/, (c) => c.toUpperCase());
        await webpush.sendNotification(s.sub, JSON.stringify({ title, body: m.body, url: m.url, tag: m.key }), PUSH_OPTS);
        count++;
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("aq_push_subs").delete().eq("endpoint", s.endpoint);
      }
    }
    keys.push(m.key);
  }
  if (keys.length) await db.from("aq_sent").upsert(keys.map((key) => ({ key })));
  // Opruimen: oude sleutels weg
  await db.from("aq_sent").delete().lt("sent_at", new Date(Date.now() - 60 * 864e5).toISOString());
  return Response.json({ ok: true, sent: count, keys });
});
