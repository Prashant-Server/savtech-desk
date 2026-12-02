/* Keeps the app openable with a weak or no connection, and shows push notifications. */
var CACHE = "srd-v53";
var ASSETS = ["core.js", "config.js", "link.js", "link-fo.js", "docs-x.js", "autofill-x.js", "qrcode.js", "logo.png", "horses.svg", "sites.json", "icon-192.png", "manifest.webmanifest"];
self.addEventListener("install", function (e) { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(function (c) { return Promise.all(ASSETS.map(function (a) { return c.add(a).catch(function () {}); })); })); });
self.addEventListener("activate", function (e) { e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); })); });
self.addEventListener("fetch", function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || /^\/(auth|functions)\//.test(u.pathname)) return;
  e.respondWith(fetch(e.request).then(function (r) { if (r && r.ok) { var c = r.clone(); caches.open(CACHE).then(function (ch) { ch.put(e.request, c); }); } return r; })
    .catch(function () {
      var p = u.pathname, alt = /\.html$/.test(p) ? p.replace(/\.html$/, "") : p + ".html";       // Cloudflare serves /reports for /reports.html
      return caches.match(e.request, { ignoreSearch: true }).then(function (m) { return m || caches.match(new Request(u.origin + alt), { ignoreSearch: true }); }).then(function (m) { return m || (e.request.mode === "navigate" ? caches.match(new Request(u.origin + "/app"), { ignoreSearch: true }) : undefined) || new Response("", { status: 504 }); });
    }));
});
self.addEventListener("push", function (e) {
  var d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: "Savtech Desk", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Savtech Desk", { body: d.body || "", icon: "icon-192.png", badge: "icon-192.png", data: { url: d.url || "app.html#visits" }, tag: d.tag || undefined }));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close(); var url = new URL((e.notification.data && e.notification.data.url) || "app.html#visits", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (cs) {
    for (var i = 0; i < cs.length; i++) { if (cs[i].url.indexOf("app.html") >= 0 && "focus" in cs[i]) { cs[i].navigate(url).catch(function () {}); return cs[i].focus(); } }
    return self.clients.openWindow(url);
  }));
});
