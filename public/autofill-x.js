/* Auto-fill for the Quotation, Tax Invoice and Delivery Challan forms.
   - The next document number (continues your own series, or starts QT/INV/DC + financial year)
   - Customer and site details from earlier documents and from the site list (GSTIN, PAN, vendor code, officer, phone, email, payment terms)
   - Place of supply from the GSTIN state code, due date from the customer's usual credit days
   - Challan: vehicle, transporter, driver and LR suggestions; picking a known vehicle fills the rest
   - "Copy items from an earlier document" for repeat orders
   Only empty boxes are filled. Anything you type is never overwritten. Filled boxes get a green mark. */
(function () {
  var STATES = { "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman & Nicobar", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh" };
  var $ = function (i) { return document.getElementById(i); }, norm = function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, ""); };
  var KIND = {
    q: { coll: "quotations", numF: "quotNo", dateF: "quotDate", no: "q-no", short: "QT", f: { cust: "q-cust", site: "q-site", contact: "q-contact", desig: "q-designation", phone: "q-cphone", email: "q-cemail", gstin: "q-cgstin", vcode: "q-vcode" } },
    i: { coll: "invoices", numF: "invoiceNo", dateF: "invoiceDate", no: "inv-no", short: "INV", f: { cust: "inv-cust", site: "inv-site", contact: "inv-contact", desig: "inv-desig", phone: "inv-cphone", email: "inv-cemail", gstin: "inv-cgstin", pan: "inv-cpan", vcode: "inv-vcode" } },
    c: { coll: "challans", numF: "challanNo", dateF: "challanDate", no: "dc-no", short: "DC", f: { cust: "dc-cust", site: "dc-site", contact: "dc-contact", desig: "dc-desig", phone: "dc-phone", gstin: "dc-cgstin", vcode: "dc-vcode" } }
  };
  var DOCF = { contact: "contactPerson", desig: "designation", phone: "clientPhone", email: "clientEmail", gstin: "clientGstin", pan: "clientPan", vcode: "vendorCode" };
  var base = []; fetch("sites.json").then(function (r) { return r.ok ? r.json() : []; }).then(function (a) { base = a || []; }).catch(function () {});

  function db() { try { return rDB(); } catch (e) { return { quotations: [], invoices: [], challans: [], settings: {} }; } }
  function fy(d) { d = d || new Date(); var y = d.getFullYear(), s = d.getMonth() >= 3 ? y : y - 1; return s + "-" + String(s + 1).slice(2); }

  /* next number in the same series as the last real document, else SHORT/FY/001 */
  function nextNo(kind) {
    var K = KIND[kind], list = (db()[K.coll] || []).map(function (x) { return String(x[K.numF] || ""); }).filter(function (n) { return n && !/^DRAFT/i.test(n); });
    for (var i = list.length - 1; i >= 0; i--) {
      var m = list[i].match(/^(.*?)(\d+)(\D*)$/); if (!m) continue;
      var n = String(Number(m[2]) + 1); while (n.length < m[2].length) n = "0" + n;
      var cand = m[1] + n + m[3]; if (list.indexOf(cand) < 0) return cand;
    }
    var c = K.short + "/" + fy() + "/001", k = 1; while (list.indexOf(c) >= 0) { k++; c = K.short + "/" + fy() + "/" + String(k).padStart(3, "0"); } return c;
  }

  /* what we already know about a customer or a site */
  function latest(kind, test) {
    var K = KIND[kind], a = (db()[K.coll] || []).slice().reverse(); for (var i = 0; i < a.length; i++) if (test(a[i])) return a[i]; return null;
  }
  function known(custName, siteName) {
    var out = {}, D = db(), ck = norm(custName), sk = norm(siteName);
    function eat(d) { if (!d) return; Object.keys(DOCF).forEach(function (k) { if (!out[k] && d[DOCF[k]]) out[k] = d[DOCF[k]]; }); if (!out.pay && d.paymentTerms) out.pay = d.paymentTerms; if (!out.del && d.deliveryTime) out.del = d.deliveryTime; }
    if (sk) { ["quotations", "invoices", "challans"].forEach(function (c) { (D[c] || []).slice().reverse().forEach(function (d) { if (norm(d.site) === sk) eat(d); }); }); var s = base.filter(function (x) { return norm(x.location) === sk; })[0]; if (s) { out.contact = out.contact || s.attn; out.desig = out.desig || s.desig; out.phone = out.phone || s.mob; out.email = out.email || s.email; out.client = s.client; } }
    if (ck) ["quotations", "invoices", "challans"].forEach(function (c) { (D[c] || []).slice().reverse().forEach(function (d) { if (norm(d.customer) === ck) { var keep = { contact: out.contact, desig: out.desig, phone: out.phone, email: out.email }; eat(d); Object.keys(keep).forEach(function (k) { if (keep[k]) out[k] = keep[k]; }); } }); });
    return out;
  }
  function creditDays(custName) {
    var inv = latest("i", function (x) { return norm(x.customer) === norm(custName) && x.invoiceDate && x.dueDate; });
    if (inv) { var d = Math.round((new Date(inv.dueDate) - new Date(inv.invoiceDate)) / 864e5); if (d > 0 && d < 400) return d; }
    var q = latest("q", function (x) { return norm(x.customer) === norm(custName) && /(\d+)\s*day/i.test(x.paymentTerms || ""); });
    if (q) return Number((q.paymentTerms.match(/(\d+)\s*day/i) || [])[1]) || 30; return 30;
  }

  /* writing into a box without ever overwriting the person's own typing */
  function put(id, val, force) {
    var el = $(id); if (!el || val == null || val === "") return false;
    var empty = !String(el.value || "").trim(), mine = el.dataset.auto === "1";
    if (!(empty || (mine && force))) return false;
    if (el.tagName === "SELECT") { var ok = false; Array.prototype.forEach.call(el.options, function (o) { if (o.value === val || o.text === val) { el.value = o.value; ok = true; } }); if (!ok) return false; } else el.value = val;
    el.dataset.auto = "1"; el.style.boxShadow = "inset 3px 0 0 #1b9e4b"; el.title = "Filled automatically. Change it if it is not right."; return true;
  }
  function watchUser(root) { root.addEventListener("input", function (e) { if (e.isTrusted && e.target && e.target.dataset) { delete e.target.dataset.auto; e.target.style.boxShadow = ""; } }, true); }

  function fillParty(kind, force) {
    var F = KIND[kind].f, cust = $(F.cust) && $(F.cust).value, site = $(F.site) && $(F.site).value, k = known(cust, site);
    Object.keys(DOCF).forEach(function (f) { if (F[f]) put(F[f], k[f], force); });
    if (kind === "q") { put("q-pay", k.pay, force); put("q-del", k.del, force && false); }
    if (kind === "i") { put("inv-pay", k.pay, force); var g = $("inv-cgstin") && $("inv-cgstin").value.trim(); if (g) fillPlace(g); if ($("inv-due")) dueFromDate(); }
    if (kind === "c" && $("dc-ref") && !$("dc-ref").value) { var q = latest("q", function (x) { return norm(x.customer) === norm(cust) && x.orderNo && x.orderReceived; }); if (q) put("dc-ref", q.orderNo); }
    if (k.client && F.cust && $(F.cust) && $(F.cust).tagName === "SELECT" && !$(F.cust).dataset.userset) {   // site tells the customer (IOCL / BPCL / HPCL)
      Array.prototype.forEach.call($(F.cust).options, function (o) { if (norm(o.value) === norm(k.client)) $(F.cust).value = o.value; });
    }
  }
  function fillPlace(g) { var c = String(g || "").trim().slice(0, 2), st = STATES[c]; if (st) put("inv-place", st + " (" + c + ")", true); }
  function dueFromDate() {
    var d = $("inv-date") && $("inv-date").value, due = $("inv-due"); if (!d || !due) return;
    if (due.dataset.auto !== "1") return;                                       // the person set it, or it is an existing invoice: leave it
    var n = creditDays($("inv-cust") && $("inv-cust").value), x = new Date(d); x.setDate(x.getDate() + n); due.value = x.toISOString().slice(0, 10); due.dataset.auto = "1"; due.dataset.afseen = "1"; due.style.boxShadow = "inset 3px 0 0 #1b9e4b"; due.title = "Invoice date + " + n + " days (this customer's usual credit period)";
  }

  /* challan: suggestions from earlier challans */
  function challanHelpers() {
    var ch = (db().challans || []).slice().reverse(), seen = {};
    function list(field) { var o = [], s = {}; ch.forEach(function (c) { var v = String(c[field] || "").trim(); if (v && !s[v.toLowerCase()]) { s[v.toLowerCase()] = 1; o.push(v); } }); return o; }
    [["dc-vehicle", "vehicleNo", "afVeh"], ["dc-transporter", "transporter", "afTr"], ["dc-driver", "driverName", "afDr"]].forEach(function (x) {
      var el = $(x[0]); if (!el) return; var dl = $(x[2]) || document.createElement("datalist"); dl.id = x[2]; dl.innerHTML = list(x[1]).map(function (v) { return '<option value="' + String(v).replace(/"/g, "&quot;") + '">'; }).join(""); if (!dl.parentNode) document.body.appendChild(dl); el.setAttribute("list", x[2]);
    });
    var v = $("dc-vehicle"); if (v && !v.dataset.afh) { v.dataset.afh = "1"; v.addEventListener("change", function () { var m = ch.filter(function (c) { return norm(c.vehicleNo) === norm(v.value); })[0]; if (!m) return; put("dc-transporter", m.transporter); put("dc-driver", m.driverName); put("dc-tmode", m.transportMode); }); }
    if (!$("dc-vehicle").value && ch[0] && !$("dc-linked").value) { /* a fresh challan: offer the last vehicle without forcing it */ var last = ch[0]; $("dc-vehicle").placeholder = last.vehicleNo ? "last used: " + last.vehicleNo : ""; }
    var lk = $("dc-linked") && $("dc-linked").value; if (lk) { var q = db().quotations.filter(function (x) { return x.id === lk; })[0]; if (q && q.orderReceived && $("dc-purpose")) $("dc-purpose").value = "For Sale"; }
  }

  /* copy items from an earlier document of the same customer */
  function itemOf(it, kind) {
    var q = Number(it.qty || 1), p = Number(it.unitPrice || 0), a = it.amount != null && Number(it.amount) ? Number(it.amount) : q * p;
    if (kind === "q") return { id: uid(), modelNo: it.modelNo || "", description: it.description || "", tankNo: it.tankNo || "", qty: q, unit: it.unit || "Nos", unitPrice: p || "", amount: a };
    if (kind === "c") return { id: uid(), description: it.description || "", hsn: it.hsn || "8481", qty: q, unit: it.unit || "Nos" };
    var gr = Number(it.gstRate || 18), ga = a * gr / 100; return { id: uid(), description: it.description || "", hsn: it.hsn || "8481", qty: q, unitPrice: p || "", amount: a, gstRate: gr, gstAmount: ga, totalWithGst: a + ga };
  }
  function copyBox(kind) {
    var F = KIND[kind].f, wrap = $({ q: "q-items-wrap", i: "inv-items-wrap", c: "dc-items-wrap" }[kind]); if (!wrap || $("afCopy" + kind)) return;
    var box = document.createElement("div"); box.id = "afCopy" + kind; box.style.cssText = "margin:0 0 8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px";
    box.innerHTML = "<span style='color:#5b6685'>↻ Copy items from an earlier document:</span><select style='max-width:340px'></select>"; wrap.parentNode.insertBefore(box, wrap);
    var sel = box.querySelector("select");
    function fill() {
      var cust = $(F.cust) && $(F.cust).value, D = db(), ck = norm(cust), opts = [];
      [["quotations", "Quotation", "quotNo"], ["invoices", "Invoice", "invoiceNo"], ["challans", "Challan", "challanNo"]].forEach(function (s) { (D[s[0]] || []).slice().reverse().forEach(function (d) { if ((!ck || norm(d.customer) === ck) && (d.items || []).length) opts.push([s[0] + ":" + d.id, s[1] + " " + (d[s[2]] || "") + " · " + d.items.length + " item" + (d.items.length > 1 ? "s" : "") + (d.site ? " · " + d.site : "")]); }); });
      sel.innerHTML = "<option value=''>" + (opts.length ? "— choose —" : "— nothing yet for this customer —") + "</option>" + opts.slice(0, 25).map(function (o) { return "<option value='" + o[0] + "'>" + o[1].replace(/</g, "") + "</option>"; }).join("");
    }
    fill(); var cs = $(F.cust); if (cs && !cs.dataset.afc) { cs.dataset.afc = "1"; cs.addEventListener("change", fill); cs.addEventListener("blur", fill); }
    sel.onchange = function () {
      if (!sel.value) return; var p = sel.value.split(":"), d = (db()[p[0]] || []).filter(function (x) { return x.id === p[1]; })[0]; if (!d) return;
      var items = (d.items || []).map(function (it) { return itemOf(it, kind); });
      if (kind === "q") { window._qItems = items; if (typeof _qItems !== "undefined") _qItems = items; renderQItems(); }
      else if (kind === "i") { window._invItems = items; renderInvItems(); }
      else { _dcItems = items; renderDcItems(); }
      sel.value = "";
    };
  }

  function setup(kind) {
    var K = KIND[kind], no = $(K.no); if (!no || no.dataset.af) return; no.dataset.af = "1";
    var fresh = !String(no.value || "").trim(); if (kind === "i" && fresh && $("inv-due")) $("inv-due").dataset.auto = "1";
    if (!String(no.value || "").trim()) put(K.no, nextNo(kind));
    if (fresh) ["q-pay", "inv-pay"].forEach(function (i) { var e = $(i); if (e && /^30 days from invoice date$/i.test(e.value)) e.dataset.auto = "1"; });
    var dt = $({ q: "q-date", i: "inv-date", c: "dc-date" }[kind]); if (dt && !dt.value) dt.value = new Date().toISOString().slice(0, 10);
    var root = no.closest(".modal") || document.body; watchUser(root);
    var F = K.f, cs = $(F.cust), st = $(F.site);
    if (cs && !cs.dataset.afp) { cs.dataset.afp = "1"; cs.addEventListener("change", function (e) { if (e.isTrusted) cs.dataset.userset = "1"; fillParty(kind, true); }); cs.addEventListener("blur", function () { fillParty(kind, true); }); }
    if (st && !st.dataset.afp) { st.dataset.afp = "1"; ["change", "blur"].forEach(function (ev) { st.addEventListener(ev, function () { fillParty(kind, true); }); }); }
    var g = $(F.gstin); if (g && kind === "i" && !g.dataset.afp) { g.dataset.afp = "1"; ["change", "blur", "input"].forEach(function (ev) { g.addEventListener(ev, function () { fillPlace(g.value); }); }); }
    if (kind === "i") { var d = $("inv-date"); if (d && !d.dataset.afp) { d.dataset.afp = "1"; d.addEventListener("change", dueFromDate); } }
    fillParty(kind, false); if (kind === "i") { dueFromDate(); } if (kind === "c") challanHelpers(); copyBox(kind);
    if (kind === "c") setTimeout(challanHelpers, 600);
  }

  var tm; function scan() { clearTimeout(tm); tm = setTimeout(function () { try { if ($("q-no")) setup("q"); if ($("inv-no")) setup("i"); if ($("dc-no")) setup("c"); } catch (e) { console.error(e); } }, 60); }
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });

  /* a draft quotation gets its proper number when it is marked as sent */
  window.addEventListener("load", function () {
    var old = window.qStep; if (typeof old !== "function") return;
    window.qStep = function (id, st) {
      try { if (st === "submitted") { var d = rDB(), q = d.quotations.filter(function (x) { return x.id === id; })[0]; if (q && /^DRAFT/i.test(q.quotNo || "")) { q.quotNo = nextNo("q"); sDB(d); } } } catch (e) {}
      return old.apply(this, arguments);
    };
  });
  window.__autofillX = { nextNo: nextNo, known: known };
})();
