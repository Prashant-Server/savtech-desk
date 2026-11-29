/* Links Service Reports to the Price Desk: spare names from the Price Desk appear in the report's spare picker for everyone.
   Prices are only sent by the server to owner, site in-charge and finance, so an engineer never receives them. */
(function () {
  "use strict";
  if (!window.__srm) return;
  var list = [], byName = {}, busy = false;
  function money(n) { return "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 }); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function label(s) {
    var a = [s.category, s.make, s.fits].filter(Boolean).join(" · ");
    if (s.price != null) a += (a ? " · " : "") + "Price Desk " + money(s.price) + (s.gst ? " + " + s.gst + "% GST" : "") + (s.location ? " (" + s.location + ")" : "");
    return a || "Price Desk";
  }
  function fill() {
    var dl = document.getElementById("spareList"); if (!dl || busy || !list.length) return;
    busy = true;
    var have = {}; Array.prototype.forEach.call(dl.options, function (o) { have[o.value.toLowerCase()] = o; });
    list.forEach(function (s) {
      var o = have[s.name.toLowerCase()];
      if (o) { if (s.price != null && o.textContent.indexOf("Price Desk") < 0) o.textContent = (o.textContent ? o.textContent + " · " : "") + "Price Desk " + money(s.price); return; }
      var n = document.createElement("option"); n.value = s.name; n.textContent = label(s); dl.appendChild(n);
    });
    busy = false;
  }
  function load() {
    window.__srm.rest("GET", "spares").then(function (r) { return r.ok ? r.json() : []; }).then(function (a) {
      list = a || []; byName = {}; list.forEach(function (s) { byName[s.name.toLowerCase()] = s; });
      fill(); priceColumn();
    }).catch(function () {});
  }
  /* office roles only: a "Price Desk" column in the Spares catalogue. The server sends no price to engineers, so there is nothing to show them. */
  function priceColumn() {
    var body = document.getElementById("catBody"); if (!body || !list.some(function (s) { return s.price != null; })) return;
    var head = body.parentNode.querySelector("thead tr");
    if (head && !head.querySelector("[data-pd]")) { var th = document.createElement("th"); th.dataset.pd = "1"; th.textContent = "Price Desk (latest)"; head.insertBefore(th, head.lastElementChild); }
    Array.prototype.forEach.call(body.rows, function (tr) {
      if (tr.querySelector("[data-pdc]")) return;
      var inp = tr.querySelector("input"), s = inp && byName[String(inp.value).trim().toLowerCase()];
      var td = document.createElement("td"); td.dataset.pdc = "1"; td.style.whiteSpace = "nowrap";
      td.innerHTML = s && s.price != null ? esc(money(s.price)) + '<div class="hint" style="font-size:11px">' + (s.records > 1 ? esc(money(s.lowest)) + " – " + esc(money(s.highest)) : esc(s.location || "")) + "</div>" : "";
      tr.insertBefore(td, tr.lastElementChild);
    });
  }
  function watch() {
    var dl = document.getElementById("spareList"), cb = document.getElementById("catBody");
    if (dl) new MutationObserver(function () { if (!busy) fill(); }).observe(dl, { childList: true });
    if (cb) new MutationObserver(function () { priceColumn(); }).observe(cb, { childList: true });
  }
  document.addEventListener("DOMContentLoaded", function () { watch(); load(); setInterval(load, 60000); });
})();
