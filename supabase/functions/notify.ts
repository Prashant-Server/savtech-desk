// Sends phone/tablet notifications. Two uses:
//  1) the app calls it when you assign a visit or task:   { who, title, body, url }
//  2) the morning schedule calls it:                        { mode: "due" }  (needs the CRON_SECRET)
// Deploy as an Edge Function named "notify" with "Verify JWT" switched OFF (this function checks the login itself).
import webpush from "npm:web-push@3.6.7";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const norm = (x: unknown) => String(x ?? "").trim().toLowerCase().replace(/\s+/g, " ");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const pub = Deno.env.get("VAPID_PUBLIC"), priv = Deno.env.get("VAPID_PRIVATE");
  if (!pub || !priv) return json({ error: "notifications_not_configured" }, 400);
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com", pub, priv);
  const admin = (path: string, init: RequestInit = {}) => fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: svc, Authorization: `Bearer ${svc}`, "Content-Type": "application/json", ...((init.headers as Record<string, string>) || {}) } });
  const auth = req.headers.get("Authorization") || "";
  let body: Record<string, string>;
  try { body = await req.json(); } catch { return json({ error: "bad_request" }, 400); }

  // name -> login ids, from the app's People links and from login names
  async function nameMap(): Promise<Map<string, Set<string>>> {
    const m = new Map<string, Set<string>>();
    const add = (n: unknown, id: string) => { const k = norm(n); if (!k) return; if (!m.has(k)) m.set(k, new Set()); m.get(k)!.add(id); };
    const pe = await admin("docs?select=id,data&coll=eq.people&deleted=eq.false"); if (pe.ok) for (const r of await pe.json()) add(JSON.parse(r.data || "{}").eng, r.id);
    const pr = await admin("profiles?select=id,name&active=eq.true"); if (pr.ok) for (const r of await pr.json()) add(r.name, r.id);
    return m;
  }
  async function send(ids: string[], payload: { title: string; body: string; url: string; tag?: string }) {
    if (!ids.length) return { sent: 0, devices: 0 };
    const sr = await admin(`push_subs?select=endpoint,p256dh,auth&user_id=in.(${ids.join(",")})`);
    const subs = sr.ok ? await sr.json() : [];
    let sent = 0;
    for (const s of subs) {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 43200 }); sent++; }
      catch (e) { const code = (e as { statusCode?: number }).statusCode; if (code === 404 || code === 410) await admin(`push_subs?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: "DELETE" }); }
    }
    return { sent, devices: subs.length };
  }

  if (body.mode === "due") {
    const secret = Deno.env.get("CRON_SECRET");
    if (!secret || auth !== `Bearer ${secret}`) return json({ error: "forbidden" }, 403);
    const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // India date
    const names = await nameMap();
    const dr = await admin("docs?select=coll,data&coll=in.(visits,tasks,fo_visits)&deleted=eq.false"); const docs = dr.ok ? await dr.json() : [];
    const per = new Map<string, { today: number; over: number }>();
    const bump = (id: string, due: string) => { const c = per.get(id) || { today: 0, over: 0 }; if (due === today) c.today++; else if (due < today) c.over++; per.set(id, c); };
    for (const d of docs) {
      let v: Record<string, string> = {}; try { v = JSON.parse(d.data || "{}"); } catch { continue; }
      if (d.coll === "fo_visits") { // Field Ops visit: assigned by login id
        if (v.status === "Scheduled" && v.engineerId && v.visitDate) bump(v.engineerId, v.visitDate);
        continue;
      }
      const open = d.coll === "visits" ? v.status === "Planned" : v.status === "Open";
      const due = d.coll === "visits" ? v.date : v.due; if (!open || !v.who || !due) continue;
      const ids = names.get(norm(v.who)); if (!ids) continue;
      for (const id of ids) bump(id, due);
    }
    let notified = 0;
    for (const [id, c] of per) {
      if (!c.today && !c.over) continue;
      const parts = []; if (c.today) parts.push(`${c.today} due today`); if (c.over) parts.push(`${c.over} overdue`);
      const r = await send([id], { title: "Your visits and tasks", body: parts.join(", "), url: "app.html#visits", tag: "srd-morning" }); notified += r.sent;
    }
    return json({ ok: true, people: per.size, notified });
  }

  // called from the app by a signed-in person
  const me = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } });
  if (!me.ok) return json({ error: "unauthorized" }, 401);
  const uid = (await me.json()).id;
  const pr = await admin(`profiles?id=eq.${uid}&select=active`); const pa = pr.ok ? await pr.json() : [];
  if (!pa.length || pa[0].active === false) return json({ error: "forbidden" }, 403);
  const who = norm(body.who); const direct = String(body.uid || "");
  if (!who && !direct) return json({ error: "bad_request" }, 400);
  const ids = (direct && /^[0-9a-f-]{36}$/i.test(direct) ? [direct] : [...(await nameMap()).get(who) || []]).filter((i) => i !== uid);
  if (!ids.length) return json({ ok: true, matched: false, sent: 0 });
  const r = await send(ids, { title: String(body.title || "New assignment").slice(0, 120), body: String(body.body || "").slice(0, 300), url: String(body.url || "app.html#visits") });
  return json({ ok: true, matched: true, ...r });
});
