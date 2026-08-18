// State machine: pure timing engine + single interval driver (see
// docs/adr/0005). The embedded window (WebView2) has no hidden-tab state, so
// the page's own 1s interval keeps real time; wall-clock reconciliation makes
// any freeze/sleep/suspend jump straight to the true state (catch-up).
const STATE = ENGINE.STATE;
const engine = ENGINE.createEngine();
const clock = ENGINE.createClock();
let presetsData = { last_selected_preset: "", presets: {} };
let currentPreset = "";
let chartInstance = null;
let analysisVisible = false;

const DEFAULT_SENS = 0.3;
const DEFAULT_TARGET = 0.6827;

// Countdown / beep configuration
const COUNTDOWN_BEEPS = 5;
const SHORT_BEEP_FREQ = 800;
const SHORT_BEEP_DUR = 0.15;
const LONG_BEEP_FREQ = 1200;
const LONG_BEEP_DUR = 0.3;

// Audio context for beeps. Beeps are played at `audioCtx.currentTime` — the
// moment they should ring — rather than pre-scheduled on an absolute clock
// (see docs/adr/0002): pre-scheduled future osc.start(t) events stay silent
// in some browsers, while playing at currentTime is reliable everywhere.
let audioCtx = null;
function initAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") { const p = audioCtx.resume(); if (p && p.catch) p.catch(() => {}); }
}
function playBeepAt(freq, duration) {
  try {
    initAudio();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.frequency.value = freq;
    gain.gain.value = 0.3;
    const t = audioCtx.currentTime;
    osc.start(t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.stop(t + duration);
  } catch(e) {}
}
function beepDu() { playBeepAt(SHORT_BEEP_FREQ, SHORT_BEEP_DUR); }
function beepDi() { playBeepAt(LONG_BEEP_FREQ, LONG_BEEP_DUR); }

// DOM refs
const $ = (id) => document.getElementById(id);
const presetSelect = $("preset-select");
const presetNewName = $("preset-new-name");
const totalSessions = $("total-sessions");
const sessionDuration = $("session-duration");
const restDuration = $("rest-duration");
const sensInput = $("sens-input");
const targetInput = $("target-input");
const valInput = $("val-input");
const statusText = $("status-text");
const progressFill = $("progress-fill");
const inputArea = $("input-area");
const rateInput = $("rate-input");
const btnMain = $("btn-main");
const btnPause = $("btn-pause");
const btnSubmit = $("btn-submit");
const btnUndo = $("btn-undo");
const btnCopy = $("btn-copy-val");
const btnNewPreset = $("btn-new-preset");
const btnDeletePreset = $("btn-delete-preset");
const btnAnalysis = $("btn-analysis");
const btnModeDirect = $("mode-direct");
const btnModeInverse = $("mode-inverse");
const analysisModal = $("analysis-modal");
const chartCanvas = $("chart-canvas");
const chartXMode = $("chart-x-mode");
const chartYKey = $("chart-y-key");
const chkSkipEmpty = $("chk-skip-empty");
const btnCloseAnalysis = $("btn-close-analysis");

// Mode
function getMode() { return btnModeDirect.classList.contains("active") ? 0 : 1; }
btnModeDirect.onclick = () => { btnModeDirect.classList.add("active"); btnModeInverse.classList.remove("active"); scheduleSave(); };
btnModeInverse.onclick = () => { btnModeInverse.classList.add("active"); btnModeDirect.classList.remove("active"); scheduleSave(); };

// Auto-save settings with 500ms debounce
let saveTimer = null;
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!currentPreset) return;
    saveCurrentConfigToPreset(currentPreset);
    savePresetsToServer();
  }, 500);
}

