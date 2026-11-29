/* Home: role blocks, "needs your attention", charts and the team map. Reads the same data as home.html. */
(function () {
  var $ = function (i) { return document.getElementById(i); };
  function el(t, x, c) { var e = document.createElement(t); if (x != null) e.textContent = x; if (c) e.className = c; return e; }
  var css = document.createElement("style");
  css.textContent = ".att a{display:flex;gap:10px;align-items:center;padding:9px 10px;border-radius:10px;margin-bottom:6px;background:#f6f8fd;color:#18203a;text-decoration:none;cursor:pointer;border-left:4px solid #2a56b8}.att a.r{border-left-color:#d62d2d;background:#fdf1f1}.att a b{min-width:30px;font-size:18px;color:#1f3a8a}.att a.r b{color:#d62d2d}.att .ok{color:#1b9e4b;font-weight:600}" +
    ".big{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-bottom:14px}.big button{padding:22px 14px;font-size:18px;font-weight:700;border:0;border-radius:16px;background:#d62d2d;color:#fff;box-shadow:0 6px 16px rgba(214,45,45,.3);cursor:pointer}.big button.b{background:#1f3a8a;box-shadow:0 6px 16px rgba(31,58,138,.3)}" +
    ".ch{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}.ch svg{width:100%;height:auto}.ch text{font:11px system-ui,sans-serif;fill:#5a6280}.lg{font-size:12px;color:#5a6280;margin-top:4px}.lg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin:0 4px 0 10px;vertical-align:middle}#map{height:340px;border-radius:12px;background:#e9eef9}";
  document.head.appendChild(css);
  var w = document.querySelector(".w"), host = document.createElement("div"); host.id = "xhost";
  var anchor = $("k"); if (anchor) anchor.parentNode.insertBefore(host, anchor);
  var built = false, role = "", mapDone = false, L = null;
  function iso(d) { return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function open(h) { try { parent.location.hash = h; } catch (e) {} }
  function months(n) { var o = [], d = new Date(); d.setDate(1); for (var i = n - 1; i >= 0; i--) { var x = new Date(d.getFullYear(), d.getMonth() - i, 1); o.push({ k: x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0"), l: x.toLocaleString("en-IN", { month: "short" }) }); } return o; }
  function bars(title, labels, series, fmt) {
    var W = 320, H = 170, pl = 6, pb = 24, n = labels.length, max = 1; series.forEach(function (s) { s.v.forEach(function (x) { if (x > max) max = x; }); });
    var bw = (W - pl * 2) / n, g = series.length, s = "<svg viewBox='0 0 " + W + " " + H + "' role='img' aria-label='" + title + "'>";
    labels.forEach(function (lb, i) { var x0 = pl + i * bw; series.forEach(function (se, j) { var h = Math.round((H - pb - 16) * se.v[i] / max), bx = x0 + 6 + j * ((bw - 12) / g), bwid = (bw - 12) / g - 2;
      s += "<rect x='" + bx + "' y='" + (H - pb - h) + "' width='" + Math.max(3, bwid) + "' height='" + h + "' rx='3' fill='" + se.c + "'/>"; if (se.v[i]) s += "<text x='" + (bx + bwid / 2) + "' y='" + (H - pb - h - 3) + "' text-anchor='middle'>" + (fmt ? fmt(se.v[i]) : se.v[i]) + "</text>"; });
      s += "<text x='" + (x0 + bw / 2) + "' y='" + (H - 8) + "' text-anchor='middle'>" + String(lb).slice(0, 9) + "</text>"; });
    return s + "<line x1='0' x2='" + W + "' y1='" + (H - pb) + "' y2='" + (H - pb) + "' stroke='#c9d1e8'/></svg><div class='lg'>" + series.filter(function (s) { return s.n; }).map(function (s) { return "<i style='background:" + s.c + "'></i>" + s.n; }).join("") + "</div>";
  }
  function card(h, inner, id) { var c = el("div", null, "c"); if (id) c.id = id; c.appendChild(el("h3", h)); var d = el("div"); d.innerHTML = inner; c.appendChild(d); return c; }
  function loadLeaflet(cb) {
    if (window.L) return cb(window.L);
    var l = document.createElement("link"); l.rel = "stylesheet"; l.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"; document.head.appendChild(l);
    var s = document.createElement("script"); s.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"; s.onload = function () { cb(window.L); }; s.onerror = function () { cb(null); }; document.head.appendChild(s);
  }
  window.svMap = function (box, rows) {
    loadLeaflet(function (Lf) {
      if (!Lf) { box.innerHTML = "<p class='dim' style='padding:12px'>The map needs the internet. Use the cards below for each engineer's last position.</p>"; return; }
      if (!box._m) { box._m = Lf.map(box).setView([22.5, 79], 5); Lf.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "© OpenStreetMap" }).addTo(box._m); box._g = Lf.layerGroup().addTo(box._m); }
      box._g.clearLayers(); var pts = [];
      rows.forEach(function (r) { var old = Date.now() - Date.parse(r.at) > 3600000, mk = Lf.circleMarker([r.lat, r.lng], { radius: 9, color: "#fff", weight: 2, fillColor: old ? "#8a93ad" : "#d62d2d", fillOpacity: 1 }).addTo(box._g); mk.bindPopup("<b>" + String(r.name || "Engineer").replace(/</g, "&lt;") + "</b><br>" + new Date(r.at).toLocaleString("en-IN")); pts.push([r.lat, r.lng]); });
      if (pts.length) box._m.fitBounds(pts, { padding: [40, 40], maxZoom: 14 }); setTimeout(function () { box._m.invalidateSize(); }, 300);
    });
  };
  function build(DB) {
    if (built) return; built = true;
    var big = null;
    if (role === "engineer") {
      $("k").style.display = "none";
      big = el("div", null, "big"); [["📍 Check in at site", "#checkin", ""], ["📅 My visits", "#myvisits", "b"], ["📝 New service report", "#newreport", "b"]].forEach(function (a) { var b = el("button", a[0], a[2]); b.onclick = function () { open(a[1]); }; big.appendChild(b); }); host.appendChild(big);
    }
    var att = card("Needs your attention", "<div class='att' id='attL'></div>", "attC"); host.appendChild(att);
    if (role !== "engineer") { var ch = card("Last 6 months", "<div class='ch' id='chs'></div>", "chC"); host.appendChild(ch); host.appendChild(card("Where the team is", "<div id='map'></div><p class='dim' style='margin:6px 0 0'>Red = seen in the last hour. Grey = older.</p>", "mapC")); }
  }
  function row(n, text, h, red) { var a = el("a", null, red ? "r" : ""); a.appendChild(el("b", n)); a.appendChild(el("span", text)); a.onclick = function () { open(h); }; return a; }
  function draw(DB, me) {
    role = me.role; build(DB); var today = iso(new Date()), isOwn = role === "owner" || role === "finance", off = role !== "engineer";
    var L = $("attL"); if (!L) return; L.textContent = ""; var items = [];
    var vs = off ? (DB.fo_visits || []).filter(function (v) { return v.status === "Scheduled" || v.status === "In Progress"; }) : (DB.visits || []).filter(function (v) { return v.status === "Planned" && String(v.who || "").toLowerCase() === String(me.name || "").toLowerCase(); });
    var late = vs.filter(function (v) { return (v.visitDate || v.date) && (v.visitDate || v.date) < today; }); if (late.length) items.push([late.length, "overdue visit(s)", off ? "#visits" : "#myvisits", 1]);
    if (off) { var un = (DB.fo_visits || []).filter(function (v) { return !v.engineerId && v.status === "Scheduled"; }).length; if (un) items.push([un, "visit(s) with no engineer assigned", "#visits", 1]); }
    var tl = (DB.tasks || []).filter(function (t) { return t.status === "Open" && t.due && t.due < today && (off || String(t.who || "").toLowerCase() === String(me.name || "").toLowerCase()); }).length; if (tl) items.push([tl, "overdue task(s)", "#tasks", 1]);
    if (isOwn) {
      var dq = (DB.fo_quotations || []).filter(function (q) { return q.status === "draft"; }).length; if (dq) items.push([dq, "report(s) with a draft quotation to check and send", "#quotes", 0]);
      var pay = DB.fo_payments || [], late15 = (DB.fo_invoices || []).filter(function (i) { if (i.status === "paid" || !i.invoiceDate) return false; var rec = pay.filter(function (p) { return p.invoiceId === i.id; }).reduce(function (a, p) { return a + Number(p.amount || 0) + Number(p.tds || 0); }, 0); return (Date.parse(today) - Date.parse(String(i.invoiceDate).slice(0, 10))) / 864e5 >= 15 && Number(i.grandTotal || i.totalWithGst || 0) - rec > 0; }).length;
      if (late15) items.push([late15, "invoice(s) unpaid for 15+ days", "#invoices", 1]);
    }
    if (off) {
      var st = {}; (DB.moves || []).forEach(function (x) { if (!x.name) return; var k = x.name.toLowerCase(), s = st[k] = st[k] || { q: 0, m: 0 }, q = Number(x.qty) || 0; if (["In", "BackGood", "Repaired"].indexOf(x.type) >= 0) s.q += q; if (x.type === "Out") s.q -= q; });
      (DB.store || []).forEach(function (x) { if (x.name) { var s = st[x.name.toLowerCase()] = st[x.name.toLowerCase()] || { q: 0, m: 0 }; s.m = Number(x.min) || 0; } });
      var low = Object.keys(st).filter(function (k) { return st[k].m > 0 && st[k].q < st[k].m; }).length; if (low) items.push([low, "spare(s) below minimum stock", "#store", 1]);
      var in30 = Date.now() + 30 * 864e5, ends = (DB.fo_contracts || []).concat(DB.fo_purchaseOrders || []).filter(function (c) { var e = Date.parse(c.endDate || c.validTo); return e && e < in30 && e > Date.now() - 30 * 864e5; }).length; if (ends) items.push([ends, "contract(s) / order(s) ending within 30 days", "#contracts", 0]);
    }
    if (!items.length) L.appendChild(el("div", "✔ Nothing is waiting. All clear.", "ok")); items.forEach(function (i) { L.appendChild(row(i[0], i[1], i[2], i[3])); });
    var chs = $("chs"); if (chs) {
      var ms = months(6), lab = ms.map(function (m) { return m.l; }), cnt = function (a, f) { return ms.map(function (m) { return a.filter(function (x) { return String(f(x) || "").slice(0, 7) === m.k; }).length; }); };
      var html = "<div>" + "<b>Visits per month</b>" + bars("Visits per month", lab, [{ v: cnt((DB.fo_visits || []).filter(function (v) { return v.status !== "Cancelled"; }), function (v) { return v.visitDate; }), c: "#2a56b8", n: "Planned" }, { v: cnt((DB.fo_visits || []).filter(function (v) { return v.status === "Completed"; }), function (v) { return v.visitDate; }), c: "#1b9e4b", n: "Completed" }]) + "</div>";
      var mk = months(1)[0].k, per = {}; (DB.reports || []).forEach(function (r) { if (r && r.m && !r.example && String(r.m.date || "").slice(0, 7) === mk) { var n = ((r.team || [])[0] || {}).name || "(none)"; per[n] = (per[n] || 0) + 1; } });
      var names = Object.keys(per).sort(function (a, b) { return per[b] - per[a]; }).slice(0, 6); html += "<div><b>Reports this month, by engineer</b>" + (names.length ? bars("Reports by engineer", names, [{ v: names.map(function (n) { return per[n]; }), c: "#d62d2d" }]) : "<p class='dim'>No reports yet this month.</p>") + "</div>";
      if (isOwn) { var inv = DB.fo_invoices || [], pys = DB.fo_payments || []; var sm = function (a, f, d) { return ms.map(function (m) { return Math.round(a.filter(function (x) { return String(d(x) || "").slice(0, 7) === m.k; }).reduce(function (s, x) { return s + Number(f(x) || 0); }, 0) / 1000); }); };
        html += "<div><b>Invoiced and received (₹ thousand)</b>" + bars("Money", lab, [{ v: sm(inv, function (i) { return i.grandTotal || i.totalWithGst; }, function (i) { return i.invoiceDate; }), c: "#2a56b8", n: "Invoiced" }, { v: sm(pys, function (p) { return Number(p.amount || 0) + Number(p.tds || 0); }, function (p) { return p.date || p.paymentDate; }), c: "#1b9e4b", n: "Received" }]) + "</div>"; }
      chs.innerHTML = html;
    }
    var mp = $("map"); if (mp && (DB.loc || []).length) window.svMap(mp, (DB.loc || []).filter(function (r) { return r.lat != null; })); else if (mp && !mapDone) { mapDone = true; mp.innerHTML = "<p class='dim' style='padding:14px'>No engineer has shared a location yet.</p>"; }
  }
  window.__homeExtras = draw;
})();
