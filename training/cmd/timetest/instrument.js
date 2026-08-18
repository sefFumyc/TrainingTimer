// Forensic instrumentation injected into the REAL app page (cmd/timetest -app).
// Watches the user-visible second counter, records Date.now() clock jumps and
// long tasks, and auto-drives one full training run (create preset -> start ->
// submit -> finish) so the trace is reproducible without manual interaction.
(function () {
  var sam = [];
  var from = performance.now();
  var lastShown = null;
  var lastAt = from;
  var prevDate = Date.now();
  var prevPerf = performance.now();
  var presetName = "__measure__";
  var CFG = { total_sessions: 3, session_duration: 30, rest_duration: 10, slider_mode: 0, sensitivity: 0.3, target_rate: 0.6827 };
  var finished = false;

  function push(o) {
    o.t = Math.round(performance.now() - from);
    sam.push(o);
    if (sam.length > 20000) flush();
  }
  function flush() {
    if (!sam.length) return;
    var b = JSON.stringify({ samples: sam });
    sam = [];
    try { fetch("/api/measure", { method: "POST", headers: {"Content-Type":"application/json"}, body: b }); } catch (e) {}
  }
  function post(obj, cb) {
    var ok = false;
    fetch("/api/measure", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(obj) })
      .then(function () { ok = true; if (cb) cb(); })
      .catch(function () {});
    return ok;
  }
  function flushDone(tries) {
    post({ samples: sam, done: true }, function () { sam = []; });
    sam = [];
    if (tries > 0) setTimeout(function () { flushDone(tries - 1); }, 2000);
  }
  window.addEventListener("error", function (e) { post({ x: "err:" + e.message }); });
  window.addEventListener("unhandledrejection", function (e) { post({ x: "rej:" + String(e.reason) }); });

  // Watch the user-visible counter: record how long each displayed second lasts.
  setInterval(function () {
    var nowPerf = performance.now();
    var el = document.getElementById("status-text");
    var shown = el ? el.textContent : null;
    if (shown !== lastShown) {
      if (lastShown !== null) push({ d: Math.round(nowPerf - lastAt), b: shown });
      lastShown = shown;
      lastAt = nowPerf;
    }
    var dDate = Date.now() - prevDate;
    var dPerf = nowPerf - prevPerf;
    if (Math.abs(dDate - dPerf) > 300) push({ j: Math.round(dDate - dPerf) });
    prevDate = Date.now();
    prevPerf = nowPerf;
  }, 100);

  // Long tasks (>50ms main-thread blocks).
  try {
    new PerformanceObserver(function (list) {
      var le = list.getEntries();
      for (var i = 0; i < le.length; i++) push({ l: Math.round(le[i].duration) });
    }).observe({ entryTypes: ["longtask"] });
  } catch (e) {}

  setInterval(flush, 10000);

  // ---- auto-drive: set up the preset once, then reload into a full run ----
  function setupPreset(done) {
    fetch("/api/presets").then(function (r) { return r.json(); }).then(function (data) {
      if (!data.presets[presetName]) {
        data.presets[presetName] = CFG;
        data.last_selected_preset = presetName;
        return fetch("/api/presets", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(data) });
      }
      return null;
    }).then(function () { done(); }).catch(function () { done(); });
  }

  if (!location.search.includes("driven")) {
    setupPreset(function () { location.href = location.pathname + "?driven=1"; });
  } else {
    setInterval(function () {
      var btn = document.getElementById("btn-main");
      var st = document.getElementById("status-text");
      var sel = document.getElementById("preset-select");
      if (!btn || !st || !sel || finished) return;
      var stText = (st.textContent || "").trim();
      if (stText === "全部训练已完成") {
        if (!finished) { finished = true; post({ x: "completed" }); setTimeout(function () { flushDone(60); }, 300); }
        return;
      }
      if (sel.children.length && btn.textContent.trim() === "开始训练") {
        btn.click();
        return;
      }
      var inputArea = document.getElementById("input-area");
      if (inputArea && !inputArea.classList.contains("hidden")) {
        var rate = document.getElementById("rate-input");
        if (rate) rate.value = "85";
        document.getElementById("btn-submit").click();
      }
    }, 300);
  }
})();