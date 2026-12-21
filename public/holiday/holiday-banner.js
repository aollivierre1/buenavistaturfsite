/* Holiday banner — one file, the same on every site.
 *
 * Shows a greeting across the top of the page, signed with THIS site's own
 * address, and takes itself down on schedule. Nothing needs to be removed by
 * hand afterwards.
 *
 *   Merry Christmas   15 Dec – 25 Dec, every year (gone from 26 Dec)
 *   Happy New Year    28 Dec 2026 – 2 Jan 2027    (gone from 3 Jan)
 *
 * Dates are Central time (America/Chicago), checked in the visitor's browser
 * on every page load, so the banner goes at midnight in Texas whether or not
 * the site has been rebuilt.
 *
 * The artwork (christmas.webp / newyear.webp, beside this file) was made in
 * Canva. The New Year artwork says "2027", which is why that window is tied to
 * one year: update the picture and NEW_YEAR below for next season.
 *
 * Use:  <script src="/holiday/holiday-banner.js" data-from="example.com" defer></script>
 *   data-from  the signature. Defaults to the address in the address bar.
 *   data-skip  optional regular expression; paths that match get no banner.
 *
 * To switch it off everywhere on a site: delete the script tag.
 */
(function () {
  "use strict";
  var TIME_ZONE = "America/Chicago";
  var NEW_YEAR = { startYear: 2026 }; // 28 Dec of this year to 2 Jan of the next
  var HOST_ID = "holiday-banner";

  var script =
    document.currentScript ||
    document.querySelector('script[src*="holiday-banner.js"]');
  if (!script || document.getElementById(HOST_ID)) return;

  var skip = script.getAttribute("data-skip");
  try {
    if (skip && new RegExp(skip).test(location.pathname)) return;
  } catch (e) { /* a bad pattern skips nothing */ }

  function centralToday() {
    try {
      var parts = new Intl.DateTimeFormat("en-US", {
        timeZone: TIME_ZONE, year: "numeric", month: "numeric", day: "numeric",
      }).formatToParts(new Date());
      var out = {};
      for (var i = 0; i < parts.length; i++) out[parts[i].type] = +parts[i].value;
      return out;
    } catch (e) {
      var d = new Date();
      return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
    }
  }

  function which(t) {
    if (t.month === 12 && t.day >= 15 && t.day <= 25) return "christmas";
    if (t.year === NEW_YEAR.startYear && t.month === 12 && t.day >= 28) return "newyear";
    if (t.year === NEW_YEAR.startYear + 1 && t.month === 1 && t.day <= 2) return "newyear";
    return "";
  }

  var kind = which(centralToday());
  if (!kind) return;

  var KINDS = {
    christmas: { bg: "#0b2e1f", alt: "Merry Christmas. Wishing you and your family a warm, joyful holiday season." },
    newyear: { bg: "#0a1230", alt: "Happy New Year. Thank you for a great year. Here's to an even better 2027." },
  };
  var k = KINDS[kind];

  var dismissKey = "holiday-banner-closed-" + kind;
  try { if (sessionStorage.getItem(dismissKey)) return; } catch (e) { /* private mode */ }

  var from = (script.getAttribute("data-from") || location.hostname || "").replace(/^www\./, "");
  var base = script.src.replace(/[^/]*$/, "");

  function build() {
    if (!document.body || document.getElementById(HOST_ID)) return;

    var bar = document.createElement("div");
    bar.id = HOST_ID;
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Holiday greeting");
    bar.style.cssText =
      "position:relative;z-index:50;overflow:hidden;text-align:center;margin:0;padding:0 0 9px;" +
      "background:" + k.bg + ";color:#f3e6c4;font:400 13px/1.3 Georgia,'Times New Roman',serif;";

    var art = document.createElement("div");
    art.style.cssText = "display:flex;justify-content:center;overflow:hidden;";
    var img = document.createElement("img");
    img.src = base + kind + ".webp";
    img.alt = k.alt;
    img.width = 1456;
    img.height = 180;
    // Fills the width up to the picture's own size. On a phone it is shown
    // larger than the screen and centred, so the words stay readable and only
    // the decoration at the two ends is cropped.
    img.style.cssText =
      "display:block;flex:none;width:auto;max-width:none;border:0;margin:0;" +
      "height:84px;height:clamp(84px,9.5vw,132px);";
    art.appendChild(img);
    bar.appendChild(art);

    if (from) {
      var sig = document.createElement("p");
      sig.style.cssText =
        "margin:2px 44px 0;padding:0;color:#e3c067;font-style:italic;font-size:14px;letter-spacing:.03em;";
      sig.textContent = "\u2014 From all of us at " + from + " \u2014";
      bar.appendChild(sig);
    }

    var x = document.createElement("button");
    x.type = "button";
    x.setAttribute("aria-label", "Close this greeting");
    x.textContent = "\u00d7";
    x.style.cssText =
      "position:absolute;top:6px;right:8px;width:28px;height:28px;border:0;border-radius:50%;cursor:pointer;" +
      "background:rgba(0,0,0,.35);color:#f3e6c4;font:400 18px/1 Arial,sans-serif;padding:0;";
    bar.appendChild(x);

    // An older greeting already on the page (a site's own one-day bar, or an
    // earlier Christmas script) would make two. This one wins.
    function hideOthers() {
      var olds = document.querySelectorAll("#holidaybar,#xmas-banner-host,#site-notice.is-greeting");
      for (var i = 0; i < olds.length; i++) olds[i].style.display = "none";
    }

    document.body.insertBefore(bar, document.body.firstChild);
    hideOthers();
    setTimeout(hideOthers, 600);
    setTimeout(hideOthers, 2500);

    // A header pinned to the top of the window, or laid over the top of the
    // page, would sit on top of the banner. Push any such header down.
    var pinned = [];
    function findPinned() {
      pinned = [];
      var c = document.querySelectorAll("header,nav,body > div,body > section");
      for (var i = 0; i < c.length && i < 400; i++) {
        var el = c[i];
        if (el === bar || bar.contains(el)) continue;
        var cs = getComputedStyle(el);
        if (cs.position !== "fixed" && cs.position !== "absolute") continue;
        if (cs.position === "absolute" && el.parentNode !== document.body) continue;
        var top = el.hasAttribute("data-hb-top") ? +el.getAttribute("data-hb-top") : parseFloat(cs.top);
        if (isNaN(top) || top > 60 || el.getBoundingClientRect().height > 240) continue;
        el.setAttribute("data-hb-top", top);
        pinned.push(el);
      }
    }
    function place() {
      var gone = !bar.parentNode || bar.style.display === "none";
      var full = gone ? 0 : bar.offsetHeight;
      var show = Math.max(0, full - (window.pageYOffset || 0));
      for (var i = 0; i < pinned.length; i++) {
        // A header laid over the page (absolute) moves down by the whole
        // banner; one pinned to the window (fixed) only by what still shows.
        var abs = getComputedStyle(pinned[i]).position === "absolute";
        pinned[i].style.top = (+pinned[i].getAttribute("data-hb-top") + (abs ? full : show)) + "px";
      }
    }
    function refresh() { findPinned(); place(); }
    refresh();
    img.addEventListener("load", refresh);
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", refresh);
    setTimeout(refresh, 1200);

    x.addEventListener("click", function () {
      bar.style.display = "none";
      place();
      try { sessionStorage.setItem(dismissKey, "1"); } catch (e) { /* private mode */ }
    });
  }

  if (document.body) build();
  else document.addEventListener("DOMContentLoaded", build);
})();
