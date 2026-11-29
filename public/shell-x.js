/* Shell extras: search, quick-add button, dark mode, help tips, background preload. Loaded by app.html after the shell script. */
(function () {
  var S = window.__shell; if (!S) return;
  var el = function (t, x, c) { var e = document.createElement(t); if (x != null) e.textContent = x; if (c) e.className = c; return e; };
  var css = el("style"); css.textContent =
    "#srch{padding:6px 10px 2px;position:relative}#srch input{width:100%;padding:9px 10px;border:1px solid #c9d1e8;border-radius:10px;font-size:14px;background:#f6f8fd}#sres{position:absolute;left:10px;right:10px;top:46px;background:#fff;border:1px solid #c9d1e8;border-radius:10px;box-shadow:0 10px 26px rgba(0,0,0,.2);z-index:50;max-height:60vh;overflow:auto;display:none}" +
    "#sres a{display:block;margin:0;border-radius:0;padding:8px 12px;color:#18203a;border-bottom:1px solid #eef1f8;font-size:13.5px}#sres a small{display:block;color:#5a6280}#sres a:hover{background:#eef2fb}" +
    "#fab{position:fixed;right:16px;bottom:16px;z-index:9990}#fab>button{width:56px;height:56px;border-radius:50%;border:0;background:#d62d2d;color:#fff;font-size:30px;box-shadow:0 6px 18px rgba(214,45,45,.4);cursor:pointer}#fabm{position:absolute;right:0;bottom:66px;background:#fff;border-radius:12px;box-shadow:0 10px 28px rgba(0,0,0,.25);padding:6px;display:none;min-width:200px}#fabm button{display:block;width:100%;text-align:left;border:0;background:#fff;padding:11px 12px;border-radius:8px;font-size:14.5px;color:#1f3a8a;font-weight:600;cursor:pointer}#fabm button:hover{background:#eef2fb}" +
    "#hlp{position:fixed;right:16px;top:12px;z-index:9999}#hlp>button{width:34px;height:34px;border-radius:50%;border:1px solid #c9d1e8;background:#fff;color:#1f3a8a;font-weight:800;cursor:pointer}#hlpb{position:absolute;right:0;top:42px;width:300px;background:#fff;border:1px solid #c9d1e8;border-radius:12px;box-shadow:0 10px 28px rgba(0,0,0,.2);padding:12px 14px;display:none;font-size:14px;color:#18203a}#hlpb b{color:#1f3a8a}" +
    "html.dark{filter:invert(.92) hue-rotate(180deg);background:#fff}html.dark #fab>button,html.dark #hlp>button{filter:none}";
  document.head.appendChild(css);
  var frames = function () { return S.made; };
  function whenFn(mod, fn, arg, tries) { tries = tries || 0; var f = S.made[mod], w = f && f.contentWindow, ok = false; try { if (w && f.__loaded && typeof w[fn] === "function" && (mod !== "fieldops" || w.eval("typeof _foReady!=='undefined'&&_foReady&&typeof CU!=='undefined'&&!!CU"))) { w[fn].apply(w, arg ? [arg] : []); ok = true; } } catch (e) {} if (!ok && tries < 80) setTimeout(function () { whenFn(mod, fn, arg, tries + 1); }, 300); }
  function go(menuId, mod, fn, arg) { location.hash = "#" + menuId; S.open(menuId); if (fn) setTimeout(function () { whenFn(mod, fn, arg); }, 400); }

  /* ---- search ---- */
  var IDX = [], base = [];
  function add(label, sub, a) { IDX.push({ t: (label + " " + sub).toLowerCase(), label: label, sub: sub, a: a }); }
  function rebuild() { IDX = []; D.fo_visits.forEach(function (v) { add((v.visitNo || "Visit") + " · " + (v.location || ""), "Visit · " + (v.visitDate || "") + " · " + (v.customer || ""), function () { go("visits", "fieldops", "viewVisit", v.id); }); });
    D.reports.forEach(function (r) { if (!r || !r.m || r.example) return; add((r.m.repno || "Report") + " · " + (r.m.location || ""), "Service report · " + (r.m.date || ""), function () { go("saved"); }); });
    D.fo_quotations.forEach(function (q) { add((q.quotNo || "Quotation") + " · " + (q.customer || ""), "Quotation · " + (q.site || ""), function () { go("quotes", "fieldops", "viewQ", q.id); }); });
    D.fo_invoices.forEach(function (i) { add((i.invoiceNo || "Invoice") + " · " + (i.customer || ""), "Invoice · " + (i.site || ""), function () { go("invoices", "fieldops", "viewInv", i.id); }); });
    D.fo_purchaseOrders.forEach(function (p) { add((p.poNo || "Order") + " · " + (p.customer || ""), "Purchase order", function () { go("pos", "fieldops", "viewPO", p.id); }); });
    base.forEach(function (s) { add(s.location, "Site · " + (s.client || ""), function () { go("visits"); }); }); }
  var D = { fo_visits: [], reports: [], fo_quotations: [], fo_invoices: [], fo_purchaseOrders: [] };
  fetch("sites.json").then(function (r) { return r.ok ? r.json() : []; }).then(function (a) { base = a; rebuild(); }).catch(function () {});
  Object.keys(D).forEach(function (c) { window.__srm.DB.collection(c).onSnapshot(function (s) { D[c] = s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }); rebuild(); }, function () {}); });
  var box = el("div"); box.id = "srch"; var inp = el("input"); inp.placeholder = "🔍 Search site, visit, report, invoice…"; inp.setAttribute("autocomplete", "off"); var res = el("div"); res.id = "sres"; box.appendChild(inp); box.appendChild(res);
  document.getElementById("brand").insertAdjacentElement("afterend", box);
  inp.oninput = function () { var q = inp.value.trim().toLowerCase(); res.textContent = ""; if (q.length < 2) { res.style.display = "none"; return; } var w = q.split(/\s+/), hits = IDX.filter(function (x) { return w.every(function (t) { return x.t.indexOf(t) >= 0; }); }).slice(0, 12);
    if (!hits.length) { var n = el("a", "Nothing found"); res.appendChild(n); } hits.forEach(function (h) { var a = el("a", h.label); a.appendChild(el("small", h.sub)); a.onclick = function () { res.style.display = "none"; inp.value = ""; h.a(); var sd = document.getElementById("side"); if (sd) sd.classList.remove("open"); }; res.appendChild(a); }); res.style.display = "block"; };
  document.addEventListener("click", function (e) { if (!box.contains(e.target)) res.style.display = "none"; });

  /* ---- quick add ---- */
  window.__srm.profile().then(function (p) {
    var role = p.role, off = role !== "engineer", fin = role === "owner" || role === "finance", acts = [];
    if (role === "engineer") acts.push(["📍 Check in at site", function () { go("checkin"); }]);
    acts.push(["📝 New service report", function () { go("newreport"); }]);
    if (fin) acts.push(["💬 New quotation", function () { go("quotes", "fieldops", "openBlankQ"); }]);
    var f = el("div"); f.id = "fab"; var b = el("button", "+"), m = el("div"); m.id = "fabm"; b.setAttribute("aria-label", "Quick add");
    acts.forEach(function (a) { var x = el("button", a[0]); x.onclick = function () { m.style.display = "none"; a[1](); }; m.appendChild(x); });
    b.onclick = function (e) { e.stopPropagation(); m.style.display = m.style.display === "block" ? "none" : "block"; }; document.addEventListener("click", function () { m.style.display = "none"; });
    f.appendChild(m); f.appendChild(b); document.body.appendChild(f);
  });

  /* ---- dark mode ---- */
  var imgRule = "html.svdark img,html.svdark video,html.svdark canvas{filter:invert(1) hue-rotate(180deg)}";
  function dark(on) { document.documentElement.classList.toggle("dark", on); try { localStorage.setItem("srm-dark", on ? "1" : "0"); } catch (e) {}
    var rule = on ? imgRule : ""; Object.keys(S.made).forEach(function (k) { try { var d = S.made[k].contentDocument; d.documentElement.classList.toggle("svdark", on); var st = d.getElementById("svdk"); if (!st) { st = d.createElement("style"); st.id = "svdk"; d.head.appendChild(st); } st.textContent = imgRule; } catch (e) {} });
    var i = document.querySelector("#brand img#logo"); if (i) i.style.filter = on ? "invert(1) hue-rotate(180deg)" : ""; tg.textContent = on ? "☀ Light mode" : "🌙 Dark mode"; }
  var tg = el("button"); tg.type = "button"; tg.style.cssText = "margin-top:6px;width:100%;border:1px solid #c9d1e8;background:#fff;border-radius:8px;padding:7px;font-size:13px;cursor:pointer;color:#1f3a8a"; tg.onclick = function () { dark(!document.documentElement.classList.contains("dark")); };
  document.getElementById("srmBarHost").appendChild(tg); var wasDark = false; try { wasDark = localStorage.getItem("srm-dark") === "1"; } catch (e) {} dark(wasDark);
  S.onFrame = function (f) { if (document.documentElement.classList.contains("dark")) dark(true); };

  /* ---- help tips (English and Hindi) ---- */
  var H = {
    home: ["Your day at a glance. Start with the red 'Needs your attention' list.", "आज की पूरी तस्वीर। सबसे पहले लाल 'ध्यान चाहिए' सूची देखें।"],
    visits: ["All site visits. Tap + New Visit (the only place to add one), pick the customer, then the location, and assign an engineer. The engineer gets an alert.", "सभी साइट विज़िट। + New visit दबाएँ, कस्टमर और लोकेशन चुनें, इंजीनियर असाइन करें। इंजीनियर को अलर्ट जाएगा।"],
    myvisits: ["Your assigned visits. Open one and tap Create Report when the work is done.", "आपको दी गई विज़िट। काम पूरा होने पर विज़िट खोलकर Create Report दबाएँ।"],
    checkin: ["Tap Check in when you reach the site. Your location is saved with the visit.", "साइट पर पहुँचकर Check in दबाएँ। आपकी लोकेशन विज़िट के साथ सेव होगी।"],
    newreport: ["Fill the report step by step (01 to 06). Save often. Add valves, spares needed and photos, then sign.", "रिपोर्ट स्टेप-दर-स्टेप भरें (01 से 06)। बार-बार सेव करें। वाल्व, स्पेयर और फोटो जोड़कर साइन करें।"],
    saved: ["All saved service reports. Open one to edit, print or send.", "सभी सेव की गई सर्विस रिपोर्ट। खोलकर एडिट, प्रिंट या भेजें।"],
    quotes: ["Draft quotations made from reports. Check prices, tap Mark sent, then Order received when the customer replies.", "रिपोर्ट से बने ड्राफ्ट कोटेशन। रेट देखें, Mark sent दबाएँ, कस्टमर का ऑर्डर आने पर Order received दबाएँ।"],
    invoices: ["Invoices made from quotations. Add payments here. Unpaid ones are followed up automatically.", "कोटेशन से बने इनवॉइस। यहाँ पेमेंट जोड़ें। बकाया का फॉलो-अप अपने-आप होता है।"],
    challans: ["Delivery challans for spares sent to site. The spares list fills in by itself and can be edited.", "साइट पर भेजे स्पेयर का डिलीवरी चालान। लिस्ट अपने-आप भरती है, बदल सकते हैं।"],
    store: ["Spares stock. Add movements (received, issued, returned). Set a minimum level to get low-stock alerts.", "स्पेयर स्टॉक। आना-जाना दर्ज करें। कम स्टॉक अलर्ट के लिए मिनिमम लेवल डालें।"],
    prices: ["Spare prices. Only owner and finance can see this page.", "स्पेयर के रेट। यह पेज सिर्फ ओनर और फाइनेंस देख सकते हैं।"],
    team: ["Where each engineer was last seen, and recent check-ins with distance from the site.", "हर इंजीनियर आखिरी बार कहाँ दिखा, और साइट से दूरी के साथ हाल के चेक-इन।"],
    summary: ["Pick a month to see visits, reports and money. Use Print to save a PDF.", "महीना चुनें और विज़िट, रिपोर्ट व पैसे देखें। PDF के लिए Print दबाएँ।"],
    logins: ["Add people, reset passwords, set the AI key, download a backup. Owner only.", "लोग जोड़ें, पासवर्ड रीसेट करें, AI की डालें, बैकअप डाउनलोड करें। सिर्फ ओनर।"],
    tasks: ["Tasks and reminders for you and your team.", "आपके और टीम के टास्क व रिमाइंडर।"],
    pos: ["Customer purchase orders and their balance.", "कस्टमर के परचेज ऑर्डर और बैलेंस।"],
    contracts: ["Customer contracts with start and end dates. You get an alert before they end.", "कस्टमर कॉन्ट्रैक्ट, शुरू और खत्म तारीख। खत्म होने से पहले अलर्ट आता है।"]
  };
  var lang = "en"; try { lang = localStorage.getItem("srm-hlp") || "en"; } catch (e) {}
  var hw = el("div"); hw.id = "hlp"; var hb = el("button", "?"), hp = el("div"); hp.id = "hlpb"; hw.appendChild(hp); hw.appendChild(hb); document.body.appendChild(hw);
  function showHelp() { var id = S.current(), t = H[id] || ["Pick what you need from the menu on the left. Use the search box at the top to find any site, visit, report or invoice.", "बाईं तरफ मेन्यू से चुनें। किसी भी साइट, विज़िट, रिपोर्ट या इनवॉइस के लिए ऊपर सर्च बॉक्स इस्तेमाल करें।"];
    hp.textContent = ""; var b = el("div"); b.innerHTML = "<b>Help</b> "; var sw = el("button", lang === "en" ? "हिन्दी" : "English"); sw.style.cssText = "float:right;border:1px solid #c9d1e8;background:#fff;border-radius:8px;padding:3px 9px;cursor:pointer;color:#1f3a8a"; sw.onclick = function () { lang = lang === "en" ? "hi" : "en"; try { localStorage.setItem("srm-hlp", lang); } catch (e) {} showHelp(); }; b.appendChild(sw); hp.appendChild(b); hp.appendChild(el("p", t[lang === "en" ? 0 : 1])); hp.style.display = "block"; }
  hb.onclick = function (e) { e.stopPropagation(); if (hp.style.display === "block") hp.style.display = "none"; else showHelp(); }; document.addEventListener("click", function (e) { if (!hw.contains(e.target)) hp.style.display = "none"; });

  /* ---- preload: open the two big modules in the background so screens appear faster ---- */
  setTimeout(function () { if (navigator.onLine === false) return; try { ["reports", "fieldops"].forEach(function (m) { if (!S.made[m]) { var t = S.byMod(m); if (t) { var f = S.frameFor(t); f.style.display = "none"; } } }); } catch (e) {} }, 4000);

  /* while a pop-up form is open inside a page, hide the floating buttons and the backup reminder so they never cover the form */
  setInterval(function () {
    var open = false; try { Object.keys(S.made).forEach(function (k) { var f = S.made[k]; try { if (f && f.style.display !== "none" && f.contentDocument && f.contentDocument.querySelector(".ov")) open = true; } catch (e) {} }); } catch (e) {}
    ["fab", "hlp", "srmBk"].forEach(function (i) { var e = document.getElementById(i); if (e) e.style.visibility = open ? "hidden" : ""; });
  }, 400);
})();
