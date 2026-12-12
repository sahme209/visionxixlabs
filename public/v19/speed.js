/*! V19 Speed Insights and custom events. Measures Core Web Vitals (LCP, INP, CLS, FCP, TTFB) in this visitor's
 * browser and sends the numbers once, when the page is hidden. Also gives the page window.v19.track(name, props) to
 * count what visitors do (at most 50 events per page load). No cookies, no storage, no ids: only the page path,
 * desktop or mobile, the numbers and the event's own name and properties.
 * Add: <script defer src="https://visionxixlabs.com/v19/speed.js" data-app="APP_ID"></script> */
(function () {
  var s = document.currentScript;
  if (!s || !navigator.sendBeacon || !window.URL) return;
  var app = s.getAttribute("data-app");
  if (!app) return;
  var endpoint, events;
  try { endpoint = new URL("/api/hosting/vitals", s.src).href; events = new URL("/api/hosting/events", s.src).href; } catch (e) { return; }
  var mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || "");
  var tracked = 0;
  function track(name, props) {
    if (typeof name !== "string" || tracked >= 50) return;
    tracked++;
    try {
      navigator.sendBeacon(events, new Blob([JSON.stringify({ a: app, p: location.pathname, d: mobile ? "m" : "d", e: name, x: props && typeof props === "object" ? props : {} })], { type: "text/plain" }));
    } catch (e) { /* nothing to do */ }
  }
  // Calls made before this script loaded (window.v19.q, from the optional stub) are sent now.
  var queued = window.v19 && window.v19.q;
  window.v19 = window.v19 || {};
  window.v19.track = track;
  if (queued && queued.length) for (var qi = 0; qi < queued.length; qi++) track(queued[qi][0], queued[qi][1]);
  if (!window.PerformanceObserver) return;
  var m = {}, sent = false, lcpDone = false;
  var nav = performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
  var act = nav && nav.activationStart > 0 ? nav.activationStart : 0;
  function watch(type, cb, extra) {
    try {
      var o = { type: type, buffered: true };
      if (extra) for (var k in extra) o[k] = extra[k];
      new PerformanceObserver(function (list) { cb(list.getEntries()); }).observe(o);
    } catch (e) { /* not supported in this browser */ }
  }
  if (nav && nav.responseStart > 0) m.TTFB = Math.max(0, nav.responseStart - act);
  watch("paint", function (es) {
    for (var i = 0; i < es.length; i++) if (es[i].name === "first-contentful-paint") m.FCP = Math.max(0, es[i].startTime - act);
  });
  watch("largest-contentful-paint", function (es) {
    if (!lcpDone && es.length) m.LCP = Math.max(0, es[es.length - 1].startTime - act);
  });
  // The largest paint is final once the visitor interacts.
  ["keydown", "pointerdown"].forEach(function (t) { addEventListener(t, function () { lcpDone = true; }, { once: true, capture: true }); });
  var cls = 0, win = 0, first = 0, last = 0;
  watch("layout-shift", function (es) {
    for (var i = 0; i < es.length; i++) {
      var e = es[i];
      if (e.hadRecentInput) continue;
      if (win && e.startTime - last < 1000 && e.startTime - first < 5000) win += e.value; else { win = e.value; first = e.startTime; }
      last = e.startTime;
      if (win > cls) cls = win;
    }
    m.CLS = cls;
  });
  var inter = {};
  watch("event", function (es) {
    for (var i = 0; i < es.length; i++) {
      var e = es[i];
      if (e.interactionId) inter[e.interactionId] = Math.max(inter[e.interactionId] || 0, e.duration);
    }
    var v = [];
    for (var k in inter) v.push(inter[k]);
    v.sort(function (a, b) { return b - a; });
    // The slowest interaction, ignoring one in every 50 on long visits.
    if (v.length) m.INP = v[Math.min(v.length - 1, Math.floor(v.length / 50))];
  }, { durationThreshold: 40 });
  function send() {
    if (sent) return;
    var any = false;
    for (var k in m) any = true;
    if (!any) return;
    sent = true;
    try {
      navigator.sendBeacon(endpoint, new Blob([JSON.stringify({ a: app, p: location.pathname, d: mobile ? "m" : "d", m: m })], { type: "text/plain" }));
    } catch (e) { /* nothing to do */ }
  }
  addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") send(); });
  addEventListener("pagehide", send);
})();
