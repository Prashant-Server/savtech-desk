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
    db.prepare("CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, ua TEXT, created_at INTEGER NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS push_user ON push_subs (user_id)"),
    db.prepare("CREATE TABLE IF NOT EXISTS logins (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, at INTEGER NOT NULL, ua TEXT, place TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS attempts (email TEXT PRIMARY KEY, n INTEGER NOT NULL, first_ms INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', updated INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, owner_id TEXT, updated_by TEXT, rev INTEGER NOT NULL DEFAULT 0, server_ms INTEGER NOT NULL DEFAULT 0)"),
    db.prepare("CREATE TABLE IF NOT EXISTS doc_history (hid INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, coll TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER, deleted INTEGER, by_user TEXT, saved_ms INTEGER NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS hist_path ON doc_history (path, hid)"),
    db.prepare("CREATE INDEX IF NOT EXISTS docs_coll_updated ON docs (coll, updated)"),
    db.prepare("CREATE INDEX IF NOT EXISTS docs_server ON docs (server_ms)"),
    db.prepare("CREATE INDEX IF NOT EXISTS docs_rev ON docs (rev)"),
  ]).then(() => db.prepare("ALTER TABLE users ADD COLUMN last_login INTEGER").run().catch(() => {})).then(() => db.prepare("ALTER TABLE users ADD COLUMN pin TEXT").run().catch(() => {})).catch((e) => { ready = null; throw e; });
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
  if (c === "loc") return w || isOffice(db, me);   // everyone can report their own position; only the office reads it
  if (c === "billing" || c === "quotes" || c === "deposits" || c === "fo_quotations" || c === "fo_invoices" || c === "fo_payments" || c === "fo_challans") return me.role === "finance";   // billing: owner and finance only
  if (c === "settings" || c === "roles") return !w || isOffice(db, me);
  if (c.startsWith("fo_")) {
    if (me.role === "site_incharge" || me.role === "finance") return true;
    if (me.role === "engineer") return c === "fo_visits" || c === "fo_reports" || (!w && (c === "fo_contracts" || c === "fo_settings"));
    return false;
  }
  if (c.startsWith("pd_")) return me.role === "finance";   // spare prices: owner and finance only
  return true;
}

