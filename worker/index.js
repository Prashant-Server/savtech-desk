/* Savtech Desk backend: logins, roles and shared data on Cloudflare Workers + D1.
   Speaks the same small REST dialect the app was written for, so the pages need no rewrite. */

const enc = new TextEncoder();
const ROLES = ["owner", "site_incharge", "finance", "engineer"];
const ACCESS_TTL = 3600, REFRESH_TTL = 90 * 86400;
let ready = null, secretKey = null;

const json = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...h } });
const none = (s = 204) => new Response(null, { status: s, headers: { "Cache-Control": "no-store" } });
const err = (s, msg, code) => json({ message: msg, msg, code: code || s }, s);

/* ---------- small helpers ---------- */
const b64 = (buf) => { let s = ""; new Uint8Array(buf).forEach((c) => (s += String.fromCharCode(c))); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64u = (buf) => b64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => unb64(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
async function sha256(s) { return b64u(await crypto.subtle.digest("SHA-256", enc.encode(s))); }

async function hashPw(pw, saltB64) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  return "pbkdf2$" + b64(salt) + "$" + b64(bits);
}
async function checkPw(pw, stored) {
  const p = String(stored || "").split("$"); if (p[0] !== "pbkdf2") return false;
  const h = await hashPw(pw, p[1]); return h.length === stored.length && h === stored;
}

/* ---------- database ---------- */
async function init(db) {
  if (!ready) ready = db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'engineer', active INTEGER NOT NULL DEFAULT 1, pw TEXT NOT NULL, created_at INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS attempts (email TEXT PRIMARY KEY, n INTEGER NOT NULL, first_ms INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', updated INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, owner_id TEXT, updated_by TEXT, rev INTEGER NOT NULL DEFAULT 0, server_ms INTEGER NOT NULL DEFAULT 0)"),
    db.prepare("CREATE INDEX IF NOT EXISTS docs_coll_updated ON docs (coll, updated)"),
    db.prepare("CREATE INDEX IF NOT EXISTS docs_server ON docs (server_ms)"),
    db.prepare("CREATE INDEX IF NOT EXISTS docs_rev ON docs (rev)"),
  ]).catch((e) => { ready = null; throw e; });
  return ready;
}

async function getSecret(db) {
  if (secretKey) return secretKey;
  let row = await db.prepare("SELECT v FROM meta WHERE k='jwt_secret'").first();
  if (!row) {
    await db.prepare("INSERT OR IGNORE INTO meta (k,v) VALUES ('jwt_secret', ?)").bind(b64(crypto.getRandomValues(new Uint8Array(32)))).run();
    row = await db.prepare("SELECT v FROM meta WHERE k='jwt_secret'").first();
  }
  secretKey = await crypto.subtle.importKey("raw", unb64(row.v), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return secretKey;
}
async function signJwt(db, payload) {
  const h = b64u(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" }))), p = b64u(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await getSecret(db), enc.encode(h + "." + p));
  return h + "." + p + "." + b64u(sig);
}
async function verifyJwt(db, tok) {
  const p = String(tok || "").split("."); if (p.length !== 3) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await getSecret(db), unb64u(p[2]), enc.encode(p[0] + "." + p[1]));
    if (!ok) return null;
    const pl = JSON.parse(new TextDecoder().decode(unb64u(p[1])));
    return pl.exp > Date.now() / 1000 ? pl : null;
  } catch (e) { return null; }
}

/* ---------- who is calling ---------- */
async function caller(db, req) {
  const m = /^Bearer (.+)$/.exec(req.headers.get("Authorization") || ""); if (!m) return null;
  const pl = await verifyJwt(db, m[1]); if (!pl || !pl.sub) return null;
  const u = await db.prepare("SELECT id,email,name,role,active FROM users WHERE id=?").bind(pl.sub).first();
  return u ? { id: u.id, email: u.email, name: u.name, role: u.role, active: !!u.active } : null;
}

