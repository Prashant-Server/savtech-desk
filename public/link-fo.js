/* Links Field Ops to the rest of the app:
   - spare lists in the report form include every spare from the Price Desk (names only; the server sends prices to owner, site in-charge and finance only)
   - in a quotation, spares get their latest Price Desk price filled in (only when the server sent a price), and a spare can be added straight from the Price Desk
   - site / location fields suggest the sites already known to Service Reports, and fill in the officer's contact details */
(function () {
  "use strict";
  if (!window.__srm) return;
  var spares = [], byName = {}, sites = [];
  function norm(x) { return String(x || "").trim().toLowerCase().replace(/\s+/g, " "); }
  function money(n) { return "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 }); }

  /* 1. spare suggestions in the report form */
  function extendSpareLists() {
    try {
      if (typeof SPARES_BY_TYPE === "undefined") return;
      var types = Object.keys(SPARES_BY_TYPE);
      spares.forEach(function (s) {
        var hay = norm([s.category, s.fits, s.name].join(" ")), hit = types.filter(function (t) { var k = norm(t); return hay.indexOf(k) >= 0 || (norm(s.category) && k.indexOf(norm(s.category)) >= 0); });
        (hit.length ? hit : types).forEach(function (t) { var a = SPARES_BY_TYPE[t]; if (!a.some(function (x) { return norm(x) === norm(s.name); })) a.push(s.name); });
      });
    } catch (e) {}
  }
  function loadSpares() {
    window.__srm.rest("GET", "spares").then(function (r) { return r.ok ? r.json() : []; }).then(function (a) {
      spares = a || []; byName = {}; spares.forEach(function (s) { byName[norm(s.name)] = s; }); extendSpareLists();
    }).catch(function () {});
  }

  /* 2. quotation: prices from the Price Desk (office roles only: others never receive a price) */
  function priceOf(desc) {
    var k = norm(desc), s = byName[k]; if (s) return s;
    for (var i = 0; i < spares.length; i++) { var n = norm(spares[i].name); if (n && (k.indexOf(n) === 0 || n.indexOf(k) === 0) && k.length > 3) return spares[i]; }
    return null;
  }
  function hasPrices() { return spares.some(function (s) { return s.price != null; }); }
  function patchQuotation() {
    if (typeof window.renderQItems !== "function" || window.renderQItems.__pd) return;
    var orig = window.renderQItems;
    window.renderQItems = function () {
      try {
        if (hasPrices() && typeof _qItems !== "undefined") _qItems.forEach(function (it) {
          if (it.unitPrice !== "" && it.unitPrice != null && Number(it.unitPrice) !== 0) return;
          var s = priceOf(it.description); if (s && s.price != null) { it.unitPrice = s.price; it.amount = Number(it.qty || 0) * Number(s.price); it.pdFilled = true; }
        });
      } catch (e) {}
      orig.apply(this, arguments);
      try { addBar(); } catch (e) {}
    };
    window.renderQItems.__pd = true;
  }
  function addBar() {
    var wrap = document.getElementById("q-items-wrap"); if (!wrap || !hasPrices() || document.getElementById("pdBar")) return;
    var bar = document.createElement("div"); bar.id = "pdBar"; bar.style.cssText = "display:flex;gap:8px;align-items:center;margin:0 0 8px;flex-wrap:wrap";
    bar.innerHTML = '<input id="pdIn" list="pdList" placeholder="Add a spare from the Price Desk" style="min-width:260px;flex:1"><button class="btn btn-s btn-sm" type="button" id="pdAdd">+ Add with latest price</button><span style="font-size:11px;color:var(--fg3)">Prices already filled in come from the Price Desk (ex-GST). You can change any of them.</span>' +
      "<datalist id=\"pdList\">" + spares.filter(function (s) { return s.price != null; }).map(function (s) { return '<option value="' + s.name.replace(/"/g, "&quot;") + '">' + money(s.price) + (s.location ? " · " + s.location.replace(/</g, "") : "") + "</option>"; }).join("") + "</datalist>";
    wrap.parentNode.insertBefore(bar, wrap);
    document.getElementById("pdAdd").onclick = function () {
      var s = byName[norm(document.getElementById("pdIn").value)]; if (!s || s.price == null) return;
      var row = { id: uid(), modelNo: "", description: s.name, tankNo: "", qty: 1, unit: "Nos", unitPrice: s.price, amount: s.price };
      if (_qItems.length === 1 && !_qItems[0].description) _qItems[0] = row; else _qItems.push(row);
      document.getElementById("pdBar").remove(); window.renderQItems();
    };
  }

  /* 3. sites known to Service Reports */
  function watchSites() {
    if (!window.claude || !window.claude.use) return;
    window.claude.use("db").then(function (db) {
      db.collection("sites").onSnapshot(function (snap) { sites = snap.docs.map(function (d) { return d.data(); }).filter(function (s) { return s && s.location; }); fillList(); }, function () {});
    });
  }
  var base = [];
  fetch("sites.json").then(function (r) { return r.ok ? r.json() : []; }).then(function (a) { base = a || []; fillList(); }).catch(function () {});
  function allSites() { var seen = {}, out = []; sites.concat(base).forEach(function (s) { var k = norm(s.location); if (k && !seen[k]) { seen[k] = 1; out.push(s); } }); return out; }
  function fillPick() {
    var sel = document.getElementById("pdPick"), cs = document.getElementById("v-cust"), inp = document.getElementById("v-loc"); if (!sel || !inp) return;
    var want = cs ? cs.value : "", cur = inp.value;
    sel.innerHTML = "";
    var o0 = document.createElement("option"); o0.value = ""; o0.textContent = "— Choose " + (want || "") + " location (" + allSites().filter(function (s) { return !want || !s.client || s.client === want; }).length + ") —"; sel.appendChild(o0);
    allSites().filter(function (s) { return !want || !s.client || s.client === want; }).sort(function (a, b) { return String(a.location).localeCompare(String(b.location)); }).forEach(function (s) { var o = document.createElement("option"); o.value = s.location; o.textContent = s.location; if (norm(s.location) === norm(cur)) o.selected = true; sel.appendChild(o); });
  }
  function fillList() {
    fillPick();
    var dl = document.getElementById("pdSites"); if (!dl) { dl = document.createElement("datalist"); dl.id = "pdSites"; document.body.appendChild(dl); }
    var cs = document.getElementById("v-cust") || document.getElementById("q-cust"), want = cs ? cs.value : "";
    dl.innerHTML = allSites().filter(function (s) { return !want || !s.client || s.client === want; }).map(function (s) { return '<option value="' + String(s.location).replace(/"/g, "&quot;") + '">' + String(s.client || "").replace(/</g, "") + "</option>"; }).join("");
  }
  function siteFor(v) { var k = norm(v); return allSites().filter(function (s) { return norm(s.location) === k; })[0]; }
  function hookInputs() {
    ["v-loc", "q-site"].forEach(function (id) {
      var el = document.getElementById(id); if (!el || el.dataset.pd) return; el.dataset.pd = "1"; el.setAttribute("list", "pdSites");
      var cs0 = document.getElementById(id === "q-site" ? "q-cust" : "v-cust"); if (cs0 && !cs0.dataset.pd) { cs0.dataset.pd = "1"; cs0.addEventListener("change", fillList); }
      el.placeholder = "or type a new location";
      if (id === "v-loc" && !document.getElementById("pdPick")) {
        var sel = document.createElement("select"); sel.id = "pdPick"; sel.style.cssText = "width:100%;margin-bottom:6px";
        sel.onchange = function () { if (!sel.value) return; el.value = sel.value; el.dispatchEvent(new Event("change")); };
        el.parentNode.insertBefore(sel, el);
      }
      fillList();
      el.addEventListener("change", function () {
        var s = siteFor(el.value); if (!s) return;
        var set = function (i, v) { var e = document.getElementById(i); if (e && v && !String(e.value || "").trim()) e.value = v; };
        if (id === "q-site") { set("q-contact", s.attn); set("q-designation", s.desig); set("q-cphone", s.mob); set("q-cemail", s.email); }
        var c = document.getElementById(id === "q-site" ? "q-cust" : "v-cust");
        if (c && s.client && c.tagName === "SELECT") Array.prototype.forEach.call(c.options, function (o) { if (norm(o.value) === norm(s.client)) c.value = o.value; });
        if (c) c.dispatchEvent(new Event("change"));
      });
    });
  }
  document.addEventListener("DOMContentLoaded", function () {
    loadSpares(); setInterval(loadSpares, 60000); watchSites();
    var t = setInterval(function () { patchQuotation(); }, 500); setTimeout(function () { clearInterval(t); }, 15000);
    new MutationObserver(hookInputs).observe(document.body, { childList: true, subtree: true });
  });
})();

/* Create report from a visit -> the new Service Report form, not the old Field Ops one */
window.addEventListener("load", function () {
  var old = window.openAddReport;
  window.openAddReport = function (visitId) {
    try {
      var db = rDB(), v = (db.visits || []).find(function (x) { return x.id === visitId; });
      if (v && parent && typeof parent.startReport === "function") {
        var u = (db.users || []).find(function (e) { return e.id === v.engineerId; });
        try { CM(); } catch (e) {}
        parent.startReport({ site: v.location || "", date: v.visitDate || "", eng: (u && u.name) || (typeof CU !== "undefined" && CU.role === "engineer" ? CU.name : ""), contract: v.contractType || "AMC", client: v.customer || "" });
        return;
      }
    } catch (e) {}
    if (old) old.apply(this, arguments);
  };
});

/* WhatsApp: opens WhatsApp with a ready message (document no., site, amount) to the customer's number; attach the PDF from Export */
function waShare(kind, id) {
  var db = rDB(), d = (kind === "q" ? db.quotations : db.invoices).find(function (x) { return x.id === id; }); if (!d) return;
  var no = kind === "q" ? d.quotNo : d.invoiceNo, tot = Number(d.totalWithGst || d.grandTotal || 0), ph = String(d.clientPhone || "").replace(/\D/g, "");
  if (ph.length === 10) ph = "91" + ph;
  var msg = "Dear " + (d.contactPerson || "Sir/Madam") + ",\n" + (kind === "q" ? "Please find our quotation " : "Please find our invoice ") + no + (d.site ? " for " + d.site : "") + (tot ? " (Rs. " + Math.round(tot).toLocaleString("en-IN") + " incl. GST)" : "") + ".\nRegards,\nSavtech Engineering";
  window.open("https://wa.me/" + ph + "?text=" + encodeURIComponent(msg), "_blank");
}