/* ---------- logins ---------- */
async function issue(db, u, req) {
  const now = Math.floor(Date.now() / 1000);
  await db.prepare("UPDATE users SET last_login=? WHERE id=?").bind(Date.now(), u.id).run().catch(() => {});
  try {                                                                           // sign-in history: time, phone/browser, rough place. Newest 20 kept per person.
    const cf = (req && req.cf) || {}, place = [cf.city, cf.country].filter(Boolean).join(", ");
    await db.batch([db.prepare("INSERT INTO logins (user_id,at,ua,place) VALUES (?,?,?,?)").bind(u.id, Date.now(), String((req && req.headers.get("user-agent")) || "").slice(0, 200), place),
      db.prepare("DELETE FROM logins WHERE user_id=? AND id NOT IN (SELECT id FROM logins WHERE user_id=? ORDER BY id DESC LIMIT 20)").bind(u.id, u.id)]);
  } catch (e) {}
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
      const email = body.user_id ? "uid:" + String(body.user_id) : cleanEmail(body.email), now = Date.now();
      const a = await db.prepare("SELECT n,first_ms FROM attempts WHERE email=?").bind(email).first();
      if (a && now - a.first_ms < 900000 && a.n >= 8) return err(429, "Too many tries. Wait 15 minutes, or ask the owner to reset your password.");
      const u = body.user_id ? await db.prepare("SELECT id,email,pw,active FROM users WHERE id=?").bind(String(body.user_id)).first() : await db.prepare("SELECT id,email,pw,active FROM users WHERE email=?").bind(email).first();
      const ok = u ? await checkPw(String(body.password || ""), u.pw) : (await hashPw("x"), false);
      if (!ok || !u.active) {
        await db.prepare("INSERT INTO attempts (email,n,first_ms) VALUES (?,1,?) ON CONFLICT(email) DO UPDATE SET n = CASE WHEN ?-first_ms > 900000 THEN 1 ELSE n+1 END, first_ms = CASE WHEN ?-first_ms > 900000 THEN ? ELSE first_ms END").bind(email, now, now, now, now).run();
        const left = Math.max(0, 8 - ((a && now - a.first_ms < 900000 ? a.n : 0) + 1));
        return err(400, body.user_id ? "Password is not correct. " + (left > 0 ? left + " tr" + (left === 1 ? "y" : "ies") + " left before a 15-minute wait." : "Too many tries: wait 15 minutes or use Forgot password.") : "Invalid login credentials", "invalid_credentials");
      }
      await db.prepare("DELETE FROM attempts WHERE email=?").bind(email).run();
      return json(await issue(db, u, req));
    }
    return err(400, "Unsupported grant");
  }
  if (path === "/auth/v1/people" && req.method === "GET") {        // names only, so staff can pick themselves on the login page
    const r = await db.prepare("SELECT id,name,pw FROM users WHERE active=1 AND email NOT LIKE 'owner:%' ORDER BY name COLLATE NOCASE").all();
    return json(r.results.map((u) => ({ id: u.id, name: u.name, pending: !u.pw })));
  }
  if (path === "/auth/v1/claim" && req.method === "POST") {       // an employee added without a password chooses their own
    const pw = String(body.password || ""); if (pw.length < 6) return err(400, "Choose a password of at least 6 characters.");
    const u = await db.prepare("SELECT id,email,pw,active FROM users WHERE id=?").bind(String(body.user_id || "")).first();
    if (!u || !u.active || u.pw) return err(400, "This name is already set up. Sign in with your password, or ask the owner to reset it.");
    await db.prepare("UPDATE users SET pw=? WHERE id=? AND pw=''").bind(await hashPw(pw), u.id).run();
    return json(await issue(db, u, req));
  }
  if (path === "/auth/v1/notice" && req.method === "GET") return json({ text: (await metaGet(db, "notice")) || "" });
  if (path === "/auth/v1/reset" && req.method === "POST") {      // employee uses the code the owner gave: sets a new password
    const id = String(body.user_id || ""), pw = String(body.password || ""), key = "rc:" + id, now = Date.now();
    if (pw.length < 6) return err(400, "Choose a password of at least 6 characters.");
    const a = await db.prepare("SELECT n,first_ms FROM attempts WHERE email=?").bind(key).first();
    if (a && now - a.first_ms < 900000 && a.n >= 5) return err(429, "Too many wrong codes. Ask the owner for a new code.");
    const raw = await metaGet(db, key), [h, exp] = String(raw || "|0").split("|"), u = await db.prepare("SELECT id,email,active FROM users WHERE id=?").bind(id).first();
    if (!u || !u.active || !h || Number(exp) < now || h !== await sha256(String(body.code || "").trim())) {
      await db.prepare("INSERT INTO attempts (email,n,first_ms) VALUES (?,1,?) ON CONFLICT(email) DO UPDATE SET n = CASE WHEN ?-first_ms > 900000 THEN 1 ELSE n+1 END, first_ms = CASE WHEN ?-first_ms > 900000 THEN ? ELSE first_ms END").bind(key, now, now, now, now).run();
      return err(400, "That code is not correct or has expired. Ask the owner for a new one.");
    }
    await db.batch([db.prepare("UPDATE users SET pw=?, pin=NULL WHERE id=?").bind(await hashPw(pw), id), db.prepare("DELETE FROM sessions WHERE user_id=?").bind(id), db.prepare("DELETE FROM meta WHERE k=? OR (k LIKE 'pd:%' AND v=?)").bind(key, id), db.prepare("DELETE FROM attempts WHERE email=?").bind(key)]);
    return json(await issue(db, u, req));
  }
  if (path === "/auth/v1/pin-login" && req.method === "POST") {  // phone PIN (or fingerprint, checked on the phone) with a device key made on that phone
    const id = String(body.user_id || ""), key = "pin:" + id, now = Date.now();
    const a = await db.prepare("SELECT n,first_ms FROM attempts WHERE email=?").bind(key).first();
    if (a && now - a.first_ms < 900000 && a.n >= 5) return err(429, "Too many wrong PINs. Use your password, or wait 15 minutes.");
    const own = await metaGet(db, "pd:" + await sha256(String(body.device || ""))), u = await db.prepare("SELECT id,email,active,pin FROM users WHERE id=?").bind(id).first();
    const okDev = !!u && u.active && own === id && !!u.pin, okPin = okDev && (body.bio ? true : await checkPw(String(body.pin || ""), u.pin));
    if (!okPin) {
      if (okDev && !body.bio) { await db.prepare("INSERT INTO attempts (email,n,first_ms) VALUES (?,1,?) ON CONFLICT(email) DO UPDATE SET n = CASE WHEN ?-first_ms > 900000 THEN 1 ELSE n+1 END, first_ms = CASE WHEN ?-first_ms > 900000 THEN ? ELSE first_ms END").bind(key, now, now, now, now).run(); return err(400, "PIN is not correct."); }
      return err(400, "PIN login is not set up on this phone any more. Use your password.", "no_pin");
    }
    await db.prepare("DELETE FROM attempts WHERE email=?").bind(key).run();
    return json(await issue(db, u, req));
  }
  if (path === "/auth/v1/recover") return json({});          // no email is sent: the owner resets passwords
  const me = await caller(db, req);
  if (path === "/auth/v1/logout") {
    if (me) { const rt = body.refresh_token; if (rt) await db.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(rt)).run(); }
    return none();
  }
  if (!me) return err(401, "Not signed in");
  if (path === "/auth/v1/pin" && (req.method === "POST" || req.method === "DELETE")) {   // set or remove this person's phone PIN
    if (!me.active) return err(403, "Not active.");
    if (req.method === "DELETE") { await db.batch([db.prepare("UPDATE users SET pin=NULL WHERE id=?").bind(me.id), db.prepare("DELETE FROM meta WHERE k LIKE 'pd:%' AND v=?").bind(me.id)]); return none(); }
    const pin = String(body.pin || ""); if (!/^\d{4,6}$/.test(pin)) return err(400, "The PIN must be 4 to 6 digits.");
    const dev = b64u(crypto.getRandomValues(new Uint8Array(24)));
    await db.batch([db.prepare("UPDATE users SET pin=? WHERE id=?").bind(await hashPw(pin), me.id), db.prepare("INSERT INTO meta (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind("pd:" + await sha256(dev), me.id)]);
    return json({ device: dev });
  }
  if (path === "/auth/v1/admin/logins" && req.method === "GET") {
    if (!me.active || me.role !== "owner") return err(403, "Only the owner can do this.");
    const r = await db.prepare("SELECT at,ua,place FROM logins WHERE user_id=? ORDER BY id DESC LIMIT 10").bind(url.searchParams.get("user_id") || "").all();
    return json(r.results);
  }
  if (path === "/auth/v1/admin/notice" && req.method === "POST") {
    if (!me.active || me.role !== "owner") return err(403, "Only the owner can do this.");
    await metaSet(db, "notice", String(body.text || "").slice(0, 300)); return none();
  }
  if (path === "/auth/v1/user" && req.method === "PUT") {        // change own password
    const pw = String(body.password || ""); if (pw.length < 8) return err(400, "Password must be at least 8 characters.");
    await db.batch([db.prepare("UPDATE users SET pw=? WHERE id=?").bind(await hashPw(pw), me.id), db.prepare("DELETE FROM sessions WHERE user_id=?").bind(me.id)]);
    return json({ id: me.id, email: me.email });
  }
  if (path === "/auth/v1/admin/ai-key") {
    if (!me.active || me.role !== "owner") return err(403, "Only the owner can do this.");
    if (req.method === "GET") { const r = await db.prepare("SELECT v FROM meta WHERE k='anthropic_key'").first(); return json({ set: !!r, last4: r ? r.v.slice(-4) : "" }); }
    if (req.method === "POST") {
      const k = String(body.key || "").trim();
      if (!k) { await db.prepare("DELETE FROM meta WHERE k='anthropic_key'").run(); return json({ set: false }); }
      if (!/^sk-[A-Za-z0-9_\-]{20,}$/.test(k)) return err(400, "That does not look like an Anthropic key (it starts with sk-).");
      await db.prepare("INSERT OR REPLACE INTO meta (k,v) VALUES ('anthropic_key', ?)").bind(k).run(); return json({ set: true, last4: k.slice(-4) });
    }
    return err(405, "Method not allowed");
  }
  /* owner only: earlier versions of any record, and putting one back */
  if (path === "/auth/v1/admin/backup" || path === "/auth/v1/admin/backup-restore") {   // owner only: whole-database backup file and restore from one
    if (!me.active || me.role !== "owner") return err(403, "Only the owner can do this.");
    if (path === "/auth/v1/admin/backup" && req.method === "GET") {
      const off = Math.max(0, Number(url.searchParams.get("offset")) || 0), lim = 100;
      const rows = (await db.prepare("SELECT path,coll,id,data,updated,deleted FROM docs ORDER BY path LIMIT ? OFFSET ?").bind(lim, off).all()).results;
      const total = (await db.prepare("SELECT COUNT(*) AS n FROM docs").first()).n;
      const people = off === 0 ? (await db.prepare("SELECT id,email,name,role,active FROM users ORDER BY created_at").all()).results : undefined;
      return json({ docs: rows, offset: off, next: off + rows.length < total ? off + rows.length : null, total, people });
    }
    if (path === "/auth/v1/admin/backup-restore" && req.method === "POST") {
      const docs = Array.isArray(body.docs) ? body.docs.slice(0, 100) : [], now = Date.now(), st = [];
      for (const d of docs) { if (!d || typeof d.path !== "string" || !d.path.includes("/") || typeof d.data !== "string") continue; const i = d.path.indexOf("/");
        st.push(db.prepare(UPSERT).bind(d.path, d.path.slice(0, i), d.path.slice(i + 1), d.data, Number(d.updated) || now, d.deleted ? 1 : 0, me.id, me.id, now)); }
      if (st.length) await db.batch(st);
      return json({ ok: true, restored: st.length });
    }
    return err(405, "Method not allowed");
  }
  if (path === "/auth/v1/admin/history" || path === "/auth/v1/admin/restore") {
    if (!me.active || me.role !== "owner") return err(403, "Only the owner can do this.");
    if (path === "/auth/v1/admin/history" && req.method === "GET") {
      const coll = url.searchParams.get("coll");
      const r = await db.prepare("SELECT h.hid,h.path,h.coll,h.data,h.saved_ms,h.deleted,u.name AS by FROM doc_history h LEFT JOIN users u ON u.id=h.by_user" + (coll ? " WHERE h.coll=?" : "") + " ORDER BY h.hid DESC LIMIT 100").bind(...(coll ? [coll] : [])).all();
      return json(r.results.map((x) => ({ hid: x.hid, path: x.path, coll: x.coll, saved: x.saved_ms, by: x.by || "", deleted: !!x.deleted, preview: String(x.data).slice(0, 160) })));
    }
    if (path === "/auth/v1/admin/restore" && req.method === "POST") {
      const h = await db.prepare("SELECT path,data,updated FROM doc_history WHERE hid=?").bind(Number(body.hid) || 0).first(); if (!h) return err(404, "Version not found");
      const now = Date.now(); await db.batch(putStmts(db, h.path, h.data, now, false, me.id, now)); return json({ ok: true, path: h.path });
    }
    return err(404, "Not found");
  }
  /* owner only: manage logins */
  if (path.startsWith("/auth/v1/admin/users")) {
    if (!me.active || me.role !== "owner") return err(403, "Only the owner can do this.");
    if (path === "/auth/v1/admin/users" && req.method === "GET") {
      const r = await db.prepare("SELECT id,email,name,role,active,created_at,pw,last_login FROM users ORDER BY created_at").all();
      return json(r.results.map(({ pw, ...u }) => ({ ...u, active: !!u.active, pending: !pw })));
    }
    if (path === "/auth/v1/admin/users" && req.method === "POST") {
      const pw = String(body.password || ""), role = ROLES.includes(body.role) ? body.role : "engineer";
      const name = String(body.name || "").trim().slice(0, 80);
      let email = cleanEmail(body.email);
      if (!email) { if (!name) return err(400, "Enter the person's name."); email = name.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "") + "." + Math.random().toString(36).slice(2, 6) + "@savtech.local"; }
      if (!goodEmail(email)) return err(400, "Enter a valid email.");
      if (pw && pw.length < 8) return err(400, "Password must be at least 8 characters, or leave it empty so the person chooses their own.");
      const nm = name || email.split("@")[0];
      try { await db.prepare("INSERT INTO users (id,email,name,role,active,pw,created_at) VALUES (?,?,?,?,1,?,?)").bind(crypto.randomUUID(), email, nm, role, pw ? await hashPw(pw) : "", Date.now()).run(); }
      catch (e) { return err(409, "That email already has a login."); }
      return json({ ok: true }, 201);
    }
    let id = decodeURIComponent(path.slice("/auth/v1/admin/users/".length));
    if (id.endsWith("/resetcode") && req.method === "POST") {      // one-time code, valid 24 hours, that the person types on the login page
      id = id.slice(0, -10); const t = await db.prepare("SELECT id FROM users WHERE id=?").bind(id).first(); if (!t) return err(404, "Not found");
      const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
      await metaSet(db, "rc:" + id, (await sha256(code)) + "|" + (Date.now() + 864e5)); return json({ code });
    }
    if (req.method === "PATCH") {
      const sets = [], vals = [];
      if (typeof body.name === "string") { sets.push("name=?"); vals.push(body.name.trim().slice(0, 80)); }
      if (body.role !== undefined) { if (!ROLES.includes(body.role)) return err(400, "Bad role"); if (id === me.id && body.role !== "owner") return err(400, "You cannot remove your own Owner role."); sets.push("role=?"); vals.push(body.role); }
      if (body.active !== undefined) { if (id === me.id && !body.active) return err(400, "You cannot switch yourself off."); sets.push("active=?"); vals.push(body.active ? 1 : 0); }
      if (body.password !== undefined) { if (String(body.password).length < 8) return err(400, "Password must be at least 8 characters."); sets.push("pw=?"); vals.push(await hashPw(String(body.password))); }
      if (!sets.length) return err(400, "Nothing to change");
      const st = [db.prepare("UPDATE users SET " + sets.join(",") + " WHERE id=?").bind(...vals, id)];
      if (body.password !== undefined || body.active === false) { st.push(db.prepare("DELETE FROM sessions WHERE user_id=?").bind(id)); st.push(db.prepare("DELETE FROM meta WHERE k LIKE 'pd:%' AND v=?").bind(id)); st.push(db.prepare("UPDATE users SET pin=NULL WHERE id=?").bind(id)); }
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


/* ---------- never lose a record: every change keeps the previous version ---------- */
const UPSERT = "INSERT INTO docs (path,coll,id,data,updated,deleted,owner_id,updated_by,rev,server_ms) VALUES (?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(rev),0)+1 FROM docs),?) ON CONFLICT(path) DO UPDATE SET data=excluded.data, updated=excluded.updated, deleted=excluded.deleted, updated_by=excluded.updated_by, rev=excluded.rev, server_ms=excluded.server_ms";
function putStmts(db, path, data, updated, deleted, uid, now) {
  const i = path.indexOf("/"), coll = path.slice(0, i), id = path.slice(i + 1);
  return [
    db.prepare("INSERT INTO doc_history (path,coll,data,updated,deleted,by_user,saved_ms) SELECT path,coll,data,updated,deleted,updated_by,? FROM docs WHERE path=? AND (data<>? OR deleted<>?)").bind(now, path, data, deleted ? 1 : 0),
    db.prepare("DELETE FROM doc_history WHERE path=? AND hid NOT IN (SELECT hid FROM doc_history WHERE path=? ORDER BY hid DESC LIMIT 25)").bind(path, path),
    db.prepare(UPSERT).bind(path, coll, id, data, updated, deleted ? 1 : 0, uid, uid, now),
  ];
}
async function getDoc(db, path) {
  const r = await db.prepare("SELECT data,deleted FROM docs WHERE path=?").bind(path).first();
  if (!r) return null; try { return { d: JSON.parse(r.data), deleted: !!r.deleted }; } catch (e) { return null; }
}

/* ---------- one visit list: Field Ops visits and Service Reports visits stay in step, both ways ----------
   A visit made in Field Ops (fo_visits/X) has a twin in Service Reports (visits/fo_X); a visit planned in Service Reports (visits/Y)
   has a twin in Field Ops (fo_visits/rp_Y). Only fields that actually changed on one side are carried to the other, so a person's
   own edit on the other side is never wiped by an unrelated change. Older versions stay in the history. */
const NOT_BILLABLE = ["Meeting / office work", "Other"];
const norm = (x) => String(x || "").trim().toLowerCase();
const repPurpose = (ct) => (ct === "AMC" || ct === "CAMC" ? "AMC visit" : "Other");
const foCtype = (p) => (p === "AMC visit" ? "AMC" : "One-Time");
const toRepStatus = (st) => (st === "Completed" ? "Done" : st === "Cancelled" ? "Cancelled" : "Planned");
const toFoStatus = (st, cur) => (st === "Done" ? "Completed" : st === "Cancelled" ? "Cancelled" : (cur === "Completed" || cur === "Cancelled" || !cur ? "Scheduled" : cur));
async function nameOf(db, uid) { if (!uid) return ""; const u = await db.prepare("SELECT name FROM users WHERE id=?").bind(uid).first(); return u ? u.name : ""; }
async function idOf(db, name) { if (!norm(name)) return ""; const u = await db.prepare("SELECT id FROM users WHERE lower(name)=? AND active=1").bind(norm(name)).first(); return u ? u.id : ""; }
async function clientOf(db, site) {
  if (!norm(site)) return "";
  const r = await db.prepare("SELECT data FROM docs WHERE coll='sites' AND deleted=0").all();
  for (const x of r.results) { try { const d = JSON.parse(x.data); if (norm(d.location) === norm(site)) return d.client || ""; } catch (e) {} }
  return "";
}
/* the Reports-side view of a Field Ops visit, and the Field Ops-side view of a Reports visit */
async function repViewOfFo(db, f) {
  return { site: f.location || f.customer || "", date: f.visitDate || "", purpose: repPurpose(f.contractType), who: await nameOf(db, f.engineerId), status: toRepStatus(f.status),
    note: ["Field Ops " + (f.visitNo || ""), f.customer, f.notes].filter((x) => x && String(x).trim()).join(" · ") };
}
async function foViewOfRep(db, r, cur) {
  return { location: r.site || "", customer: (cur && cur.customer) || (await clientOf(db, r.site)) || r.site || "", visitDate: r.date || "", contractType: foCtype(r.purpose),
    engineerId: await idOf(db, r.who), status: toFoStatus(r.status, cur && cur.status), notes: r.note || "" };
}
/* carry over only what changed on the source since the twin was last updated */
function carry(twin, view, last) {
  const out = { ...twin }; let any = false;
  for (const k of Object.keys(view)) { if (!last || view[k] !== last[k] || !(k in twin)) { if (out[k] !== view[k]) any = true; out[k] = view[k]; } }
  return { out, any };
}
/* what did the person change on the twin, compared with what we last put there? */
const edited = (twin, last) => Object.keys(last || {}).filter((k) => twin[k] !== last[k]);

async function syncVisits(db, coll, id, data, deleted, uid, now) {
  const stmts = []; let incoming; try { incoming = JSON.parse(data); } catch (e) { return { handled: false, stmts }; }
  if (coll === "fo_visits" && !id.startsWith("rp_")) {                      // Field Ops master -> its Reports twin
    const twinPath = "visits/fo_" + id, ex = await getDoc(db, twinPath), view = await repViewOfFo(db, incoming);
    const base = ex ? ex.d : { id: "fo_" + id, added: new Date(now).toISOString().slice(0, 10), fo: true };
    const { out } = carry(base, view, ex && ex.d._src); out._src = view; out.updated = now + 1; out.fo = true; out.id = "fo_" + id;
    stmts.push(...putStmts(db, twinPath, JSON.stringify(out), now + 1, deleted, uid, now + 1)); return { handled: false, stmts };
  }
  if (coll === "visits" && id.startsWith("fo_")) {                          // person edited the Reports twin -> carry to the Field Ops master
    const X = id.slice(3), mp = "fo_visits/" + X, m = await getDoc(db, mp), ex = await getDoc(db, "visits/" + id);
    if (!m) return { handled: false, stmts };
    const last = ex && ex.d._src || {}, ch = edited(incoming, last), f = { ...m.d };
    for (const k of ch) {
      if (k === "site") f.location = incoming.site; else if (k === "date") f.visitDate = incoming.date;
      else if (k === "who") { const eid = await idOf(db, incoming.who); if (eid || !norm(incoming.who)) f.engineerId = eid; }
      else if (k === "status") f.status = toFoStatus(incoming.status, f.status);
    }
    const view = await repViewOfFo(db, f), out = { ...incoming, _src: view, updated: now + 1, fo: true, id };
    for (const k of Object.keys(view)) if (!ch.includes(k)) out[k] = view[k]; else out[k] = incoming[k];
    stmts.push(...putStmts(db, mp, JSON.stringify(f), now, !!m.deleted, uid, now));
    stmts.push(...putStmts(db, "visits/" + id, JSON.stringify({ ...out, _src: await repViewOfFo(db, f) }), now + 1, deleted, uid, now + 1));
    return { handled: true, stmts };
  }
  if (coll === "visits") {                                                  // Reports master -> its Field Ops twin
    if (NOT_BILLABLE.includes(incoming.purpose)) return { handled: false, stmts };
    const twinPath = "fo_visits/rp_" + id, ex = await getDoc(db, twinPath), view = await foViewOfRep(db, incoming, ex && ex.d);
    const base = ex ? ex.d : { id: "rp_" + id, visitNo: "SR-" + id.slice(-5).toUpperCase(), poId: "", engineerId: "" };
    const { out } = carry(base, view, ex && ex.d._src); out._src = view; out.id = "rp_" + id; out.updated = now + 1;
    stmts.push(...putStmts(db, twinPath, JSON.stringify(out), now + 1, deleted, uid, now + 1)); return { handled: false, stmts };
  }
  if (coll === "fo_visits" && id.startsWith("rp_")) {                       // person edited the Field Ops twin -> carry to the Reports master
    const Y = id.slice(3), mp = "visits/" + Y, m = await getDoc(db, mp), ex = await getDoc(db, "fo_visits/" + id);
    if (!m) return { handled: false, stmts };
    const last = ex && ex.d._src || {}, ch = edited(incoming, last), r = { ...m.d };
    for (const k of ch) {
      if (k === "location") r.site = incoming.location; else if (k === "visitDate") r.date = incoming.visitDate;
      else if (k === "engineerId") r.who = (await nameOf(db, incoming.engineerId)) || r.who;
      else if (k === "status") r.status = toRepStatus(incoming.status); else if (k === "notes") r.note = incoming.notes;
    }
    const view = await foViewOfRep(db, r, incoming), out = { ...incoming };
    for (const k of Object.keys(view)) if (!ch.includes(k)) out[k] = view[k];
    out._src = await foViewOfRep(db, r, out); out.updated = now + 1;
    stmts.push(...putStmts(db, mp, JSON.stringify(r), now, !!m.deleted, uid, now));
    stmts.push(...putStmts(db, "fo_visits/" + id, JSON.stringify(out), now + 1, deleted, uid, now + 1));
    return { handled: true, stmts };
  }
  return { handled: false, stmts };
}

/* ---------- one report: every Service Report also appears as a Field Ops report, linked to its visit ----------
   Field Ops' job pipeline (report pending -> quotation -> invoice -> payment) and its quotation maker read Field Ops reports;
   this keeps them fed from the single Service Report. The Service Report stays the master. */
const dayDiff = (a, b) => { const x = Date.parse(a), y = Date.parse(b); return isNaN(x) || isNaN(y) ? 9999 : Math.abs(x - y) / 864e5; };
/* a draft quotation (spares to quote) plus the spares already used on site (to bill) from one service report; never overwrites an existing or deleted quotation */
async function makeQuote(db, rid, rep, uid, now) {
  const qid = "sr_" + rid, existing = await getDoc(db, "fo_quotations/" + qid);
  if (existing) return { existed: true, quotNo: existing.d.quotNo, id: qid, stmts: [] };
  const book = await priceBook(db), need = new Map(), used = new Map();
  for (const e of rep.eq || []) for (const sp of e.spares || []) {
    if (!sp || !sp.name) continue; const tgt = sp.act === "Required" ? need : (sp.act === "Replaced" || sp.act === "Handover") ? used : null; if (!tgt) continue;
    const k = String(sp.name).trim().toLowerCase(), l = tgt.get(k) || { name: String(sp.name).trim(), qty: 0 }; l.qty += Number(sp.qty) || 1; tgt.set(k, l);
  }
  if (!need.size && !used.size) return { empty: true, stmts: [] };
  const mk = (map, tag) => [...map.values()].map((l, i) => { const pr = book.get(l.name.toLowerCase()), up = pr && pr.price != null ? pr.price : ""; return { id: tag + Date.now().toString(36) + i, modelNo: "", description: l.name, tankNo: "", qty: l.qty, unit: "Nos", unitPrice: up, amount: up === "" ? 0 : up * l.qty }; });
  const items = mk(need, "i"), consumedItems = mk(used, "c"), m = rep.m || {};
  const sub = items.reduce((a, i) => a + Number(i.amount || 0), 0), site = m.location || "", day = new Date(now).toISOString().slice(0, 10);
  const q = { id: qid, reportId: "", fromServiceReport: rid, quotNo: "DRAFT-" + day.replace(/-/g, "") + "-" + rid.slice(-4).toUpperCase(), quotDate: day, customer: (await clientOf(db, site)) || "", site,
    contactPerson: m.attn || "", designation: m.desig || "", clientPhone: m.attnMob || "", clientEmail: m.attnEmail || "", clientGstin: "", vendorCode: "", orderNo: "", deliveryTime: "4-6 weeks",
    paymentTerms: "30 days from invoice date", validity: "30 days from date of issue", otherConditions: "GST @18% extra as applicable.", items, consumedItems, subtotal: sub, gstAmount: sub * 0.18, totalWithGst: sub * 1.18, gst: 18, status: "draft", createdAt: new Date(now).toISOString() };
  return { existed: false, id: qid, quotNo: q.quotNo, q, items, consumedItems, stmts: putStmts(db, "fo_quotations/" + qid, JSON.stringify(q), now, false, uid, now) };
}
async function officeIds(db) { return (await db.prepare("SELECT id FROM users WHERE active=1 AND role IN ('owner','site_incharge','finance')").all()).results.map((r) => r.id); }

async function syncReport(db, id, data, deleted, uid, now) {
  const stmts = []; if (id.startsWith("sr_")) return stmts;
  let r; try { r = JSON.parse(data); } catch (e) { return stmts; }
  const m = r.m || {}, twinPath = "fo_reports/sr_" + id, ex = await getDoc(db, twinPath);
  if (deleted) { if (ex) stmts.push(...putStmts(db, twinPath, JSON.stringify(ex.d), now + 1, true, uid, now + 1)); return stmts; }
  if (!norm(m.location) || r.example) return stmts;
  let visitId = ex && ex.d.visitId || "", visit = null;
  if (!visitId) {                                                                   // find the visit this report is for: same site, nearest date within a week
    let best = 8;
    for (const x of (await db.prepare("SELECT id,data FROM docs WHERE coll='fo_visits' AND deleted=0").all()).results) {
      let v; try { v = JSON.parse(x.data); } catch (e) { continue; }
      if (v.status === "Cancelled" || norm(v.location) !== norm(m.location)) continue;
      const d = dayDiff(v.visitDate, m.date); if (d < best) { best = d; visitId = x.id; visit = v; }
    }
  }
  const req = new Map(), equipment = (r.eq || []).map((e, i) => {
    const sp = (e.spares || []).filter((x) => x && x.name), need = sp.filter((x) => x.act === "Required"), used = sp.filter((x) => x.act !== "Required");
    for (const x of need) { const k = norm(x.name), l = req.get(k) || { name: String(x.name).trim(), qty: 0 }; l.qty += Number(x.qty) || 1; req.set(k, l); }
    const lst = (a) => a.map((x) => ({ name: x.name, qty: Number(x.qty) || 1 })), str = (a) => a.map((x) => x.name + ((Number(x.qty) || 1) > 1 ? " (×" + x.qty + ")" : "")).join(", ");
    return { id: e.id, srNo: i + 1, tankNo: e.tank || "", productLine: e.line || "", actuatorType: e.kind || "", actuatorMake: e.make || "", modelNo: e.model || "", serialNo: e.serial || "",
      findings: [e.problem, e.action].filter((x) => x && String(x).trim()).join(" | "), health: e.health && e.health !== "Auto" ? e.health : (e.status || "Good"),
      consumedSparesList: lst(used), recommendedSparesList: lst(need), consumedSpares: str(used), recommendedSpares: str(need) };
  });
  const twin = { id: "sr_" + id, visitId, reportNo: m.repno || "SR-" + id.slice(-6).toUpperCase(), rdate: m.date || "", rtype: m.type || "", fromServiceReport: id, gp: {},
    site: { location: m.location, visitType: m.jobType || m.contract || "", officerName: m.attn || "", officerMob: m.attnMob || "", conversionEmail: m.attnEmail || "", contractNo: m.refNo || "", requiredSpares: [...req.values()] },
    equipment, createdAt: (ex && ex.d.createdAt) || new Date(now).toISOString(), updatedAt: new Date(now).toISOString() };
  stmts.push(...putStmts(db, twinPath, JSON.stringify(twin), now + 1, false, uid, now + 1));
  try {                                                                             // report -> finance: draft quotation for required spares + used spares ready to bill
    const mq = await makeQuote(db, id, r, uid, now + 3);
    if (!mq.existed && !mq.empty) {
      stmts.push(...mq.stmts);
      const who = (await db.prepare("SELECT id FROM users WHERE active=1 AND role IN ('owner','finance')").all()).results.map((r) => r.id).filter((i) => i !== uid);
      if (who.length) await sendPush(db, who, { title: "Report ready for billing", body: (twin.reportNo || "Report") + " · " + (m.location || "") + ": " + mq.items.length + " spare(s) to quote, " + mq.consumedItems.length + " used on site to bill.", url: "app.html#quotes" });
    }
  } catch (e) {}
  if (visitId) {                                                                    // a finished report closes an open visit (as Field Ops' own report form does)
    const vd = visit ? { d: visit } : await getDoc(db, "fo_visits/" + visitId);
    if (vd && (vd.d.status === "In Progress" || vd.d.status === "Scheduled")) {
      const nv = { ...vd.d, status: "Completed" }, sy = await syncVisits(db, "fo_visits", visitId, JSON.stringify(nv), false, uid, now + 2);
      stmts.push(...putStmts(db, "fo_visits/" + visitId, JSON.stringify(nv), now + 2, false, uid, now + 2), ...sy.stmts);
    }
  }
  return stmts;
}

/* first run only: give every visit that already exists a twin */
let backfilled = false;
async function backfill(db) {
  if (backfilled) return; const done = await db.prepare("SELECT v FROM meta WHERE k='visit_sync_v1'").first(); if (done) { backfilled = true; return; }
  const rows = (await db.prepare("SELECT path,coll,id,data,deleted FROM docs WHERE coll IN ('fo_visits','visits') AND deleted=0").all()).results, now = Date.now();
  for (const r of rows) {
    if ((r.coll === "fo_visits" && r.id.startsWith("rp_")) || (r.coll === "visits" && r.id.startsWith("fo_"))) continue;
    const x = await syncVisits(db, r.coll, r.id, r.data, !!r.deleted, "system", now); if (x.stmts.length) await db.batch(x.stmts);
  }
  await db.prepare("INSERT OR REPLACE INTO meta (k,v) VALUES ('visit_sync_v1','1')").run(); backfilled = true;
}

async function priceBook(db) {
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
  return g;
}


/* ---------- phone / tablet notifications (Web Push, VAPID) ---------- */
let vapidCache = null;
async function getVapid(db) {
  if (vapidCache) return vapidCache;
  let row = await db.prepare("SELECT v FROM meta WHERE k='vapid'").first();
  if (!row) {
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const v = JSON.stringify({ pub: b64u(await crypto.subtle.exportKey("raw", kp.publicKey)), jwk: await crypto.subtle.exportKey("jwk", kp.privateKey) });
    await db.prepare("INSERT OR IGNORE INTO meta (k,v) VALUES ('vapid', ?)").bind(v).run();
    row = await db.prepare("SELECT v FROM meta WHERE k='vapid'").first();
  }
  const o = JSON.parse(row.v);
  vapidCache = { pub: o.pub, key: await crypto.subtle.importKey("jwk", o.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]) };
  return vapidCache;
}
async function vapidHeader(db, endpoint) {
  const v = await getVapid(db), h = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const p = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:admin@savtech.in" })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, v.key, enc.encode(h + "." + p));
  return "vapid t=" + h + "." + p + "." + b64u(sig) + ", k=" + v.pub;
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
/* RFC 8291 (aes128gcm) */
async function encryptPush(text, p256dhB64u, authB64u) {
  const ua = unb64u(p256dhB64u), auth = unb64u(authB64u), salt = crypto.getRandomValues(new Uint8Array(16));
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const prk = await hkdf(auth, secret, cat(enc.encode("WebPush: info\0"), ua, asPub), 32);
  const cek = await hkdf(salt, prk, enc.encode("Content-Encoding: aes128gcm\0"), 16), nonce = await hkdf(salt, prk, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, 65]), asPub, ct);
}
async function sendPush(db, ids, payload) {
  if (!ids.length) return { sent: 0, devices: 0 };
  const subs = (await db.prepare("SELECT endpoint,p256dh,auth FROM push_subs WHERE user_id IN (" + ids.map(() => "?").join(",") + ")").bind(...ids).all()).results; let sent = 0;
  for (const s of subs) {
    try {
      const r = await fetch(s.endpoint, { method: "POST", headers: { "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "43200", Urgency: "high", Authorization: await vapidHeader(db, s.endpoint) }, body: await encryptPush(JSON.stringify(payload), s.p256dh, s.auth) });
      if (r.status === 404 || r.status === 410) await db.prepare("DELETE FROM push_subs WHERE endpoint=?").bind(s.endpoint).run(); else if (r.ok) sent++;
    } catch (e) {}
  }
  return { sent, devices: subs.length };
}
/* a person's name -> login ids: from the app's People links and from login names */
async function nameMap(db) {
  const m = new Map(), add = (n, id) => { const k = norm(n); if (!k || !id) return; if (!m.has(k)) m.set(k, new Set()); m.get(k).add(id); };
  for (const r of (await db.prepare("SELECT id,data FROM docs WHERE coll='people' AND deleted=0").all()).results) { try { add(JSON.parse(r.data).eng, r.id); } catch (e) {} }
  for (const r of (await db.prepare("SELECT id,name FROM users WHERE active=1").all()).results) add(r.name, r.id);
  return m;
}
async function morningReminders(db) {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10), names = await nameMap(db), per = new Map();
  const bump = (id, due) => { const c = per.get(id) || { today: 0, over: 0 }; if (due === today) c.today++; else if (due < today) c.over++; per.set(id, c); };
  for (const d of (await db.prepare("SELECT coll,data FROM docs WHERE coll IN ('visits','tasks','fo_visits') AND deleted=0").all()).results) {
    let v; try { v = JSON.parse(d.data); } catch (e) { continue; }
    if (d.coll === "fo_visits") { if (v.fo !== true && !String(v.id || "").startsWith("rp_") && v.status === "Scheduled" && v.engineerId && v.visitDate) bump(v.engineerId, v.visitDate); continue; }   // Field Ops visits are also in "visits" as twins: count each once
    const open = d.coll === "visits" ? v.status === "Planned" : v.status === "Open", due = d.coll === "visits" ? v.date : v.due; if (!open || !v.who || !due) continue;
    const ids = names.get(norm(v.who)); if (ids) for (const id of ids) bump(id, due);
  }
  let notified = 0;
  for (const [id, c] of per) { if (!c.today && !c.over) continue; const parts = []; if (c.today) parts.push(c.today + " due today"); if (c.over) parts.push(c.over + " overdue");
    notified += (await sendPush(db, [id], { title: "Your visits and tasks", body: parts.join(", "), url: "app.html#visits", tag: "srd-morning" })).sent; }
  return { people: per.size, notified };
}

/* ---------- daily office alerts: low stock, unpaid invoices, contracts and orders about to end ---------- */
async function docsOf(db, coll) {
  const out = []; for (const d of (await db.prepare("SELECT data FROM docs WHERE coll=? AND deleted=0").bind(coll).all()).results) { try { out.push(JSON.parse(d.data)); } catch (e) {} } return out;
}
async function idsByRole(db, roles) { return (await db.prepare("SELECT id FROM users WHERE active=1 AND role IN (" + roles.map(() => "?").join(",") + ")").bind(...roles).all()).results.map((r) => r.id); }
const metaGet = async (db, k) => { const r = await db.prepare("SELECT v FROM meta WHERE k=?").bind(k).first(); return r ? r.v : null; };
const metaSet = (db, k, v) => db.prepare("INSERT INTO meta (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, String(v)).run();
const rupees = (n) => "₹" + Math.round(n).toLocaleString("en-IN");
async function officeAlerts(db) {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10), dayN = (s) => Math.floor(Date.parse(s + "T00:00:00Z") / 86400e3), t0 = dayN(today), sent = {};
  /* 1. spares below their minimum level (the store and its movements live in the Reports module) */
  try {
    const st = {}, get = (n) => (st[String(n).trim().toLowerCase()] = st[String(n).trim().toLowerCase()] || { name: String(n).trim(), qty: 0, min: 0 });
    for (const x of await docsOf(db, "moves")) { if (!x.name) continue; const s = get(x.name), q = Number(x.qty) || 0; if (["In", "BackGood", "Repaired"].includes(x.type)) s.qty += q; if (x.type === "Out") s.qty -= q; }
    for (const x of await docsOf(db, "store")) if (x.name) get(x.name).min = Number(x.min) || 0;
    const low = [];
    for (const [k, s] of Object.entries(st)) {
      const key = "al:low:" + k, prev = await metaGet(db, key);
      if (s.min > 0 && s.qty < s.min) { if (prev === null || Number(prev) > s.qty) low.push(s); await metaSet(db, key, s.qty); }
      else if (prev !== null) await db.prepare("DELETE FROM meta WHERE k=?").bind(key).run();
    }
    if (low.length) sent.lowStock = (await sendPush(db, await idsByRole(db, ["owner", "site_incharge", "finance"]), { title: "Spares below minimum stock", body: low.slice(0, 4).map((s) => s.name + " " + s.qty + "/" + s.min).join(", ") + (low.length > 4 ? " +" + (low.length - 4) + " more" : ""), url: "app.html#store", tag: "srd-lowstock" })).sent;
  } catch (e) {}
  /* 2. unpaid invoices at 15, 30 and 45 days */
  try {
    const pay = await docsOf(db, "fo_payments"), hits = []; let sum = 0;
    for (const i of await docsOf(db, "fo_invoices")) {
      if (i.status === "paid" || !i.invoiceDate) continue;
      const age = t0 - dayN(String(i.invoiceDate).slice(0, 10)), lvl = age >= 45 ? 45 : age >= 30 ? 30 : age >= 15 ? 15 : 0; if (!lvl) continue;
      const rec = pay.filter((p) => p.invoiceId === i.id).reduce((a, p) => a + Number(p.amount || 0) + Number(p.tds || 0), 0), due = Math.max(0, Number(i.grandTotal || i.totalWithGst || 0) - rec); if (due <= 0) continue;
      const key = "al:pay:" + i.id; if (Number(await metaGet(db, key)) >= lvl) continue;
      await metaSet(db, key, lvl); hits.push(i); sum += due;
    }
    if (hits.length) sent.payments = (await sendPush(db, await idsByRole(db, ["owner", "finance"]), { title: "Payment follow-up", body: hits.length + " invoice(s) unpaid for 15+ days, " + rupees(sum) + " to collect: " + hits.slice(0, 3).map((i) => i.invoiceNo + " " + (i.customer || "")).join(", "), url: "app.html#invoices", tag: "srd-payrem" })).sent;
  } catch (e) {}
  /* 3. contracts and purchase orders ending in 60, 30 or 7 days */
  try {
    const hits = [];
    for (const [coll, label, f, no] of [["fo_contracts", "Contract", "endDate", "contractNo"], ["fo_purchaseOrders", "Purchase order", "validTo", "poNo"]]) for (const c of await docsOf(db, coll)) {
      const end = String(c[f] || "").slice(0, 10); if (!end) continue; const left = dayN(end) - t0, lvl = left < 0 ? 0 : left <= 7 ? 7 : left <= 30 ? 30 : left <= 60 ? 60 : 99; if (lvl === 99 || lvl === 0 && left < -30) continue;
      const key = "al:end:" + coll + ":" + (c.id || c[no]); const prev = await metaGet(db, key); if (prev !== null && Number(prev) <= lvl) continue;
      await metaSet(db, key, lvl); hits.push(label + " " + (c[no] || "") + (left < 0 ? " ended" : " ends in " + left + " days") + (c.customer ? " (" + c.customer + ")" : ""));
    }
    if (hits.length) sent.expiry = (await sendPush(db, await idsByRole(db, ["owner", "site_incharge", "finance"]), { title: "Contracts and orders ending", body: hits.slice(0, 3).join("; ") + (hits.length > 3 ? " +" + (hits.length - 3) + " more" : ""), url: "app.html#contracts", tag: "srd-expiry" })).sent;
  } catch (e) {}
  return sent;
}
async function notifyFn(db, req) {
  const me = await caller(db, req); if (!me) return json({ error: "unauthorized" }, 401); if (!me.active) return json({ error: "forbidden" }, 403);
  const body = await req.json().catch(() => ({})), who = norm(body.who), direct = String(body.uid || "");
  if (!who && !direct) return json({ error: "bad_request" }, 400);
  const ids = (direct && /^[0-9a-f-]{36}$/i.test(direct) ? [direct] : [...((await nameMap(db)).get(who) || [])]).filter((i) => i !== me.id);
  if (!ids.length) return json({ ok: true, matched: false, sent: 0 });
  const r = await sendPush(db, ids, { title: String(body.title || "New assignment").slice(0, 120), body: String(body.body || "").slice(0, 300), url: String(body.url || "app.html#visits") });
  return json({ ok: true, matched: true, ...r });
}


/* ---------- AI reader: the key lives on the server, never in the browser ---------- */
async function aiKey(db, env) {
  if (env.ANTHROPIC_API_KEY) return env.ANTHROPIC_API_KEY;
  const r = await db.prepare("SELECT v FROM meta WHERE k='anthropic_key'").first(); return r ? r.v : "";
}
async function aiFn(db, env, req) {
  const f = (code, message, s) => json({ error: { code, message } }, s);
  const me = await caller(db, req); if (!me) return f("unauthorized", "Sign in again.", 401); if (!me.active) return f("forbidden", "This login is not active.", 403);
  const key = await aiKey(db, env); if (!key) return f("no_key", "No AI key is saved on the server.", 404);
  const b = await req.json().catch(() => null); if (!b) return f("bad_request", "bad request", 400);
  const content = []; for (const im of (b.images || []).slice(0, 8)) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: String(im) } });
  content.push({ type: "text", text: String(b.prompt || "") });
  const maxTokens = b.maxTokens > 0 && b.maxTokens <= 16000 ? b.maxTokens : 8000;
  let r; try { r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model: env.AI_MODEL || "claude-sonnet-5-5", max_tokens: maxTokens, messages: [{ role: "user", content }] }) }); }
  catch (e) { return f("offline", "The AI service could not be reached.", 502); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const st = r.status; return st === 401 || st === 403 ? f("bad_key", "The AI key was not accepted.", 502) : st === 429 ? f("rate_limited", "The AI service is busy.", 429) : st === 413 ? f("prompt_too_large", "Too much to read at once.", 413) : f("upstream_error", (j.error && j.error.message) || "The AI service failed.", 502); }
  return json({ text: (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("") });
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
        let data = typeof r.data === "string" ? r.data : JSON.stringify(r.data || {}); const coll = path.slice(0, i), id = path.slice(i + 1);
        if (data.length > 1500000) return err(413, "Record too large");
        if (!(await collOk(db, me, coll, true))) return err(403, "Not allowed");
        if (coll === "loc" && id !== me.id && !(await isOffice(db, me))) return err(403, "Not allowed");
        const now = Date.now(), upd = Math.round(Number(r.updated)) || now;
        if (coll === "fo_visits" && !id.startsWith("rp_")) {                                 // visit assigned (or reassigned) -> the engineer is told
          try { const nv = JSON.parse(data), old = await getDoc(db, path);
            if (nv.engineerId && !r.deleted && (!old || old.d.engineerId !== nv.engineerId) && nv.engineerId !== me.id)
              await sendPush(db, [nv.engineerId], { title: "New visit assigned", body: (nv.visitNo || "Visit") + " · " + (nv.location || "") + " · " + (nv.visitDate || ""), url: "app.html#myvisits" }); } catch (e) {}
        }
        if (coll === "fo_visits" && !id.startsWith("rp_") && !r.deleted) {                  // check-in: compare with the site's saved position (the first check-in saves it)
          try { const nv = JSON.parse(data), ci = nv.checkIn;
            if (ci && ci.lat != null && ci.lng != null && nv.location && !(ci.distM != null)) {
              const gk = "geo/" + norm(nv.location), g = await getDoc(db, gk), la = Number(ci.lat), ln = Number(ci.lng);
              if (!g) { await db.batch(putStmts(db, gk, JSON.stringify({ site: nv.location, lat: la, lng: ln, by: me.id, auto: true }), Date.now(), false, me.id, Date.now())); ci.distM = 0; }
              else { const R = 6371000, rad = (x) => x * Math.PI / 180, dl = rad(la - g.d.lat), dn = rad(ln - g.d.lng), h = Math.sin(dl / 2) ** 2 + Math.cos(rad(g.d.lat)) * Math.cos(rad(la)) * Math.sin(dn / 2) ** 2; ci.distM = Math.round(2 * R * Math.asin(Math.sqrt(h)));
                if (ci.distM > 500) { ci.far = true; const who = (await idsByRole(db, ["owner", "site_incharge"])).filter((x) => x !== me.id); if (who.length) await sendPush(db, who, { title: "Check-in away from site", body: (await nameMap(db)).size ? (nv.visitNo || "Visit") + " · " + nv.location + ": " + (ci.distM / 1000).toFixed(1) + " km from the site" : "", url: "app.html#team" }); } }
              data = JSON.stringify(nv); }
          } catch (e) {}
        }
        const sy = (coll === "fo_visits" || coll === "visits") ? await syncVisits(db, coll, id, data, !!r.deleted, me.id, now) : { handled: false, stmts: [] };
        if (coll === "loc") st.push(db.prepare(UPSERT).bind(path, coll, id, data, upd, r.deleted ? 1 : 0, me.id, me.id, now));
        else if (!sy.handled) st.push(...putStmts(db, path, data, upd, !!r.deleted, me.id, now));
        st.push(...sy.stmts);
        if (coll === "reports") st.push(...(await syncReport(db, id, data, !!r.deleted, me.id, now)));
      }
      if (st.length) await db.batch(st);
      return none(201);
    }
    if (req.method === "PATCH") {                      // the app only ever marks a record deleted
      const p = filt(url, "path"), body = await req.json().catch(() => ({}));
      if (!p || p.op !== "eq") return err(400, "path required");
      const row = await db.prepare("SELECT coll FROM docs WHERE path=?").bind(p.val).first(); if (!row) return none();
      if (!(await collOk(db, me, row.coll, true))) return err(403, "Not allowed");
      if (row.coll === "loc" && !(await isOffice(db, me))) return err(403, "Not allowed");
      const now = Date.now(), cur = await db.prepare("SELECT data FROM docs WHERE path=?").bind(p.val).first(), del = !!body.deleted;
      const st = putStmts(db, p.val, cur.data, Math.round(Number(body.updated)) || now, del, me.id, now);
      const i = p.val.indexOf("/"), id = p.val.slice(i + 1);
      if (row.coll === "fo_visits" || row.coll === "visits") {
        let twin = ""; if (row.coll === "fo_visits") twin = id.startsWith("rp_") ? "visits/" + id.slice(3) : "visits/fo_" + id; else twin = id.startsWith("fo_") ? "fo_visits/" + id.slice(3) : "fo_visits/rp_" + id;
        const t2 = await getDoc(db, twin); if (t2) st.push(...putStmts(db, twin, JSON.stringify(t2.d), now, del, me.id, now + 1));
      }
      if (row.coll === "reports") st.push(...(await syncReport(db, id, cur.data, del, me.id, now)));
      await db.batch(st);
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
    const showPrice = ["owner", "finance"].includes(me.role);
    const g = await priceBook(db);
    const out = [...g.values()].sort((a, b) => a.name.localeCompare(b.name)).map((x) => {
      const o = { name: x.name, category: x.category, make: x.make, fits: x.fits };
      if (showPrice && x.price != null) Object.assign(o, { price: x.price, gst: x.gst, location: x.location, date: x.date, lowest: x.lo, highest: x.hi, records: x.n });
      return o;
    });
    return json(out);
  }
  if (t === "rpc/quote_from_report") {                  // office only: start a draft quotation in Field Ops from a service report's required spares
    if (req.method !== "POST" || !["owner", "finance"].includes(me.role) || !me.active) return err(403, "Not allowed");
    const body = await req.json().catch(() => ({})), rid = String(body.report_id || ""); if (!rid) return err(400, "report_id required");
    const rep = await getDoc(db, "reports/" + rid); if (!rep) return err(404, "Report not found");
    const now = Date.now(), mq = await makeQuote(db, rid, rep.d, me.id, now);
    if (mq.existed) return json({ ok: true, id: mq.id, existed: true, quotNo: mq.quotNo });
    if (mq.empty) return err(400, "This report has no spares marked Required or Replaced.");
    await db.batch(mq.stmts);
    return json({ ok: true, id: mq.id, existed: false, quotNo: mq.quotNo, priced: mq.items.filter((i) => i.unitPrice !== "").length, total: mq.items.length });
  }
  if (t === "rpc/register_push" && req.method === "POST") {
    if (!me.active) return err(403, "not active");
    const b = await req.json().catch(() => ({})); if (!b.p_endpoint || !b.p_p256dh || !b.p_auth || !/^https:\/\//.test(String(b.p_endpoint))) return err(400, "bad subscription");
    await db.prepare("INSERT INTO push_subs (endpoint,user_id,p256dh,auth,ua,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth, ua=excluded.ua").bind(b.p_endpoint, me.id, b.p_p256dh, b.p_auth, String(b.p_ua || "").slice(0, 200), Date.now()).run();
    return none();
  }
  if (t === "rpc/unregister_push" && req.method === "POST") { const b = await req.json().catch(() => ({})); await db.prepare("DELETE FROM push_subs WHERE endpoint=? AND user_id=?").bind(String(b.p_endpoint || ""), me.id).run(); return none(); }
  if (t.startsWith("rpc/")) return none();             // phone-notification registration: not used in this edition
  return err(404, "Not found");
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname;
    if (!env.DB) return err(500, "Database is not connected to this Worker. See README.");
    try {
      await init(env.DB);
      await backfill(env.DB);
      if (path === "/auth/v1/vapid") return json({ key: (await getVapid(env.DB)).pub });
      if (path.startsWith("/auth/v1/")) return await auth(env.DB, req, url, path);
      if (path.startsWith("/rest/v1/")) return await rest(env.DB, req, url, path);
      if (path === "/auth/v1/vapid") return json({ key: (await getVapid(env.DB)).pub });
      if (path === "/functions/v1/notify" && req.method === "POST") return await notifyFn(env.DB, req);
      if (path === "/functions/v1/ai" && req.method === "POST") return await aiFn(env.DB, env, req);
      if (path.startsWith("/functions/v1/")) return json({ error: { code: "no_key", message: "AI reading is not switched on." } }, 404);
    } catch (e) { return err(500, "Server error: " + (e && e.message ? e.message : e)); }
    return env.ASSETS.fetch(req);
  },
  async scheduled(event, env, ctx) { ctx.waitUntil((async () => { await init(env.DB); await morningReminders(env.DB); await officeAlerts(env.DB); })()); },
};