/* ---------- who may read / write which kind of record (same rules as before) ---------- */
async function isOffice(db, me) {
  if (!me.active) return false;
  if (["owner", "site_incharge", "finance"].includes(me.role)) return true;
  const r = await db.prepare("SELECT data FROM docs WHERE path=? AND deleted=0").bind("roles/" + me.id).first();
  try { return !!r && JSON.parse(r.data).role === "Office"; } catch (e) { return false; }
}
async function collOk(db, me, c, w) {
  if (!me || !me.active) return false;
  if (me.role === "owner") return true;
  if (c === "billing" || c === "quotes" || c === "deposits") return isOffice(db, me);
  if (c === "settings" || c === "roles") return !w || isOffice(db, me);
  if (c.startsWith("fo_")) {
    if (me.role === "site_incharge" || me.role === "finance") return true;
    if (me.role === "engineer") return c === "fo_visits" || c === "fo_reports" || (!w && (c === "fo_contracts" || c === "fo_settings"));
    return false;
  }
  if (c.startsWith("pd_")) return me.role === "site_incharge" || me.role === "finance";
  return true;
}

/* ---------- logins ---------- */
async function issue(db, u) {
  const now = Math.floor(Date.now() / 1000);
  const access = await signJwt(db, { sub: u.id, email: u.email, iat: now, exp: now + ACCESS_TTL });
  const refresh = b64u(crypto.getRandomValues(new Uint8Array(32)));
  await db.prepare("INSERT INTO sessions (token_hash,user_id,expires) VALUES (?,?,?)").bind(await sha256(refresh), u.id, now + REFRESH_TTL).run();
  await db.prepare("DELETE FROM sessions WHERE expires < ?").bind(now).run();
  return { access_token: access, token_type: "bearer", expires_in: ACCESS_TTL, expires_at: now + ACCESS_TTL, refresh_token: refresh, user: { id: u.id, email: u.email } };
}
const cleanEmail = (e) => String(e || "").trim().toLowerCase();
const goodEmail = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length < 200;

