/* Savtech Desk: new Quotation, Tax Invoice and Delivery Challan documents.
   One design for all three: logo and company block, big document title, party cards, clean item table,
   GST split (CGST + SGST inside Haryana, IGST outside), HSN summary, amount in words, bank details and a
   UPI QR code on invoices, status stamp (PAID / OVERDUE / DRAFT / DELIVERED ...), signature boxes, page numbers.
   It replaces genQuotDoc, genInvDoc and genChallanDoc from fieldops.html after the page has loaded. */
(function () {
  var NAVY = "#14306b", RED = "#d62d2d", INK = "#14213d", MUTE = "#5b6685", LINE = "#d9e0ef", SOFT = "#f3f6fc";

  function E(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function N(x) { return Number(x) || 0; }
  function inr(n) { return "₹" + N(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function num(n) { return N(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function dmy(d) { if (!d) return "—"; var p = String(d).slice(0, 10).split("-"); return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : String(d); }
  function addDays(d, n) { var x = new Date(d); if (isNaN(x)) return ""; x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); }

  /* amount in words, Indian system, with paise */
  function words(amount) {
    var ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"], tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
    function two(n) { return n < 20 ? ones[n] : tens[Math.floor(n / 10)] + (n % 10 ? " " + ones[n % 10] : ""); }
    function three(n) { return (n >= 100 ? ones[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " " : "") : "") + (n % 100 ? two(n % 100) : ""); }
    function whole(n) {
      if (!n) return "Zero"; var o = [], cr = Math.floor(n / 1e7), lk = Math.floor(n % 1e7 / 1e5), th = Math.floor(n % 1e5 / 1e3), rest = n % 1e3;
      if (cr) o.push(whole(cr) + " Crore"); if (lk) o.push(two(lk) + " Lakh"); if (th) o.push(two(th) + " Thousand"); if (rest) o.push(three(rest)); return o.join(" ");
    }
    var a = Math.round(N(amount) * 100), r = Math.floor(a / 100), p = a % 100;
    return "Indian Rupees " + whole(r) + (p ? " and " + two(p) + " Paise" : "") + " Only";
  }

  function company(s) {
    s = s || {};
    return {
      name: s.company || "Savtech Solutions", addr: s.address || "190-MCF, Agwanpur, Sector 91, Faridabad - 121013, Haryana, India",
      gstin: s.gstin || "06AQTPK4656M1Z2", pan: s.pan || "AQTPK4656M", email: [s.email || "savtechsolutions@gmail.com", s.email2 || "contact@savtech.in"].filter(Boolean),
      web: s.website || "www.savtech.in", ph: [s.phone || "09811607790", s.phone2 || "08851096668"].filter(Boolean),
      bank: { name: s.bankName || "Axis Bank", acc: s.bankAcc || s.bankAccount || "911020029956035", ifsc: s.bankIFSC || s.bankIfsc || "UTIB0000798", type: s.bankAccType || "Current", holder: s.bankAccName || "SAVTECH SOLUTIONS" },
      upi: s.upi || "", signatory: s.signatory || "Authorised Signatory", gst: N(s.gst) || 18
    };
  }
  var LOGO = "";   /* the Savtech logo is turned into data once, so it is inside every document and prints even offline */
  function loadLogo() { try { fetch(new URL("logo.png", location.href).href).then(function (r) { return r.blob(); }).then(function (b) { var fr = new FileReader(); fr.onload = function () { LOGO = String(fr.result || ""); }; fr.readAsDataURL(b); }).catch(function () {}); } catch (e) {} }
  function logoSrc() { if (LOGO) return LOGO; try { var u = typeof _logoURI === "function" ? _logoURI() : ""; if (u) return u; } catch (e) {} try { return new URL("logo.png", location.href).href; } catch (e) { return ""; } }
  function qrSvg(text, px) { try { var q = qrcode(0, "M"); q.addData(text); q.make(); return q.createSvgTag({ cellSize: Math.max(2, Math.round(px / q.getModuleCount())), margin: 0, scalable: true }); } catch (e) { return ""; } }

  var CSS = "*{box-sizing:border-box;margin:0;padding:0}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}" +
    "body{font:11.5px/1.45 system-ui,-apple-system,'Segoe UI',Arial,sans-serif;color:" + INK + ";background:#e9edf6}" +
    "@page{size:A4;margin:9mm 10mm 13mm 10mm;@bottom-center{content:'Page ' counter(page) ' of ' counter(pages);font:9px system-ui,Arial;color:#8a93ad}}" +
    ".bar{position:sticky;top:0;z-index:5;display:flex;gap:10px;align-items:center;justify-content:center;background:" + NAVY + ";color:#fff;padding:9px 12px;font-size:13px}" +
    ".bar button{border:0;border-radius:8px;padding:8px 16px;font-weight:700;cursor:pointer;font-size:13px}.bar .p{background:" + RED + ";color:#fff}.bar .s{background:#fff;color:" + NAVY + "}" +
    ".sheet{position:relative;max-width:794px;margin:14px auto;background:#fff;padding:26px 30px 24px;box-shadow:0 4px 24px rgba(20,48,107,.15);overflow:hidden}" +
    "@media print{body{background:#fff;font-size:10.5px}.hd{padding-bottom:9px}.ti .t{font-size:22px}.ft{margin-top:8px;padding-top:6px}.terms,.words,.two{margin-bottom:9px}.it td{padding:5px 8px}.sig div{min-height:62px}.bar{display:none}.sheet{margin:0;box-shadow:none;max-width:none;padding:0}.stamp{top:300px}}" +
    ".wm{position:absolute;left:50%;top:52%;width:430px;height:170px;transform:translate(-50%,-50%);background-repeat:no-repeat;background-position:center;background-size:contain;opacity:.045;pointer-events:none}.sheet>*{position:relative}.sheet>.wm{position:absolute}" +
    ".vq{display:flex;gap:10px;align-items:center;justify-content:flex-end;margin-top:10px;font-size:9px;color:#8a93ad}.vq svg{width:58px;height:58px}" +
    ".stamp{position:absolute;right:60px;top:430px;transform:rotate(-14deg);border:4px solid;border-radius:10px;padding:2px 20px;font-size:34px;font-weight:900;letter-spacing:4px;opacity:.16;pointer-events:none;text-transform:uppercase}" +
    ".hd{display:flex;justify-content:space-between;gap:20px;align-items:flex-start;padding-bottom:14px;border-bottom:3px solid " + NAVY + ";position:relative}" +
    ".hd:after{content:'';position:absolute;left:0;bottom:-3px;width:90px;height:3px;background:" + RED + "}" +
    ".co{display:flex;gap:14px;align-items:flex-start}.co img{height:54px;max-width:190px;object-fit:contain}" +
    ".co .n{font-size:15px;font-weight:800;color:" + NAVY + ";letter-spacing:.3px}.co .a{font-size:10px;color:" + MUTE + ";line-height:1.6;margin-top:2px}.co .a b{color:" + INK + "}" +
    ".ti{text-align:right}.ti .t{font-size:25px;font-weight:900;letter-spacing:2px;color:" + NAVY + ";text-transform:uppercase;line-height:1.05}.ti .sub{font-size:10px;color:" + MUTE + ";margin-top:3px;text-transform:uppercase;letter-spacing:1.2px}" +
    ".meta{display:grid;grid-template-columns:repeat(4,1fr);gap:0;margin:11px 0;border:1px solid " + LINE + ";border-radius:8px;overflow:hidden}" +
    ".meta div{padding:8px 11px;border-right:1px solid " + LINE + ";background:" + SOFT + "}.meta div:last-child{border-right:0}" +
    ".meta .l,.l{font-size:8.5px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;color:" + MUTE + "}.meta .v{font-size:12px;font-weight:800;color:" + NAVY + ";margin-top:2px;word-break:break-word}" +
    ".pty{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:11px}.card{border:1px solid " + LINE + ";border-radius:8px;padding:10px 13px}.card .nm{font-size:13px;font-weight:800;margin:3px 0 2px;color:" + INK + "}" +
    ".card .tx{font-size:10.5px;color:#3d4766;line-height:1.55}.card .tx b{color:" + INK + "}" +
    "table.it{width:100%;border-collapse:separate;border-spacing:0;margin-bottom:12px;border:1px solid " + LINE + ";border-radius:8px;overflow:hidden}" +
    ".it th{background:" + NAVY + ";color:#fff;font-size:9px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;padding:8px 8px;text-align:left}" +
    ".it td{padding:6px 8px;border-top:1px solid " + LINE + ";font-size:11px;vertical-align:top}.it tbody tr:nth-child(even) td{background:#fafbfe}" +
    ".it .r{text-align:right;white-space:nowrap}.it .c{text-align:center}.it .sm{font-size:9.5px;color:" + MUTE + ";margin-top:2px}.it tr{break-inside:avoid}" +
    ".two{display:grid;grid-template-columns:1.15fr 1fr;gap:14px;margin-bottom:12px;align-items:start;break-inside:avoid}" +
    ".tot{border:1px solid " + LINE + ";border-radius:8px;overflow:hidden}.tot .row{display:flex;justify-content:space-between;padding:7px 12px;border-top:1px solid " + LINE + ";font-size:11.5px}.tot .row:first-child{border-top:0}" +
    ".tot .g{background:" + NAVY + ";color:#fff;font-size:14px;font-weight:900;padding:10px 12px}.tot .due{background:#fdeceb;color:#a4161a;font-weight:800}.tot .ok{background:#e7f6ec;color:#176b34;font-weight:800}" +
    ".words{border:1px dashed #b9c4e0;border-radius:8px;padding:8px 12px;background:" + SOFT + ";margin-bottom:12px;break-inside:avoid}.words b{display:block;font-size:11.5px;color:" + NAVY + ";margin-top:2px}" +
    ".bk{border:1px solid " + LINE + ";border-radius:8px;padding:10px 13px;font-size:10.5px;break-inside:avoid}.bk table{width:100%}.bk td{padding:1.5px 0;vertical-align:top}.bk td:first-child{color:" + MUTE + ";width:105px}.bk td:last-child{font-weight:700}" +
    ".pay{display:flex;gap:12px;align-items:center;margin-top:8px;padding-top:8px;border-top:1px dashed " + LINE + "}.pay svg{width:84px;height:84px;flex:none}" +
    "h4{font-size:9.5px;letter-spacing:.9px;text-transform:uppercase;color:" + NAVY + ";margin:0 0 6px;padding-left:8px;border-left:3px solid " + RED + "}" +
    ".terms{margin-bottom:12px;break-inside:avoid}.terms ol{margin-left:18px;font-size:10.5px;color:#34405f;line-height:1.65}" +
    ".sig{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:12px;break-inside:avoid}.sig div{border:1px solid " + LINE + ";border-radius:8px;padding:8px 12px;min-height:74px;display:flex;flex-direction:column;justify-content:space-between;font-size:10px;color:" + MUTE + "}" +
    ".sig b{color:" + INK + ";font-size:10.5px}.sig i{border-top:1px solid #9aa5c4;padding-top:4px;font-style:normal;font-size:9.5px}" +
    ".ft{margin-top:14px;padding-top:8px;border-top:1px solid " + LINE + ";text-align:center;font-size:9px;color:#8a93ad;line-height:1.6}" +
    ".chip{display:inline-block;border-radius:20px;padding:1px 9px;font-size:9.5px;font-weight:800;letter-spacing:.5px}" +
    ".bar2{height:7px;background:#e6ebf6;border-radius:6px;overflow:hidden;margin-top:6px}.bar2 i{display:block;height:100%;background:#1b9e4b}";

  function page(title, body, stamp) {
    return "<!DOCTYPE html><html><head><meta charset='utf-8'><title>" + E(title) + "</title><style>" + CSS + "</style></head><body>" +
      "<div class='bar'><span>" + E(title) + "</span><button class='p' onclick='window.print()'>Print / Save as PDF</button><button class='s' onclick='window.close()'>Close</button></div>" +
      "<div class='sheet'><div class='wm' style=\"background-image:url('" + logoSrc() + "')\"></div>" + (stamp ? "<div class='stamp' style='color:" + stamp[1] + ";border-color:" + stamp[1] + "'>" + E(stamp[0]) + "</div>" : "") + body + "</div></body></html>";
  }
  function head(co, title, sub) {
    return "<div class='hd'><div class='co'><img src='" + E(logoSrc()) + "' alt=''><div><div class='n'>" + E(co.name) + "</div><div class='a'>" + E(co.addr) + "<br><b>GSTIN</b> " + E(co.gstin) + " &nbsp;·&nbsp; <b>PAN</b> " + E(co.pan) +
      "<br>" + E(co.ph.join(", ")) + " &nbsp;·&nbsp; " + E(co.email.join(", ")) + (co.web ? " &nbsp;·&nbsp; " + E(co.web) : "") + "</div></div></div>" +
      "<div class='ti'><div class='t'>" + E(title) + "</div>" + (sub ? "<div class='sub'>" + E(sub) + "</div>" : "") + "</div></div>";
  }
  function meta(cells) { return "<div class='meta' style='grid-template-columns:repeat(" + Math.min(cells.length, 4) + ",1fr)'>" + cells.map(function (c) { return "<div><div class='l'>" + E(c[0]) + "</div><div class='v'>" + E(c[1] || "—") + "</div></div>"; }).join("") + "</div>"; }
  function party(label, name, lines) { return "<div class='card'><div class='l'>" + E(label) + "</div><div class='nm'>" + E(name || "—") + "</div><div class='tx'>" + lines.filter(Boolean).join("<br>") + "</div></div>"; }
  function verifyQ(txt) { var q = qrSvg(txt, 58); return q ? "<div class='vq'><span>Document code<br><b style='color:#5b6685'>" + E(txt.split('|').slice(0, 2).join(' · ')) + "</b><br>Scan to read the document details</span>" + q + "</div>" : ""; }
  function footer(co, extra) { return "<div class='ft'>" + (extra ? extra + "<br>" : "") + E(co.name) + " · " + E(co.addr) + " · GSTIN " + E(co.gstin) + "</div>"; }
  function sigBoxes(co, a, b, c) { return "<div class='sig'><div><span>" + E(a) + "</span><i><b>" + E(co.name) + "</b><br>" + E(co.signatory) + "</i></div><div><span>" + E(b) + "</span><i>Name &amp; signature</i></div><div><span>" + E(c) + "</span><i>Sign, stamp &amp; date</i></div></div>"; }

  /* GST split: same state (first two digits of GSTIN) -> CGST + SGST, otherwise IGST */
  function intra(co, gstinClient, place) {
    var a = String(co.gstin || "").slice(0, 2), b = String(gstinClient || "").trim().slice(0, 2);
    if (/^\d\d$/.test(a) && /^\d\d$/.test(b)) return a === b;
    return /haryana/i.test(String(place || ""));
  }

  /* ---------------- QUOTATION ---------------- */
  function genQuot(id) {
    var db = rDB(), q = db.quotations.find(function (x) { return x.id === id; }); if (!q) return null;
    var co = company(db.settings), rate = co.gst, items = q.items || [];
    var sub = items.reduce(function (a, i) { return a + N(i.amount != null ? i.amount : N(i.qty) * N(i.unitPrice)); }, 0), gst = sub * rate / 100, total = sub + gst;
    var same = intra(co, q.clientGstin, q.site), until = q.validity && /\d{4}-\d\d-\d\d/.test(q.validity) ? q.validity : "";
    var cons = (q.consumedItems || []).filter(function (i) { return i && i.description; });
    var rows = items.map(function (it, i) {
      var amt = it.amount != null ? N(it.amount) : N(it.qty) * N(it.unitPrice);
      return "<tr><td class='c'>" + (i + 1) + "</td><td><b>" + E(it.description || "") + "</b>" + (it.modelNo ? "<div class='sm'>Model / Part: " + E(it.modelNo) + "</div>" : "") + "</td><td class='c'>" + E(it.hsn || "8481") + "</td><td class='c'>" + N(it.qty || 1) + " " + E(it.unit || "Nos") + "</td><td class='r'>" + (N(it.unitPrice) ? num(it.unitPrice) : "—") + "</td><td class='r'><b>" + (amt ? num(amt) : "—") + "</b></td></tr>";
    }).join("");
    var tax = same ? "<div class='row'><span>CGST @ " + rate / 2 + "%</span><span>" + inr(gst / 2) + "</span></div><div class='row'><span>SGST @ " + rate / 2 + "%</span><span>" + inr(gst / 2) + "</span></div>" : "<div class='row'><span>IGST @ " + rate + "%</span><span>" + inr(gst) + "</span></div>";
    var terms = ["Prices are in Indian Rupees. GST at " + rate + "% is charged extra as shown above.", "Payment: " + (q.paymentTerms || "30 days from the date of invoice") + ".", q.deliveryTime ? "Delivery: " + q.deliveryTime + "." : "", (q.validity || "This quotation is valid for 30 days from the date of issue") + ".", q.otherConditions || "", "Please quote the quotation number on your purchase order. Goods once supplied are not returnable except for manufacturing defects."].filter(Boolean);
    var body = head(co, "Quotation", q.status === "draft" ? "Draft for review" : "Price offer") + meta([["Quotation no.", q.quotNo], ["Date", dmy(q.quotDate)], ["Valid till", until ? dmy(until) : dmy(addDays(q.quotDate, 30))], ["Your order / PO ref.", q.orderNo || "—"]]) +
      "<div class='pty'>" + party("Quotation for", q.customer, [q.site ? "📍 " + E(q.site) : "", q.contactPerson ? "<b>Attn:</b> " + E(q.contactPerson) + (q.designation ? " (" + E(q.designation) + ")" : "") : "", q.clientPhone ? "☎ " + E(q.clientPhone) : "", q.clientEmail ? "✉ " + E(q.clientEmail) : "", q.clientGstin ? "<b>GSTIN</b> " + E(q.clientGstin) : ""]) +
      party("Offer summary", inr(total), ["Subtotal " + inr(sub) + " + GST " + inr(gst), q.deliveryTime ? "<b>Delivery:</b> " + E(q.deliveryTime) : "", "<b>Payment:</b> " + E(q.paymentTerms || "30 days from invoice"), q.vendorCode ? "<b>Our vendor code:</b> " + E(q.vendorCode) : ""]) + "</div>" +
      "<h4>Items / scope of supply</h4><table class='it'><thead><tr><th style='width:32px' class='c'>#</th><th>Description</th><th class='c' style='width:62px'>HSN</th><th class='c' style='width:70px'>Qty</th><th class='r' style='width:92px'>Rate (₹)</th><th class='r' style='width:104px'>Amount (₹)</th></tr></thead><tbody>" + rows + "</tbody></table>" +
      "<div class='two'><div><div class='words'><span class='l'>Amount in words</span><b>" + E(words(total)) + "</b></div>" +
      (cons.length ? "<div class='card' style='margin-bottom:10px'><div class='l'>Already used at site (for the invoice, not charged here)</div><div class='tx'>" + cons.map(function (c) { return E(c.description) + " × " + N(c.qty || 1); }).join(" · ") + "</div></div>" : "") + "</div>" +
      "<div class='tot'><div class='row'><span>Subtotal</span><span>" + inr(sub) + "</span></div>" + tax + "<div class='row g'><span>Total (incl. GST)</span><span>" + inr(total) + "</span></div></div></div>" +
      "<div class='terms'><h4>Terms &amp; conditions</h4><ol>" + terms.map(function (t) { return "<li>" + E(t) + "</li>"; }).join("") + "</ol></div>" +
      sigBoxes(co, "For " + co.name, "Prepared by", "Customer acceptance") + verifyQ("QUOTATION|" + (q.quotNo || "") + "|" + dmy(q.quotDate) + "|" + (q.customer || "") + "|INR " + total.toFixed(2) + "|" + co.name) + footer(co, "Thank you for the opportunity. For any query call " + E(co.ph[0]) + " or write to " + E(co.email[0]));
    var st = q.orderReceived ? ["Order received", "#176b34"] : q.status === "draft" ? ["Draft", "#8a93ad"] : q.status === "invoiced" ? ["Invoiced", "#176b34"] : null;
    return page((q.quotNo || "Quotation") + " · Quotation", body, st);
  }

  /* ---------------- TAX INVOICE ---------------- */
  function genInv(id) {
    var db = rDB(), inv = db.invoices.find(function (x) { return x.id === id; }); if (!inv) return null;
    var co = company(db.settings), same = intra(co, inv.clientGstin, inv.placeOfSupply);
    var pays = db.payments.filter(function (p) { return p.invoiceId === id; }), got = pays.reduce(function (a, p) { return a + N(p.amount); }, 0), tds = pays.reduce(function (a, p) { return a + N(p.tds); }, 0);
    var items = (inv.items || []).map(function (it) {
      var qty = N(it.qty), rate = N(it.unitPrice), amt = it.amount != null ? N(it.amount) : qty * rate, gr = it.gstRate != null ? N(it.gstRate) : 18, ga = it.gstAmount != null ? N(it.gstAmount) : amt * gr / 100;
      return { d: it.description || "", hsn: it.hsn || "8481", qty: qty, unit: it.unit || "", rate: rate, amt: amt, gr: gr, ga: ga, tot: it.totalWithGst != null ? N(it.totalWithGst) : amt + ga };
    });
    var sub = N(inv.subtotal) || items.reduce(function (a, i) { return a + i.amt; }, 0), gstT = N(inv.totalGst) || items.reduce(function (a, i) { return a + i.ga; }, 0);
    var grand = N(inv.grandTotal) || N(inv.totalWithGst) || sub + gstT, round = Math.round(grand) - grand, payable = Math.round(grand), balance = Math.max(0, payable - got - tds);
    var today = new Date().toISOString().slice(0, 10), overdue = inv.dueDate && inv.dueDate < today && balance > 0, status = balance <= 0 && (got + tds) > 0 ? "paid" : got > 0 ? "partial" : "unpaid";
    var rows = items.map(function (i, k) {
      var tx = same ? "<td class='r'>" + num(i.ga / 2) + "</td><td class='r'>" + num(i.ga / 2) + "</td>" : "<td class='r'>" + num(i.ga) + "</td>";
      return "<tr><td class='c'>" + (k + 1) + "</td><td><b>" + E(i.d) + "</b></td><td class='c'>" + E(i.hsn) + "</td><td class='c'>" + i.qty + (i.unit ? " " + E(i.unit) : "") + "</td><td class='r'>" + num(i.rate) + "</td><td class='r'>" + num(i.amt) + "</td><td class='c'>" + i.gr + "%</td>" + tx + "<td class='r'><b>" + num(i.tot) + "</b></td></tr>";
    }).join("");
    var hsn = {}; items.forEach(function (i) { var k = i.hsn + "|" + i.gr; hsn[k] = hsn[k] || { h: i.hsn, r: i.gr, a: 0, t: 0 }; hsn[k].a += i.amt; hsn[k].t += i.ga; });
    var hrows = Object.keys(hsn).map(function (k) { var h = hsn[k]; return "<tr><td>" + E(h.h) + "</td><td class='r'>" + num(h.a) + "</td><td class='c'>" + h.r + "%</td>" + (same ? "<td class='r'>" + num(h.t / 2) + "</td><td class='r'>" + num(h.t / 2) + "</td>" : "<td class='r'>" + num(h.t) + "</td>") + "<td class='r'>" + num(h.t) + "</td></tr>"; }).join("");
    var upi = co.upi && balance > 0 ? "upi://pay?pa=" + encodeURIComponent(co.upi) + "&pn=" + encodeURIComponent(co.name) + "&am=" + balance.toFixed(2) + "&cu=INR&tn=" + encodeURIComponent("Invoice " + (inv.invoiceNo || "")) : "";
    var qr = upi ? qrSvg(upi, 84) : "";
    var daysLate = overdue ? Math.floor((new Date(today) - new Date(inv.dueDate)) / 864e5) : 0;
    var chip = status === "paid" ? "<span class='chip' style='background:#e7f6ec;color:#176b34'>PAID</span>" : status === "partial" ? "<span class='chip' style='background:#fff3d6;color:#8a5a00'>PART PAID</span>" : overdue ? "<span class='chip' style='background:#fdeceb;color:#a4161a'>OVERDUE " + daysLate + " DAYS</span>" : "<span class='chip' style='background:#e8eefc;color:" + NAVY + "'>UNPAID</span>";
    var taxH = same ? "<th class='r' style='width:64px'>CGST</th><th class='r' style='width:64px'>SGST</th>" : "<th class='r' style='width:72px'>IGST</th>";
    var taxS = same ? "<div class='row'><span>CGST</span><span>" + inr(gstT / 2) + "</span></div><div class='row'><span>SGST</span><span>" + inr(gstT / 2) + "</span></div>" : "<div class='row'><span>IGST</span><span>" + inr(gstT) + "</span></div>";
    var payRows = pays.map(function (p) { return "<tr><td>" + dmy(p.payDate || p.date) + "</td><td>" + E(p.payMode || p.mode || "") + "</td><td>" + E(p.ref || "") + "</td><td class='r'>" + num(p.amount) + "</td><td class='r'>" + num(p.tds || 0) + "</td></tr>"; }).join("");
    var b = co.bank, pct = payable ? Math.min(100, Math.round((got + tds) / payable * 100)) : 0;
    var body = head(co, "Tax Invoice", "Original for recipient") +
      meta([["Invoice no.", inv.invoiceNo], ["Invoice date", dmy(inv.invoiceDate)], ["Due date", dmy(inv.dueDate)], ["Client order no.", inv.orderNo || "—"]]) +
      "<div class='pty'>" + party("Billed to", inv.customer, [inv.site ? "📍 " + E(inv.site) : "", inv.clientGstin ? "<b>GSTIN</b> " + E(inv.clientGstin) : "", inv.clientPan ? "<b>PAN</b> " + E(inv.clientPan) : "", inv.contactPerson ? "<b>Attn:</b> " + E(inv.contactPerson) + (inv.designation ? " (" + E(inv.designation) + ")" : "") : ""]) +
      party("Supply details", inv.placeOfSupply || "—", ["<b>Country of supply:</b> " + E(inv.countryOfSupply || "India"), inv.vendorCode ? "<b>Vendor code:</b> " + E(inv.vendorCode) : "", "<b>Tax type:</b> " + (same ? "CGST + SGST (within Haryana)" : "IGST (inter-state)"), "<b>Status:</b> " + chip]) + "</div>" +
      "<table class='it'><thead><tr><th class='c' style='width:28px'>#</th><th>Item</th><th class='c' style='width:50px'>HSN/SAC</th><th class='c' style='width:48px'>Qty</th><th class='r' style='width:70px'>Rate</th><th class='r' style='width:78px'>Taxable</th><th class='c' style='width:40px'>GST</th>" + taxH + "<th class='r' style='width:82px'>Total (₹)</th></tr></thead><tbody>" + rows + "</tbody></table>" +
      "<div class='two'><div><div class='words'><span class='l'>Amount in words</span><b>" + E(words(payable)) + "</b></div>" +
      "<div class='bk'><h4>Bank details</h4><table><tr><td>Account name</td><td>" + E(b.holder) + "</td></tr><tr><td>Account no.</td><td>" + E(b.acc) + "</td></tr><tr><td>IFSC</td><td>" + E(b.ifsc) + "</td></tr><tr><td>Bank / type</td><td>" + E(b.name) + " · " + E(b.type) + "</td></tr></table>" +
      (qr ? "<div class='pay'>" + qr + "<div><b>Scan to pay " + inr(balance) + "</b><br>Any UPI app · " + E(co.upi) + "</div></div>" : "") + "</div></div>" +
      "<div><div class='tot'><div class='row'><span>Taxable value</span><span>" + inr(sub) + "</span></div>" + taxS + (Math.abs(round) > 0.004 ? "<div class='row'><span>Round off</span><span>" + (round > 0 ? "+" : "−") + inr(Math.abs(round)).slice(1) + "</span></div>" : "") +
      "<div class='row g'><span>Total (INR)</span><span>" + inr(payable) + "</span></div>" +
      (got > 0 || tds > 0 ? "<div class='row'><span>Received</span><span>" + inr(got) + "</span></div>" + (tds ? "<div class='row'><span>TDS deducted</span><span>" + inr(tds) + "</span></div>" : "") + "<div class='row " + (balance > 0 ? "due" : "ok") + "'><span>" + (balance > 0 ? "Balance due" : "Fully paid") + "</span><span>" + inr(balance) + "</span></div>" : (overdue ? "<div class='row due'><span>Overdue since " + dmy(inv.dueDate) + "</span><span>" + inr(balance) + "</span></div>" : "")) + "</div>" +
      (got > 0 ? "<div class='bar2'><i style='width:" + pct + "%'></i></div><div class='l' style='margin-top:3px'>" + pct + "% settled</div>" : "") + "</div></div>" +
      (Object.keys(hsn).length > 1 ? "<h4>HSN / SAC summary</h4><table class='it' style='margin-bottom:12px'><thead><tr><th>HSN/SAC</th><th class='r'>Taxable value</th><th class='c'>Rate</th>" + (same ? "<th class='r'>CGST</th><th class='r'>SGST</th>" : "<th class='r'>IGST</th>") + "<th class='r'>Total tax</th></tr></thead><tbody>" + hrows + "</tbody></table>" : "") +
      (pays.length ? "<h4>Payments received</h4><table class='it' style='margin-bottom:12px'><thead><tr><th>Date</th><th>Mode</th><th>Reference</th><th class='r'>Amount</th><th class='r'>TDS</th></tr></thead><tbody>" + payRows + "</tbody></table>" : "") +
      "<div class='terms'><h4>Terms</h4><ol><li>Payment is due by " + dmy(inv.dueDate) + ". Please quote invoice no. " + E(inv.invoiceNo) + " with every payment.</li><li>Interest may be charged on amounts overdue beyond the agreed credit period.</li><li>Goods once supplied are not returnable except for manufacturing defects. Disputes are subject to Faridabad jurisdiction.</li>" + (inv.notes ? "<li>" + E(inv.notes) + "</li>" : "") + "</ol></div>" +
      "<div class='sig' style='grid-template-columns:1.4fr 1fr'><div><span>For " + E(co.name) + "</span><i><b>" + E(co.name) + "</b><br>" + E(co.signatory) + "</i></div><div><span>Received by</span><i>Sign, stamp &amp; date</i></div></div>" +
      verifyQ("TAX INVOICE|" + (inv.invoiceNo || "") + "|" + dmy(inv.invoiceDate) + "|" + (inv.customer || "") + "|INR " + payable.toFixed(2) + "|" + co.name) + footer(co, "This is a computer-generated invoice. E. &amp; O. E. · For any query call " + E(co.ph[0]) + " or write to " + E(co.email[0]));
    var st = status === "paid" ? ["Paid", "#1b9e4b"] : overdue ? ["Overdue", RED] : status === "partial" ? ["Part paid", "#d9822b"] : null;
    return page((inv.invoiceNo || "Invoice") + " · Tax Invoice", body, st);
  }

  /* ---------------- DELIVERY CHALLAN ---------------- */
  function genChal(id) {
    var db = rDB(), c = db.challans.find(function (x) { return x.id === id; }); if (!c) return null;
    var co = company(db.settings), items = c.items || [], totalQty = items.reduce(function (a, i) { return a + N(i.qty || 1); }, 0);
    var sale = /sale/i.test(c.purpose || ""), ret = /return|repair|job work|exhibition/i.test(c.purpose || "");
    var rows = items.map(function (it, i) { return "<tr><td class='c'>" + (i + 1) + "</td><td><b>" + E(it.description || "") + "</b>" + (it.modelNo ? "<div class='sm'>Model / Part: " + E(it.modelNo) + "</div>" : "") + "</td><td class='c'>" + E(it.hsn || "—") + "</td><td class='c'><b>" + N(it.qty || 1) + "</b></td><td class='c'>" + E(it.unit || "Nos") + "</td><td class='c' style='width:70px'></td><td style='width:110px'></td></tr>"; }).join("");
    var st = c.status === "delivered" ? ["Delivered", "#1b9e4b"] : c.status === "dispatched" ? ["Dispatched", "#d9822b"] : c.status === "draft" || !c.status ? ["Draft", "#8a93ad"] : null;
    var chipS = c.status === "delivered" ? "<span class='chip' style='background:#e7f6ec;color:#176b34'>DELIVERED</span>" : c.status === "dispatched" ? "<span class='chip' style='background:#fff3d6;color:#8a5a00'>DISPATCHED</span>" : "<span class='chip' style='background:#eef1f8;color:#5b6685'>DRAFT</span>";
    var body = head(co, "Delivery Challan", sale ? "Goods supplied against order" : "Goods sent, not a sale") +
      meta([["Challan no.", c.challanNo], ["Date", dmy(c.challanDate)], ["Purpose", c.purpose || "—"], ["PO / Ref. no.", c.refNo || "—"]]) +
      "<div class='pty'>" + party("Deliver to (consignee)", c.customer, [c.site ? "📍 " + E(c.site) : "", c.contactPerson ? "<b>Attn:</b> " + E(c.contactPerson) + (c.designation ? " (" + E(c.designation) + ")" : "") : "", c.clientPhone ? "☎ " + E(c.clientPhone) : "", c.clientGstin ? "<b>GSTIN</b> " + E(c.clientGstin) : "", c.vendorCode ? "<b>Vendor code:</b> " + E(c.vendorCode) : ""]) +
      party("Transport details", c.transportMode || "—", ["<b>Vehicle:</b> " + E(c.vehicleNo || "—"), "<b>Transporter:</b> " + E(c.transporter || "—") + (c.lrNo ? " &nbsp;·&nbsp; <b>LR:</b> " + E(c.lrNo) : ""), "<b>Driver:</b> " + E(c.driverName || "—"), c.ewayBill ? "<b>E-way bill:</b> " + E(c.ewayBill) : "", "<b>Status:</b> " + chipS]) + "</div>" +
      "<table class='it'><thead><tr><th class='c' style='width:30px'>#</th><th>Description of goods</th><th class='c' style='width:58px'>HSN</th><th class='c' style='width:54px'>Qty sent</th><th class='c' style='width:48px'>Unit</th><th class='c'>Qty received</th><th>Remarks</th></tr></thead><tbody>" + rows +
      "<tr><td></td><td class='r'><b>Total items " + items.length + "</b></td><td></td><td class='c'><b>" + totalQty + "</b></td><td colspan='3'></td></tr></tbody></table>" +
      (c.remarks ? "<div class='card' style='margin-bottom:12px'><div class='l'>Remarks</div><div class='tx'>" + E(c.remarks) + "</div></div>" : "") +
      "<div class='terms'><h4>Declaration</h4><ol>" + (sale ? "<li>Goods are supplied against the order / PO quoted above. The tax invoice follows separately.</li>" : "<li>These goods are sent for “" + E(c.purpose || "") + "” and are not sold. No sale takes place on this challan.</li>") +
      (ret ? "<li>The goods remain the property of " + E(co.name) + " / the owner and are to be returned or reported on after the work.</li>" : "") +
      "<li>Please check the goods at the time of delivery and note any shortage or damage on this challan before signing.</li></ol></div>" +
      sigBoxes(co, "Prepared & dispatched by", "Driver / transporter", "Receiver (goods received in good order)") + verifyQ("DELIVERY CHALLAN|" + (c.challanNo || "") + "|" + dmy(c.challanDate) + "|" + (c.customer || "") + "|Qty " + totalQty + "|" + co.name) + footer(co, "Delivery challan · not a tax invoice");
    return page((c.challanNo || "Challan") + " · Delivery Challan", body, st);
  }

  function install() {
    if (typeof rDB !== "function") return;
    var oq = window.genQuotDoc, oi = window.genInvDoc, oc = window.genChallanDoc;       // the old formats stay as a fallback if anything goes wrong
    window.genQuotDoc = function (id) { try { return genQuot(id); } catch (e) { console.error(e); return oq ? oq(id) : null; } };
    window.genInvDoc = function (id) { try { return genInv(id); } catch (e) { console.error(e); return oi ? oi(id) : null; } };
    window.genChallanDoc = function (id) { try { return genChal(id); } catch (e) { console.error(e); return oc ? oc(id) : null; } };
    loadLogo();
    window.__docsX = { words: words, intra: intra };
  }
  if (document.readyState === "complete") install(); else window.addEventListener("load", install);
})();
