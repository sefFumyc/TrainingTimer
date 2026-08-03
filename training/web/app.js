// State machine
const STATE = { STOPPED: 0, PREP: 1, TRAIN: 2, WAIT: 3, REST: 4 };
let state = STATE.STOPPED;
let paused = false;
let currentSession = 0;
let timeLeft = 0;
let prepLeft = 0;
let restLeft = 0;
let timerInterval = null;
let presetsData = { last_selected_preset: "", presets: {} };
let currentPreset = "";
let chartInstance = null;
let analysisVisible = false;

const DEFAULT_SENS = 0.3;
const DEFAULT_TARGET = 0.6827;

// Audio context for beeps
let audioCtx = null;
function initAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
}
function playBeepAt(freq, duration, when) {
  try {
    initAudio();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.frequency.value = freq;
    gain.gain.value = 0.3;
    const t = when ?? audioCtx.currentTime;
    osc.start(t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    osc.stop(t + duration);
    return osc;
  } catch(e) { return null; }
}
function beepDu() { return playBeepAt(TrainingBeeps.SHORT_BEEP_FREQ, TrainingBeeps.SHORT_BEEP_DUR); }
function beepDi() { return playBeepAt(TrainingBeeps.LONG_BEEP_FREQ, TrainingBeeps.LONG_BEEP_DUR); }

// Countdown beeps are scheduled on the audio clock when the countdown starts
// (see docs/adr/0001), anchored to the predicted zero tick of the countdown,
// so the long start beep rings exactly when the countdown ends.
let beepNodes = [];
function cancelCountdownBeeps() {
  for (const n of beepNodes) { try { n.stop(); } catch(e) {} }
  beepNodes = [];
}
function scheduleCountdownBeeps(secondsLeft) {
  cancelCountdownBeeps();
  try { initAudio(); } catch(e) { return; }
  if (!audioCtx) return;
  const wallNow = Date.now();
  const audioOffset = audioCtx.currentTime - wallNow / 1000;
  const zeroWallMs = TrainingBeeps.computeZeroTickWall(timerStartWall, wallNow, secondsLeft);
  const zeroAudio = audioOffset + zeroWallMs / 1000;
  const t0 = zeroAudio - secondsLeft;
  for (const item of TrainingBeeps.computeCountdownBeepSchedule(secondsLeft, t0)) {
    const osc = playBeepAt(item.freq, item.dur, item.t);
    if (osc) beepNodes.push(osc);
  }
}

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
let timerStartWall = 0;
function stopTimer() { if (timerInterval) { clearInterval(timerInterval); timerInterval = null; } }
function startTimer() { stopTimer(); timerStartWall = Date.now(); timerInterval = setInterval(tick, 1000); }

function tick() {
  if (paused) return;
  switch (state) {
    case STATE.PREP:
      prepLeft--;
      if (prepLeft > 0) { statusText.textContent = "准备开始... " + prepLeft + "s"; }
      else { startSession(); }
      break;
    case STATE.TRAIN:
      if (timeLeft > 0) {
        timeLeft--;
        progressFill.style.width = (timeLeft / parseInt(sessionDuration.value) * 100) + "%";
        statusText.textContent = "组 " + currentSession + " - " + timeLeft + "s";
        if (timeLeft <= 3 && timeLeft > 0) beepDu();
        if (timeLeft === 0) { beepDi(); onSessionEnd(); }
      }
      break;
    case STATE.REST:
      restLeft--;
      statusText.textContent = "休息中 (" + restLeft + "s)...";
      if (restLeft === 0) startSession();
      break;
  }
}

function startSession() {
  state = STATE.TRAIN;
  timeLeft = parseInt(sessionDuration.value);
  progressFill.style.width = "100%";
  statusText.textContent = "组 " + currentSession + " - " + timeLeft + "s";
}

function onSessionEnd() {
  state = STATE.WAIT;
  rateInput.value = "";
  btnUndo.classList.add("hidden");
  inputArea.classList.remove("hidden");
  statusText.textContent = "等待输入成功率";
  statusText.style.color = "#e67e22";
}

function startRest() {
  state = STATE.REST;
  restLeft = parseInt(restDuration.value);
  scheduleCountdownBeeps(restLeft);
  statusText.textContent = "休息中 (" + restLeft + "s)...";
}

// Main control
btnMain.onclick = () => {
  if (state === STATE.STOPPED) {
    const presetKeys = Object.keys(presetsData.presets);
    if (presetKeys.length === 0) return alert("请至少新建一个项目");
    if (!currentPreset) return alert("请至少选择一个项目");
    if (!valInput.value || isNaN(parseFloat(valInput.value))) return alert("请在难度框输入一个初始数字");
    currentSession = 1;
    btnMain.textContent = "停止训练";
    paused = false;
    inputArea.classList.add("hidden");
    disableConfig(true);
    state = STATE.PREP;
    prepLeft = TrainingBeeps.COUNTDOWN_BEEPS;
    statusText.textContent = "准备开始... " + TrainingBeeps.COUNTDOWN_BEEPS + "s";
    statusText.style.color = "";
    startTimer();
    scheduleCountdownBeeps(TrainingBeeps.COUNTDOWN_BEEPS);
  } else {
    state = STATE.STOPPED;
    paused = false;
    stopTimer();
    cancelCountdownBeeps();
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
  if (state === STATE.STOPPED || state === STATE.WAIT) return;
  paused = !paused;
  if (paused) cancelCountdownBeeps();
  else if (state === STATE.PREP) scheduleCountdownBeeps(prepLeft);
  else if (state === STATE.REST) scheduleCountdownBeeps(restLeft);
  btnPause.textContent = paused ? "继续" : "暂停";
};

btnUndo.onclick = async () => {
  if (state !== STATE.REST && state !== STATE.STOPPED) return;
  cancelCountdownBeeps();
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
    const wasStopped = state === STATE.STOPPED;
    if (!wasStopped) currentSession--;
    state = STATE.WAIT;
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
    if (currentSession < parseInt(totalSessions.value)) {
      currentSession++;
      startRest();
    } else {
      state = STATE.STOPPED;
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