async function auth(db, req, url, path) {
  const body = req.method === "GET" ? {} : await req.json().catch(() => ({}));

  if (path === "/auth/v1/settings") {
    const n = await db.prepare("SELECT COUNT(*) AS n FROM users").first();
    return json({ setup: n.n === 0 });
  }
  if (path === "/auth/v1/signup" && req.method === "POST") {   // only ever works for the very first login, which becomes the Owner
    const email = cleanEmail(body.email), pw = String(body.password || "");
    if (!goodEmail(email)) return err(400, "Enter a valid email.");
    if (pw.length < 8) return err(400, "Password must be at least 8 characters.");
    const id = crypto.randomUUID(), name = String(body.name || "").trim().slice(0, 80) || email.split("@")[0];
    const r = await db.prepare("INSERT INTO users (id,email,name,role,active,pw,created_at) SELECT ?,?,?,'owner',1,?,? WHERE NOT EXISTS (SELECT 1 FROM users)")
      .bind(id, email, name, await hashPw(pw), Date.now()).run();
    if (!r.meta.changes) return err(403, "Setup is already done. Ask the owner for a login.");
    return json(await issue(db, { id, email }));
  }
  if (path === "/auth/v1/token" && req.method === "POST") {
    const gt = url.searchParams.get("grant_type");
    if (gt === "refresh_token") {
      const row = await db.prepare("SELECT user_id,expires FROM sessions WHERE token_hash=?").bind(await sha256(String(body.refresh_token || ""))).first();
      if (!row || row.expires < Date.now() / 1000) return err(400, "Session expired. Sign in again.");
      const u = await db.prepare("SELECT id,email,active FROM users WHERE id=?").bind(row.user_id).first();
      if (!u || !u.active) return err(400, "This login is not active.");
      const now = Math.floor(Date.now() / 1000);
      return json({ access_token: await signJwt(db, { sub: u.id, email: u.email, iat: now, exp: now + ACCESS_TTL }), token_type: "bearer", expires_in: ACCESS_TTL, expires_at: now + ACCESS_TTL, refresh_token: body.refresh_token, user: { id: u.id, email: u.email } });
    }
    if (gt === "password") {
      const email = cleanEmail(body.email), now = Date.now();
      const a = await db.prepare("SELECT n,first_ms FROM attempts WHERE email=?").bind(email).first();
      if (a && now - a.first_ms < 900000 && a.n >= 8) return err(429, "Too many tries. Wait 15 minutes, or ask the owner to reset your password.");
      const u = await db.prepare("SELECT id,email,pw,active FROM users WHERE email=?").bind(email).first();
      const ok = u ? await checkPw(String(body.password || ""), u.pw) : (await hashPw("x"), false);
      if (!ok || !u.active) {
        await db.prepare("INSERT INTO attempts (email,n,first_ms) VALUES (?,1,?) ON CONFLICT(email) DO UPDATE SET n = CASE WHEN ?-first_ms > 900000 THEN 1 ELSE n+1 END, first_ms = CASE WHEN ?-first_ms > 900000 THEN ? ELSE first_ms END").bind(email, now, now, now, now).run();
        return err(400, "Invalid login credentials", "invalid_credentials");
      }
      await db.prepare("DELETE FROM attempts WHERE email=?").bind(email).run();
      return json(await issue(db, u));
    }
    return err(400, "Unsupported grant");
  }
  if (path === "/auth/v1/recover") return json({});          // no email is sent: the owner resets passwords
  const me = await caller(db, req);
  if (path === "/auth/v1/logout") {
    if (me) { const rt = body.refresh_token; if (rt) await db.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(rt)).run(); }
    return none();
  }
  if (!me) return err(401, "Not signed in");
  if (path === "/auth/v1/user" && req.method === "PUT") {        // change own password
    const pw = String(body.password || ""); if (pw.length < 8) return err(400, "Password must be at least 8 characters.");
    await db.batch([db.prepare("UPDATE users SET pw=? WHERE id=?").bind(await hashPw(pw), me.id), db.prepare("DELETE FROM sessions WHERE user_id=?").bind(me.id)]);
    return json({ id: me.id, email: me.email });
  }
  /* owner only: manage logins */
  if (path.startsWith("/auth/v1/admin/users")) {
    if (!me.active || me.role !== "owner") return err(403, "Only the owner can do this.");
    if (path === "/auth/v1/admin/users" && req.method === "GET") {
      const r = await db.prepare("SELECT id,email,name,role,active,created_at FROM users ORDER BY created_at").all();
      return json(r.results.map((u) => ({ ...u, active: !!u.active })));
    }
    if (path === "/auth/v1/admin/users" && req.method === "POST") {
      const email = cleanEmail(body.email), pw = String(body.password || ""), role = ROLES.includes(body.role) ? body.role : "engineer";
      if (!goodEmail(email)) return err(400, "Enter a valid email.");
      if (pw.length < 8) return err(400, "Password must be at least 8 characters.");
      const name = String(body.name || "").trim().slice(0, 80) || email.split("@")[0];
      try { await db.prepare("INSERT INTO users (id,email,name,role,active,pw,created_at) VALUES (?,?,?,?,1,?,?)").bind(crypto.randomUUID(), email, name, role, await hashPw(pw), Date.now()).run(); }
      catch (e) { return err(409, "That email already has a login."); }
      return json({ ok: true }, 201);
    }
    const id = decodeURIComponent(path.slice("/auth/v1/admin/users/".length));
    if (req.method === "PATCH") {
      const sets = [], vals = [];
      if (typeof body.name === "string") { sets.push("name=?"); vals.push(body.name.trim().slice(0, 80)); }
      if (body.role !== undefined) { if (!ROLES.includes(body.role)) return err(400, "Bad role"); if (id === me.id && body.role !== "owner") return err(400, "You cannot remove your own Owner role."); sets.push("role=?"); vals.push(body.role); }
      if (body.active !== undefined) { if (id === me.id && !body.active) return err(400, "You cannot switch yourself off."); sets.push("active=?"); vals.push(body.active ? 1 : 0); }
      if (body.password !== undefined) { if (String(body.password).length < 8) return err(400, "Password must be at least 8 characters."); sets.push("pw=?"); vals.push(await hashPw(String(body.password))); }
      if (!sets.length) return err(400, "Nothing to change");
      const st = [db.prepare("UPDATE users SET " + sets.join(",") + " WHERE id=?").bind(...vals, id)];
      if (body.password !== undefined || body.active === false) st.push(db.prepare("DELETE FROM sessions WHERE user_id=?").bind(id));
      await db.batch(st); return none();
    }
    return err(404, "Not found");
  }
  return err(404, "Not found");
}