// Presets
async function loadPresets() {
  const res = await fetch("/api/presets");
  const data = await res.json();
  presetsData = data;
  currentPreset = data.last_selected_preset || "";
  renderPresetSelect();
  presetSelect.value = currentPreset;
  if (currentPreset) switchPreset(currentPreset);
}
function renderPresetSelect() {
  presetSelect.innerHTML = "";
  for (const name of Object.keys(presetsData.presets)) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    presetSelect.appendChild(opt);
  }
}
function saveCurrentConfigToPreset(name) {
  presetsData.presets[name] = {
    total_sessions: parseInt(totalSessions.value),
    session_duration: parseInt(sessionDuration.value),
    rest_duration: parseInt(restDuration.value),
    slider_mode: getMode(),
    sensitivity: parseFloat(sensInput.value),
    target_rate: parseFloat(targetInput.value)
  };
}
async function savePresetsToServer() {
  await fetch("/api/presets", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(presetsData) });
}
function switchPreset(name) {
  currentPreset = name || "";
  presetsData.last_selected_preset = currentPreset;
  presetSelect.value = currentPreset;
  btnUndo.classList.add("hidden");
  if (!currentPreset) return;
  const p = presetsData.presets[name];
  if (p) {
    totalSessions.value = p.total_sessions;
    sessionDuration.value = p.session_duration;
    restDuration.value = p.rest_duration;
    sensInput.value = p.sensitivity ?? DEFAULT_SENS;
    targetInput.value = p.target_rate ?? DEFAULT_TARGET;
    if (p.slider_mode === 1) { btnModeDirect.classList.remove("active"); btnModeInverse.classList.add("active"); }
    else { btnModeDirect.classList.add("active"); btnModeInverse.classList.remove("active"); }
  }
  loadLastVal(name);
}
async function loadLastVal(preset) {
  const res = await fetch("/api/data?preset=" + encodeURIComponent(preset));
  const data = await res.json();
  if (data && data.length > 0) {
    valInput.value = data[data.length - 1].next_val;
  } else if (!valInput.value) {
    valInput.value = "1.0";
  }
}

totalSessions.oninput = scheduleSave;
sessionDuration.oninput = scheduleSave;
restDuration.oninput = scheduleSave;

function filterDecimal(el) {
  let v = el.value.replace(/[^0-9.]/g, "");
  const dot = v.indexOf(".");
  if (dot !== -1) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, "");
  el.value = v;
}
sensInput.oninput = () => { filterDecimal(sensInput); scheduleSave(); };
targetInput.oninput = () => { filterDecimal(targetInput); scheduleSave(); };

presetSelect.onchange = () => {
  const name = presetSelect.value;
  if (!name) { currentPreset = ""; return; }
  switchPreset(name);
};
btnNewPreset.onclick = async () => {
  let name = presetNewName.value.trim();
  if (!name) return alert("项目名称不能为空");
  if (presetsData.presets[name]) return alert("项目已存在");
  if (currentPreset) saveCurrentConfigToPreset(currentPreset);
  presetsData.presets[name] = { total_sessions: 12, session_duration: 60, rest_duration: 15, slider_mode: 0, sensitivity: DEFAULT_SENS, target_rate: DEFAULT_TARGET };
  presetsData.last_selected_preset = name;
  await savePresetsToServer();
  renderPresetSelect();
  switchPreset(name);
  presetNewName.value = "";
};
btnDeletePreset.onclick = async () => {
  const name = presetSelect.value;
  if (!name || !presetsData.presets[name]) return;
  if (!confirm("确定删除项目【" + name + "】吗？（不会删除训练数据文件）")) return;
  delete presetsData.presets[name];
  if (presetsData.last_selected_preset === name) presetsData.last_selected_preset = "";
  await savePresetsToServer();
  renderPresetSelect();
  const keys = Object.keys(presetsData.presets);
  if (keys.length > 0) switchPreset(keys[0]);
  else switchPreset("");
};

// Copy
btnCopy.onclick = () => {
  navigator.clipboard.writeText(valInput.value).then(() => {
    btnCopy.textContent = "已复制";
    setTimeout(() => { btnCopy.textContent = "复制"; }, 1000);
  });
};

