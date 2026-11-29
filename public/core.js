/* Service Report Desk, hosted edition: personal sign-in, shared team data (Cloudflare), push notifications, optional AI reader. */
(function () {
  "use strict";
  var C = window.SRM_CONFIG || {}, SK = "srm-session", LU = "srm-last-uid";
  var EMBED = window.top !== window;
  function toLogin() { try { window.stop(); } catch (e) {} try { (window.top || window).location.replace("index.html"); } catch (e) { location.replace("index.html"); } }
  /* "keep me signed in" was unticked: the sign-in lasts only until the browser is closed */
  try { if (localStorage.getItem("srm-temp") === "1" && !sessionStorage.getItem("srm-alive")) { localStorage.removeItem(SK); localStorage.removeItem("srm-temp"); } } catch (e) {}
  var S = null; try { S = JSON.parse(localStorage.getItem(SK) || "null"); } catch (e) {}
  if (!C.url || !C.anonKey || !S || !S.refresh_token || !S.user || !S.user.id) { toLogin(); return; }
  /* a different person on this browser must not see the previous person's cached copy */
  try {
    var lu = localStorage.getItem(LU);
    if (lu && lu !== S.user.id && !C.offline) Object.keys(localStorage).filter(function (k) { return k.indexOf("srm-") !== 0; }).forEach(function (k) { localStorage.removeItem(k); });
    localStorage.setItem(LU, S.user.id);
  } catch (e) {}

  /* ---------- session ---------- */
  function saveSession(s) { S = s; try { localStorage.setItem(SK, JSON.stringify(s)); } catch (e) {} }
  function readSession() { try { return JSON.parse(localStorage.getItem(SK) || "null"); } catch (e) { return null; } }
  function endSession() { try { localStorage.removeItem(SK); } catch (e) {} toLogin(); }
  var refreshing = null;
  function doRefresh() {
    /* several pages of the app run side by side: only one may spend the refresh token, the others pick up the new session */
    var o = readSession(); if (o && o.refresh_token) S = o;
    if ((S.expires_at || 0) - Date.now() / 1000 > 90) return Promise.resolve(true);
    return fetch(C.url + "/auth/v1/token?grant_type=refresh_token", { method: "POST", headers: { apikey: C.anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: S.refresh_token }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
      .then(function (x) {
        if (x.ok && x.j.access_token) { var n = Object.assign({}, S, x.j); n.expires_at = x.j.expires_at || Math.floor(Date.now() / 1000) + (x.j.expires_in || 3600); saveSession(n); return true; }
        var o2 = readSession();
        if (o2 && o2.access_token && o2.refresh_token !== S.refresh_token) { S = o2; return true; }
        if (x.status === 400 || x.status === 401 || x.status === 403) { endSession(); }
        return false;
      }).catch(function () { return false; });
  }
  function refresh() {
    if (refreshing) return refreshing;
    refreshing = (navigator.locks && navigator.locks.request ? navigator.locks.request("srm-refresh", doRefresh) : doRefresh())
      .catch(function () { return false; }).then(function (v) { refreshing = null; return v; });
    return refreshing;
  }
  function token() {
    var left = (S.expires_at || 0) - Date.now() / 1000;
    if (left > 90) return Promise.resolve(S.access_token);
    return refresh().then(function () { return S.access_token; });
  }
  setInterval(function () { if (navigator.onLine !== false && (S.expires_at || 0) - Date.now() / 1000 < 300) refresh(); }, 60000);
  function hdr(tok, extra) { return Object.assign({ apikey: C.anonKey, Authorization: "Bearer " + tok, "Content-Type": "application/json" }, extra || {}); }
  function rest(method, path, body, extra) {
    function go(tok) { return fetch(C.url + "/rest/v1/" + path, { method: method, headers: hdr(tok, extra), body: body === undefined ? undefined : JSON.stringify(body) }); }
    return token().then(go).then(function (r) {
      if (r.status !== 401) return r;
      return refresh().then(function () { return go(S.access_token); });
    });
  }
  function fail(r, what) {
    var st = r.status, code = st === 401 || st === 403 ? "permission_denied" : st === 413 ? "quota_exceeded" : st >= 500 || st === 429 ? "unavailable" : "bad_request";
    return r.text().then(function (t) { var e = new Error(what + " failed (" + st + ")"); e.code = code; e.detail = t; throw e; });
  }
  function netErr(e) { if (e && e.code) throw e; var x = new Error("offline"); x.code = "unavailable"; throw x; }

  /* ---------- offline outbox: a save made with no signal is kept on the phone and sent when the signal is back ---------- */
  var OB = (function () {
    var dbp = null;
    function idb() { if (!dbp) dbp = new Promise(function (res, rej) { try { var q = indexedDB.open("srm-outbox", 1); q.onupgradeneeded = function () { q.result.createObjectStore("q", { keyPath: "key" }); }; q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); }; } catch (e) { rej(e); } }); return dbp; }
    function tx(mode, fn) { return idb().then(function (d) { return new Promise(function (res, rej) { var t = d.transaction("q", mode), r = fn(t.objectStore("q")); t.oncomplete = function () { res(r && r.result); }; t.onerror = function () { rej(t.error); }; }); }); }
    return { put: function (it) { return tx("readwrite", function (s) { return s.put(it); }); }, del: function (k) { return tx("readwrite", function (s) { return s.delete(k); }); }, all: function () { return tx("readonly", function (s) { return s.getAll(); }); } };
  })();
  function obMine() { return OB.all().then(function (a) { return a.filter(function (x) { return S && S.user && x.uid === S.user.id; }).sort(function (a, b) { return a.ts - b.ts; }); }).catch(function () { return []; }); }
  function obTell() { try { window.dispatchEvent(new Event("srm-outbox")); } catch (e) {} }
  function obAdd(kind, path, row) { return OB.put({ key: S.user.id + "|" + path, uid: S.user.id, kind: kind, path: path, row: row, ts: Date.now() }).then(obTell, function () { throw netErr(); }); }
  var flushing = false;
  function obFlush() {
    if (flushing || navigator.onLine === false) return Promise.resolve();
    flushing = true;
    return obMine().then(function (list) {
      function next(i) {
        if (i >= list.length) return;
        var it = list[i], req = it.kind === "del" ? rest("PATCH", "docs?path=eq." + enc(it.path), { deleted: true, updated: it.ts }, { Prefer: "return=minimal" }) : rest("POST", "docs?on_conflict=path", it.row, { Prefer: "resolution=merge-duplicates,return=minimal" });
        return req.then(function (r) {
          if (r.status >= 500 || r.status === 429) return;                       // server busy: try again later
          return OB.del(it.key).then(function () { obTell(); return next(i + 1); });   // saved, or refused for good (never blocks the rest)
        });
      }
      return next(0);
    }).catch(function () {}).then(function () { flushing = false; });
  }
  window.addEventListener("online", function () { setTimeout(obFlush, 800); });
  setInterval(obFlush, 20000); setTimeout(obFlush, 2500);

  /* ---------- the shared store the app calls "db" ---------- */
  var SEL = "path,id,data,updated,rev,server_at,deleted";
  var subs = [], since = null, baseP = null, pollT = null, polling = false;
  function enc(x) { return encodeURIComponent(x); }
  function mkSnap(sub, changes) { var docs = Object.keys(sub.cur).map(function (p) { var row = sub.cur[p]; return { id: row.id, data: function () { return rowData(row); } }; }); return { docChanges: function () { return changes; }, docs: docs, metadata: { fromCache: false }, size: docs.length }; }
  function rowData(row) { if (row._d === undefined) { try { row._d = typeof row.data === "string" ? JSON.parse(row.data) : row.data; } catch (e) { row._d = {}; } } return JSON.parse(JSON.stringify(row._d)); }
  function mkChange(type, row) { return { type: type, doc: { id: row.id, data: function () { return rowData(row); } } }; }
  function getBase() {
    if (!baseP) baseP = rest("GET", "docs?select=server_at&order=server_at.desc&limit=1").then(function (r) { return r.ok ? r.json() : []; })
      .then(function (a) { since = a && a[0] && a[0].server_at ? a[0].server_at : "1970-01-01T00:00:00Z"; }).catch(function () { since = "1970-01-01T00:00:00Z"; });
    return baseP;
  }
  function loadInitial(sub) {
    var all = [], lim = sub.o.lim, order = sub.o.ord ? "&order=" + enc(sub.o.ord) + "." + (sub.o.dir === "desc" ? "desc" : "asc") : "&order=path.asc";
    function page(off) {
      var n = lim ? Math.min(lim - all.length, 1000) : 1000;
      return rest("GET", "docs?select=" + SEL + "&coll=eq." + enc(sub.coll) + "&deleted=eq.false" + order + "&limit=" + n + "&offset=" + off).then(function (r) {
        if (!r.ok) return fail(r, "read");
        return r.json().then(function (rows) { all = all.concat(rows); if (rows.length === n && (!lim || all.length < lim)) return page(off + n); });
      });
    }
    return page(0).then(function () {
      var ch = all.map(function (row) { sub.seen[row.path] = row.rev; sub.cur[row.path] = row; return mkChange("added", row); });
      sub.ready = true; if (!sub.dead) sub.cb(mkSnap(sub, ch));
    }).catch(function (e) { if (sub.err && !sub.dead) sub.err(e); });
  }
  function subscribe(coll, o, cb, err) {
    var sub = { coll: coll, o: o || {}, cb: cb, err: err, seen: {}, cur: {}, dead: false, ready: false };
    subs.push(sub);
    getBase().then(function () { return loadInitial(sub); }).then(startPoll);
    return function () { sub.dead = true; };
  }
  function overlapIso(iso) { var t = Date.parse(iso); return isNaN(t) ? iso : new Date(t - 15000).toISOString().replace(/\.\d+Z$/, "Z"); }
  function poll() {
    if (polling || navigator.onLine === false || document.visibilityState === "hidden") return Promise.resolve();
    polling = true;
    return rest("GET", "docs?select=" + SEL + "&server_at=gte." + enc(overlapIso(since)) + "&order=server_at.asc&limit=1000").then(function (r) { if (!r.ok) throw new Error("poll " + r.status); return r.json(); })
      .then(function (rows) {
        var per = {};
        rows.forEach(function (row) {
          if (row.server_at && row.server_at > since) since = row.server_at;
          subs.forEach(function (sub) {
            if (sub.dead || !sub.ready || sub.coll !== row.path.split("/")[0]) return;
            if (sub.seen[row.path] === row.rev) return;
            var had = sub.seen[row.path] != null; sub.seen[row.path] = row.rev;
            if (row.deleted) delete sub.cur[row.path]; else sub.cur[row.path] = row;
            if (row.deleted && !had) return;
            (per[subs.indexOf(sub)] = per[subs.indexOf(sub)] || []).push(mkChange(row.deleted ? "removed" : had ? "modified" : "added", row));
          });
        });
        Object.keys(per).forEach(function (i) { var s = subs[+i]; if (!s.dead) s.cb(mkSnap(s, per[i])); });
        return rows.length >= 1000;
      }).catch(function () { return false; })
      .then(function (more) { polling = false; if (more) return poll(); });
  }
  function startPoll() {
    if (pollT) return; pollT = setInterval(poll, 5000);
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") poll(); });
    window.addEventListener("online", function () { poll(); });
  }
  function Query(coll, o) { this.c = coll; this.o = o || {}; }
  Query.prototype.orderBy = function (f, d) { return new Query(this.c, Object.assign({}, this.o, { ord: f, dir: d })); };
  Query.prototype.limit = function (n) { return new Query(this.c, Object.assign({}, this.o, { lim: n })); };
  Query.prototype.onSnapshot = function (cb, err) { return subscribe(this.c, this.o, cb, err); };
  Query.prototype.doc = function (id) { id = id || ("x" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)); var d = DB.doc(this.c + "/" + id); d.id = id; return d; };
  var DB = {
    collection: function (c) { return new Query(c); },
    doc: function (path) {
      var i = path.indexOf("/"), coll = path.slice(0, i), id = path.slice(i + 1);
      return {
        set: function (body) {
          var row = { path: path, coll: coll, id: id, data: JSON.stringify(body), updated: Math.round(Number(body && body.updated)) || Date.now(), deleted: false };
          return rest("POST", "docs?on_conflict=path", row, { Prefer: "resolution=merge-duplicates,return=minimal" }).then(function (r) { if (!r.ok) return fail(r, "save"); }, function (e) { if (e && e.code) throw e; return obAdd("set", path, row); });
        },
        delete: function () {
          return rest("PATCH", "docs?path=eq." + enc(path), { deleted: true, updated: Date.now() }, { Prefer: "return=minimal" }).then(function (r) { if (!r.ok) return fail(r, "delete"); }, function (e) { if (e && e.code) throw e; return obAdd("del", path, null); });
        }
      };
    }
  };

  /* ---------- who is signed in ---------- */
  var prof = null;
  function profile() {
    if (prof) return prof;
    prof = rest("GET", "profiles?id=eq." + enc(S.user.id) + "&select=name,role,active").then(function (r) { return r.ok ? r.json() : []; }).then(function (a) {
      var p = a && a[0]; if (!p || p.active === false) { blocked(); return { name: "", role: "", active: false }; }
      try { localStorage.setItem("srm-prof-" + S.user.id, JSON.stringify(p)); } catch (e) {}
      return p;
    }).catch(function () { prof = null; try { var cp = JSON.parse(localStorage.getItem("srm-prof-" + S.user.id) || "null"); if (cp) return cp; } catch (e) {} return { name: (S.user.email || "").split("@")[0], role: "engineer", active: true, offline: true }; });
    return prof;
  }
  var USER = {
    id: function () { return Promise.resolve(S.user.id); },
    me: function () { return profile().then(function (p) { window.__srmOffice = p.role === "owner" || p.role === "site_incharge" || p.role === "finance"; window.__srmRole = p.role; return { id: S.user.id, name: p.name || (S.user.email || "").split("@")[0], isOwner: p.role === "owner", canEdit: p.active !== false }; }); },
    canEdit: function () { return profile().then(function (p) { return p.active !== false; }); }
  };
  function blocked() {
    var d = document.createElement("div"); d.style.cssText = "position:fixed;inset:0;z-index:99999;background:#fff;color:#111;display:flex;align-items:center;justify-content:center;padding:24px;font:16px system-ui,sans-serif;text-align:center";
    d.innerHTML = "<div><h2>This login is not active</h2><p>Your account is not switched on for Service Report Desk. Ask the owner to activate it, then sign in again.</p><button id='srmOut' style='padding:10px 18px;font-size:15px'>Sign out</button></div>";
    (document.body || document.documentElement).appendChild(d); d.querySelector("#srmOut").onclick = signOut;
  }
  function signOut() {
    var done = function () { endSession(); };
    unregisterPush().then(function () { return token().then(function (t) { return fetch(C.url + "/auth/v1/logout", { method: "POST", headers: hdr(t), body: JSON.stringify({ refresh_token: S.refresh_token }) }); }); }).then(done, done);
  }

  /* ---------- downloads ---------- */
  function saveFile(o) {
    var d = o.data, b = d instanceof Blob ? d : new Blob([d], { type: /\.csv$/i.test(o.filename) ? "text/csv;charset=utf-8" : "application/octet-stream" });
    var a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = o.filename; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500); return Promise.resolve();
  }

  /* ---------- AI reader (key stays on the server) ---------- */
  function toB64(b) { return new Promise(function (ok) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(",")[1] || ""); }; r.readAsDataURL(b); }); }
  function fnCall(name, body, signal) {
    return token().then(function (t) { return fetch(C.url + "/functions/v1/" + name, { method: "POST", headers: hdr(t), body: JSON.stringify(body), signal: signal }); });
  }
  function callAI(prompt, opts) {
    opts = opts || {};
    return Promise.all((opts.images || []).map(function (b) { return b instanceof Blob ? toB64(b) : Promise.resolve(String(b).replace(/^data:[^,]*,/, "")); })).then(function (imgs) {
      return fnCall("ai", { prompt: prompt, images: imgs, maxTokens: 8000 }, opts.signal);
    }).catch(function (e) { if (e && e.name === "AbortError") throw e; throw { code: "offline", message: "No internet connection. Reading photos needs the internet." }; })
      .then(function (r) {
        if (r.status === 404) throw { code: "no_ai", message: "Reading photos is not switched on for this site yet. Ask the owner to finish the AI step in the setup guide." };
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (j && j.error) { var c = j.error.code; throw { code: c === "no_key" ? "no_ai" : c, message: c === "no_key" ? (C.offline ? "Reading photos needs the internet and an AI key. Press 'AI key' at the top of the window and paste your key once." : "Reading photos is not switched on for this site yet. Ask the owner to add the AI key (setup guide).") : c === "bad_key" ? "The AI key saved on the server was not accepted. Tell the owner." : c === "rate_limited" ? "The AI service is busy. Try again in a minute." : c === "prompt_too_large" ? "Too many or too large photos. Try fewer photos." : (j.error.message || "The AI reader failed. Try again.") }; }
          if (!r.ok) throw { code: "upstream_error", message: "The AI reader failed (" + r.status + "). Try again." };
          return j;
        });
      });
  }
  function parseJSON(t) { t = String(t || "").replace(/```json|```/g, ""); var a = t.indexOf("{"), b = t.lastIndexOf("}"); if (a < 0 || b < a) throw { code: "invalid_json" }; try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { throw { code: "invalid_json" }; } }
  var AI = function (prompt, opts) { return callAI(prompt, opts).then(function (j) { if (opts && opts.onText) opts.onText({ text: j.text }); return { text: j.text }; }); };
  AI.json = function (prompt, opts) {
    if (/^You read a purchase order/.test(prompt) && window.__poParse) {
      var text = (prompt.split("\n\nDocument text:\n")[1] || ""), j = text ? window.__poParse(text) : null;
      if (j && (j.po_no || j.locations.length)) return Promise.resolve(j);
      if (!C.ai) return Promise.resolve(j || { unsure: ["This order could not be read automatically. It may be a scanned picture: type the contract by hand."] });
      return callAI(prompt, opts).then(function (r) { return parseJSON(r.text); }, function () { return j || { unsure: ["This order could not be read automatically. Type the contract by hand."] }; });
    }
    return callAI(prompt, opts).then(function (r) { return parseJSON(r.text); });
  };
  AI.limits = function () { return Promise.resolve({ images: C.ai ? { maxCount: 5 } : false }); };

  /* ---------- push notifications ---------- */
  function b64u(s) { s = (s + "====".slice(s.length % 4)).replace(/-/g, "+").replace(/_/g, "/"); var r = atob(s), a = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; }
  function pushOK() { return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && !!C.vapidPublic; }
  function iosNotInstalled() { return /iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator.standalone || (window.matchMedia && matchMedia("(display-mode: standalone)").matches)); }
  function swReg() { return navigator.serviceWorker.register("sw.js").then(function () { return navigator.serviceWorker.ready; }); }
  function subscribePush(ask) {
    return swReg().then(function (reg) {
      return (ask ? Notification.requestPermission() : Promise.resolve(Notification.permission)).then(function (p) {
        if (p !== "granted") throw { code: "denied" };
        return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(C.vapidPublic) }); });
      });
    }).then(function (sub) {
      var j = sub.toJSON();
      return rest("POST", "rpc/register_push", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_ua: navigator.userAgent.slice(0, 200) }).then(function (r) { if (!r.ok) return fail(r, "register"); });
    });
  }
  function unregisterPush() {
    if (!("serviceWorker" in navigator)) return Promise.resolve();
    return navigator.serviceWorker.getRegistration().then(function (reg) { return reg && reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return; var ep = sub.endpoint;
      return rest("POST", "rpc/unregister_push", { p_endpoint: ep }).then(function () { return sub.unsubscribe(); });
    }).catch(function () {});
  }
  window.__srmNotify = function (who, title, body, url, uid) {
    if ((!who && !uid) || !C.vapidPublic) return Promise.resolve({ skipped: true });
    return fnCall("notify", { who: who || "", uid: uid || "", title: title, body: body, url: url || "app.html#visits" }).then(function (r) { return r.json().catch(function () { return {}; }); }).catch(function () { return { error: true }; });
  };
  var vapidP = fetch(C.url + "/auth/v1/vapid").then(function (r) { return r.json(); }).then(function (j) { if (j && j.key) C.vapidPublic = j.key; }).catch(function () {});
  window.__srmEnv = { hosted: true, embed: EMBED };
  window.__srm = { outbox: { count: function () { return obMine().then(function (a) { return a.length; }); }, flush: obFlush }, C: C, session: function () { return S; }, token: token, rest: rest, enc: enc, fail: fail, DB: DB, profile: profile, signOut: signOut, hdr: hdr };

  /* ---------- runtime ---------- */
  window.claude = { use: function (n) {
    if (n === "db") return Promise.resolve(DB);
    if (n === "user") return Promise.resolve(USER);
    if (n === "downloads") return Promise.resolve({ save: saveFile });
    if (n === "sample") return Promise.resolve(AI);
    return Promise.resolve(null);
  } };
  window.addEventListener("storage", function (e) { if (e.key === SK && !e.newValue) toLogin(); });

  /* ---------- top bar ---------- */
  function mk(tag, css, t) { var e = document.createElement(tag); if (css) e.style.cssText = css; if (t) e.textContent = t; return e; }
  function btn(t, fn) { var b = mk("button", "", t); b.className = "btn small"; b.type = "button"; b.onclick = fn; return b; }
  document.addEventListener("DOMContentLoaded", function () { vapidP.then(buildBar); });
  function buildBar() {
    document.querySelectorAll('link[href*="fonts.g"]').forEach(function (l) { l.remove(); });
    if (EMBED || C.offline) return;
    var bar = mk("div", "display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:6px 12px;font-size:12.5px;border-bottom:1px solid var(--line,#d8dce6);background:var(--surface,#f4f6fb)");
    var who = mk("span", "flex:1 1 200px"); who.id = "srmWho"; who.textContent = "Signed in as " + (S.user.email || "");
    bar.appendChild(who);
    var nb = null, hint = mk("span", "color:var(--muted,#555)");
    if (pushOK()) {
      nb = btn("🔔 Turn on notifications", function () {
        if (iosNotInstalled()) { alert("On iPhone or iPad: tap the Share button, choose 'Add to Home Screen', open Service Report Desk from your home screen, then tap this button again."); return; }
        subscribePush(true).then(function () { setN(); }, function (e) { hint.textContent = e && e.code === "denied" ? "Notifications are blocked. Allow them in the browser or phone settings for this site." : "Could not turn on notifications. Try again."; });
      });
      bar.appendChild(nb); bar.appendChild(hint);
    }
    function setN() { if (!nb) return; var g = Notification.permission === "granted"; nb.textContent = g ? "🔔 Notifications on" : "🔔 Turn on notifications"; if (g) hint.textContent = ""; }
    bar.appendChild(btn("Sign out", function () { if (confirm("Sign out of Service Report Desk on this device?")) signOut(); }));
    var host = document.getElementById("srmBarHost"); if (host) host.appendChild(bar); else document.body.insertBefore(bar, document.body.firstChild);
    profile().then(function (p) { if (p.name) who.textContent = "Signed in as " + p.name + (p.role === "owner" ? " (owner)" : ""); if (p.role === "owner") { var ad = btn("Manage logins", function () { if (document.getElementById("srmBarHost")) location.hash = "#logins"; else window.open("admin.html", "_blank"); }); bar.insertBefore(ad, bar.lastChild); } });
    if (pushOK()) { setN(); if (Notification.permission === "granted") subscribePush(false).catch(function () {}); }
    if ("serviceWorker" in navigator) swReg().catch(function () {});
  }
})();