/* ---------- shared data, in the dialect core.js uses ---------- */
const filt = (url, k) => { const v = url.searchParams.get(k); const i = v ? v.indexOf(".") : -1; return i < 0 ? null : { op: v.slice(0, i), val: v.slice(i + 1) }; };
const ORDER = { path: "path", id: "id", updated: "updated", rev: "rev", server_at: "server_ms", coll: "coll" };
const outDoc = (r) => ({ path: r.path, id: r.id, data: r.data, updated: r.updated, rev: r.rev, server_at: new Date(r.server_ms).toISOString(), deleted: !!r.deleted });


/* Field Ops visits are mirrored into the Service Reports "Visits & tasks" list, so each engineer sees all their visits in one place. */
const VSTATUS = { Completed: "Done", Cancelled: "Cancelled" };
async function mirrorVisit(db, id, data, deleted, now, uid) {
  let v = {}; try { v = JSON.parse(data); } catch (e) {}
  let who = ""; if (v.engineerId) { const u = await db.prepare("SELECT name FROM users WHERE id=?").bind(v.engineerId).first(); who = u ? u.name : ""; }
  const m = { id: "fo_" + id, site: v.location || v.customer || "", date: v.visitDate || "", purpose: v.contractType || "Field Ops visit", who,
    note: ["Field Ops " + (v.visitNo || ""), v.customer, v.notes].filter((x) => x && String(x).trim()).join(" · "), status: VSTATUS[v.status] || "Planned", added: new Date(now).toISOString().slice(0, 10), fo: true, updated: now };
  return db.prepare("INSERT INTO docs (path,coll,id,data,updated,deleted,owner_id,updated_by,rev,server_ms) VALUES (?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(rev),0)+1 FROM docs),?) ON CONFLICT(path) DO UPDATE SET data=excluded.data, updated=excluded.updated, deleted=excluded.deleted, updated_by=excluded.updated_by, rev=excluded.rev, server_ms=excluded.server_ms")
    .bind("visits/fo_" + id, "visits", "fo_" + id, JSON.stringify(m), now, deleted ? 1 : 0, uid, uid, now);
}