// Chart
async function updateChart() {
  const res = await fetch("/api/data?preset=" + encodeURIComponent(currentPreset));
  const allData = await res.json();
  if (!allData || allData.length === 0) { destroyChart(); $("days-counter").textContent = ""; return; }

  const days = new Set(allData.map(d => d.date.split(" ")[0]));
  $("days-counter").textContent = "已训练 " + days.size + " 天";

  const xMode = parseInt(chartXMode.value);
  const yKey = chartYKey.value;
  let labels, values, hoverDates;

  if (xMode === 0) {
    labels = allData.map((_, i) => "第" + (i + 1) + "次");
    values = allData.map(d => yKey === "rate" ? d.rate : d[yKey]);
    hoverDates = allData.map(d => d.date);
  } else {
    const dateMap = {};
    for (const d of allData) {
      const day = d.date.split(" ")[0];
      if (!dateMap[day]) dateMap[day] = [];
      dateMap[day].push(yKey === "rate" ? d.rate : d[yKey]);
    }
    const sortedDates = Object.keys(dateMap).sort();
    const skipEmpty = chkSkipEmpty.checked;
    let plotDates, plotValues;
    if (skipEmpty) {
      plotDates = sortedDates;
      plotValues = sortedDates.map(d => dateMap[d].reduce((a,b) => a+b, 0) / dateMap[d].length);
    } else {
      const minDate = new Date(sortedDates[0]);
      const maxDate = new Date(sortedDates[sortedDates.length - 1]);
      plotDates = [];
      plotValues = [];
      const cursor = new Date(minDate);
      while (cursor <= maxDate) {
        const ds = cursor.toISOString().split("T")[0];
        plotDates.push(ds);
        if (dateMap[ds]) plotValues.push(dateMap[ds].reduce((a,b) => a+b, 0) / dateMap[ds].length);
        else plotValues.push(null);
        cursor.setDate(cursor.getDate() + 1);
      }
    }
    labels = plotDates.map(d => {
      const parts = d.split("-");
      return parts[1] + "/" + parts[2];
    });
    values = plotValues;
    hoverDates = plotDates;
  }

  destroyChart();

  const isInverse = presetsData.presets[currentPreset]?.slider_mode === 1;

  const ctx = chartCanvas.getContext("2d");
  chartInstance = new Chart(ctx, {
    type: "line",
    data: {
      labels: labels,
      datasets: [{
        label: yKey,
        data: values,
        borderColor: "#2980b9",
        backgroundColor: "rgba(41, 128, 185, 0.1)",
        pointBackgroundColor: "#2980b9",
        pointRadius: 5,
        fill: true,
        spanGaps: xMode === 1 && !chkSkipEmpty.checked
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        tooltip: {
          callbacks: {
            title: function(items) {
              const idx = items[0].dataIndex;
              return hoverDates[idx] ? "日期: " + hoverDates[idx] : labels[idx];
            }
          }
        }
      },
      scales: {
        y: { beginAtZero: false, reverse: isInverse },
        x: { ticks: { maxRotation: 45 } }
      }
    }
  });
}
function destroyChart() {
  if (chartInstance) { chartInstance.destroy(); chartInstance = null; }
}

chartXMode.onchange = () => { chkSkipEmpty.parentElement.style.display = chartXMode.value === "1" ? "" : "none"; updateChart(); };
chkSkipEmpty.onchange = updateChart;
chartYKey.onchange = updateChart;

// Analysis modal
btnAnalysis.onclick = () => { analysisModal.classList.remove("hidden"); document.body.style.overflow = "hidden"; setTimeout(updateChart, 100); };
btnCloseAnalysis.onclick = () => { analysisModal.classList.add("hidden"); document.body.style.overflow = ""; };
analysisModal.onclick = (e) => { if (e.target === analysisModal) { analysisModal.classList.add("hidden"); document.body.style.overflow = ""; } };

// Timer
function currentCfg() {
  return {
    sessionDuration: parseInt(sessionDuration.value),
    restDuration: parseInt(restDuration.value),
    prepCount: COUNTDOWN_BEEPS
  };
}
function startTimer() {
  stopTimer();
ENGINE.clockReset(clock, performance.now(), Date.now());
  mainTimer = setInterval(onTick, 1000);
}
function stopTimer() {
  if (mainTimer) { clearInterval(mainTimer); mainTimer = null; }
}

// Single driver: the visible page's own interval (see docs/adr/0006).
// Fires never lose time: the float accumulator steps real seconds exactly
// (walk), recovers small jank silently (catchup), and fast-forwards fully
// silent after sleep (freeze).
let mainTimer = null;

function onTick() {
  if (engine.paused || engine.state === STATE.STOPPED) return;
  const t = ENGINE.clockTick(clock, performance.now(), Date.now());
  if (t.steps <= 0) return;
  for (let i = 0; i < t.steps; i++) applyStep(ENGINE.step(engine, currentCfg(), t.mode));
}

function applyStep(ev) {
  if (ev.beep === "short") beepDu();
  else if (ev.beep === "long") beepDi();
  if (ev.status !== null) {
    statusText.textContent = ev.status;
    statusText.style.color = "";
  }
if (ev.progress !== null) progressFill.style.width = ev.progress + "%";
  // No clock reset on phase boundaries: the accumulator must stay continuous.
  // Re-anchoring mid-interval-phase makes the next delivery land before the
  // anchor, producing steps=0 and a visibly stuck second (see docs/adr/0006).
  if (ev.sessionStart) btnUndo.classList.add("hidden");
  if (ev.sessionEnd) {
    rateInput.value = "";
    inputArea.classList.remove("hidden");
    statusText.style.color = "#e67e22";
  }
}

// Main control
btnMain.onclick = () => {
  if (engine.state === STATE.STOPPED) {
    const presetKeys = Object.keys(presetsData.presets);
    if (presetKeys.length === 0) return alert("请至少新建一个项目");
    if (!currentPreset) return alert("请至少选择一个项目");
    if (!valInput.value || isNaN(parseFloat(valInput.value))) return alert("请在难度框输入一个初始数字");
    ENGINE.setPaused(engine, false);
    inputArea.classList.add("hidden");
    disableConfig(true);
    btnMain.textContent = "停止训练";
    btnUndo.classList.add("hidden");
    applyStep(ENGINE.startRun(engine, COUNTDOWN_BEEPS));
    startTimer();
  } else {
    ENGINE.stopRun(engine);
    stopTimer();
    inputArea.classList.add("hidden");
    btnUndo.classList.add("hidden");
    btnMain.textContent = "开始训练";
    statusText.textContent = "训练已停止";
    statusText.style.color = "";
    progressFill.style.width = "0%";
    disableConfig(false);
  }
};

btnPause.onclick = () => {
  if (engine.state === STATE.STOPPED || engine.state === STATE.WAIT) return;
  ENGINE.setPaused(engine, !engine.paused);
  btnPause.textContent = engine.paused ? "继续" : "暂停";
  if (engine.paused) stopTimer();
  else startTimer();
};

btnUndo.onclick = async () => {
  if (engine.state !== STATE.REST && engine.state !== STATE.STOPPED) return;
  try {
    const res = await fetch("/api/undo", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ preset: currentPreset })
    });
    if (!res.ok) return;
    const data = await res.json();
    const oldVal = data.old_val;
    const oldRate = data.rate * 100;
    valInput.value = oldVal;
    const wasStopped = engine.state === STATE.STOPPED;
    if (!wasStopped) engine.session--;
    ENGINE.setWait(engine);
    if (wasStopped) stopTimer();
    rateInput.value = oldRate;
    inputArea.classList.remove("hidden");
    btnUndo.classList.add("hidden");
    rateInput.select();
    statusText.textContent = "等待输入成功率";
    statusText.style.color = "#e67e22";
    if (wasStopped) {
      btnMain.textContent = "停止训练";
      disableConfig(true);
    }
  } catch(e) { /* ignore */ }
};