async function rest(db, req, url, path) {
  const me = await caller(db, req); if (!me) return err(401, "Not signed in");
  const t = path.slice("/rest/v1/".length);

  if (t === "docs") {
    if (req.method === "GET") {
      const where = [], vals = [], c = filt(url, "coll"), d = filt(url, "deleted"), s = filt(url, "server_at");
      const colls = (await db.prepare("SELECT DISTINCT coll FROM docs").all()).results.map((r) => r.coll);
      let allowed = []; for (const x of colls) if (await collOk(db, me, x, false)) allowed.push(x);
      if (c && c.op === "eq") allowed = allowed.filter((x) => x === c.val);
      if (!allowed.length) return json([]);
      where.push("coll IN (" + allowed.map(() => "?").join(",") + ")"); vals.push(...allowed);
      if (d && d.op === "eq") { where.push("deleted=?"); vals.push(d.val === "true" ? 1 : 0); }
      if (s && s.op === "gte") { const ms = Date.parse(s.val); if (!isNaN(ms)) { where.push("server_ms>=?"); vals.push(ms); } }
      const o = (url.searchParams.get("order") || "path.asc").split("."), col = ORDER[o[0]] || "path", dir = o[1] === "desc" ? "DESC" : "ASC";
      const lim = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "1000", 10) || 1000, 1), 1000), off = Math.max(parseInt(url.searchParams.get("offset") || "0", 10) || 0, 0);
      const r = await db.prepare("SELECT path,id,data,updated,rev,server_ms,deleted FROM docs WHERE " + where.join(" AND ") + " ORDER BY " + col + " " + dir + ", path ASC LIMIT ? OFFSET ?").bind(...vals, lim, off).all();
      return json(r.results.map(outDoc));
    }
    if (req.method === "POST") {                       // upsert
      const body = await req.json().catch(() => null), rows = Array.isArray(body) ? body : body ? [body] : [];
      const st = [];
      for (const r of rows) {
        const path = String(r.path || ""), i = path.indexOf("/"); if (i < 1) return err(400, "bad path");
        const coll = path.slice(0, i), id = path.slice(i + 1), data = typeof r.data === "string" ? r.data : JSON.stringify(r.data || {});
        if (data.length > 1500000) return err(413, "Record too large");
        if (!(await collOk(db, me, coll, true))) return err(403, "Not allowed");
        const now = Date.now();
        st.push(db.prepare("INSERT INTO docs (path,coll,id,data,updated,deleted,owner_id,updated_by,rev,server_ms) VALUES (?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(rev),0)+1 FROM docs),?) ON CONFLICT(path) DO UPDATE SET data=excluded.data, updated=excluded.updated, deleted=excluded.deleted, updated_by=excluded.updated_by, rev=excluded.rev, server_ms=excluded.server_ms")
          .bind(path, coll, id, data, Math.round(Number(r.updated)) || now, r.deleted ? 1 : 0, me.id, me.id, now));
        if (coll === "fo_visits") st.push(await mirrorVisit(db, id, data, !!r.deleted, now + 1, me.id));
      }
      if (st.length) await db.batch(st);
      return none(201);
    }
    if (req.method === "PATCH") {                      // the app only ever marks a record deleted
      const p = filt(url, "path"), body = await req.json().catch(() => ({}));
      if (!p || p.op !== "eq") return err(400, "path required");
      const row = await db.prepare("SELECT coll FROM docs WHERE path=?").bind(p.val).first(); if (!row) return none();
      if (!(await collOk(db, me, row.coll, true))) return err(403, "Not allowed");
      const now = Date.now();
      await db.prepare("UPDATE docs SET deleted=?, updated=?, updated_by=?, rev=(SELECT COALESCE(MAX(rev),0)+1 FROM docs), server_ms=? WHERE path=?").bind(body.deleted ? 1 : 0, Math.round(Number(body.updated)) || now, me.id, now, p.val).run();
      if (row.coll === "fo_visits") { const cur = await db.prepare("SELECT id,data,deleted FROM docs WHERE path=?").bind(p.val).first(); if (cur) await (await mirrorVisit(db, cur.id, cur.data, !!cur.deleted, now + 1, me.id)).run(); }
      return none();
    }
    return err(405, "Method not allowed");
  }

  if (t === "profiles") {
    if (!me.active) return json([]);
    if (req.method === "GET") {
      const where = [], vals = [], id = filt(url, "id"), act = filt(url, "active");
      if (id && id.op === "eq") { where.push("id=?"); vals.push(id.val); }
      if (act && act.op === "eq") { where.push("active=?"); vals.push(act.val === "true" ? 1 : 0); }
      const r = await db.prepare("SELECT id,name,role,active FROM users" + (where.length ? " WHERE " + where.join(" AND ") : "") + " ORDER BY name").bind(...vals).all();
      return json(r.results.map((u) => ({ ...u, active: !!u.active })));
    }
    if (req.method === "PATCH") {                      // only the owner changes roles
      if (me.role !== "owner") return err(403, "Only the owner can do this.");
      const id = filt(url, "id"), body = await req.json().catch(() => ({})); if (!id || id.op !== "eq") return err(400, "id required");
      const sets = [], vals = [];
      if (body.role !== undefined) { if (!ROLES.includes(body.role)) return err(400, "Bad role"); if (id.val === me.id && body.role !== "owner") return err(400, "You cannot remove your own Owner role."); sets.push("role=?"); vals.push(body.role); }
      if (typeof body.name === "string") { sets.push("name=?"); vals.push(body.name.slice(0, 80)); }
      if (body.active !== undefined) { if (id.val === me.id && !body.active) return err(400, "You cannot switch yourself off."); sets.push("active=?"); vals.push(body.active ? 1 : 0); }
      if (sets.length) await db.prepare("UPDATE users SET " + sets.join(",") + " WHERE id=?").bind(...vals, id.val).run();
      return none();
    }
    return err(405, "Method not allowed");
  }
  if (t === "spares") {                                // spare names from the Price Desk. Prices are sent to owner / site in-charge / finance only.
    if (req.method !== "GET" || !me.active) return json([]);
    const showPrice = ["owner", "site_incharge", "finance"].includes(me.role);
    const r = await db.prepare("SELECT data,updated FROM docs WHERE coll='pd_prices' AND deleted=0").all();
    const g = new Map();
    for (const row of r.results) {
      let d; try { d = JSON.parse(row.data); } catch (e) { continue; }
      const name = String(d.spare || "").trim(); if (!name) continue;
      const k = name.toLowerCase(), price = Number(d.price), date = String(d.docDate || ""), rank = date + "|" + String(row.updated).padStart(15, "0");
      let x = g.get(k); if (!x) { x = { name, category: d.category || "", make: d.make || "", fits: d.fits || "", n: 0, lo: Infinity, hi: 0, best: "" }; g.set(k, x); }
      x.n++; if (d.category && !x.category) x.category = d.category; if (d.make && !x.make) x.make = d.make;
      if (isFinite(price) && price > 0) {
        x.lo = Math.min(x.lo, price); x.hi = Math.max(x.hi, price);
        if (rank > x.best) { x.best = rank; x.price = price; x.gst = Number(d.gst) || 0; x.location = d.location || ""; x.date = date; }
      }
    }
    const out = [...g.values()].sort((a, b) => a.name.localeCompare(b.name)).map((x) => {
      const o = { name: x.name, category: x.category, make: x.make, fits: x.fits };
      if (showPrice && x.price != null) Object.assign(o, { price: x.price, gst: x.gst, location: x.location, date: x.date, lowest: x.lo, highest: x.hi, records: x.n });
      return o;
    });
    return json(out);
  }
  if (t.startsWith("rpc/")) return none();             // phone-notification registration: not used in this edition
  return err(404, "Not found");
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname;
    if (!env.DB) return err(500, "Database is not connected to this Worker. See README.");
    try {
      await init(env.DB);
      if (path.startsWith("/auth/v1/")) return await auth(env.DB, req, url, path);
      if (path.startsWith("/rest/v1/")) return await rest(env.DB, req, url, path);
      if (path.startsWith("/functions/v1/")) return json({ error: { code: "no_key", message: "AI reading is not switched on." } }, 404);
    } catch (e) { return err(500, "Server error: " + (e && e.message ? e.message : e)); }
    return env.ASSETS.fetch(req);
  },
};