btnSubmit.onclick = async () => {
  const rawRate = parseFloat(rateInput.value);
  if (isNaN(rawRate)) return;
  const oldVal = parseFloat(valInput.value);
  const mode = getMode();
  try {
    const res = await fetch("/api/submit", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({ preset: currentPreset, rate: rawRate / 100, old_val: oldVal, mode: mode })
    });
    const data = await res.json();
    valInput.value = data.next_val;
    inputArea.classList.add("hidden");
    btnUndo.classList.remove("hidden");
    statusText.style.color = "";
    if (engine.session < parseInt(totalSessions.value)) {
      engine.session++;
      applyStep(ENGINE.startRest(engine, currentCfg()));
    } else {
      ENGINE.stopRun(engine);
      stopTimer();
      btnMain.textContent = "开始训练";
      statusText.textContent = "全部训练已完成";
      progressFill.style.width = "0%";
      disableConfig(false);
      if (analysisVisible || !analysisModal.classList.contains("hidden")) updateChart();
    }
  } catch(e) {
    alert("提交失败: " + e.message);
  }
};

function disableConfig(disabled) {
  const els = [presetSelect, btnNewPreset, btnDeletePreset, btnAnalysis, btnModeDirect, btnModeInverse, totalSessions, sessionDuration, restDuration, sensInput, targetInput];
  for (const el of els) el.disabled = disabled;
}

// Init
loadPresets();
