// Pure timing state machine. No DOM, no audio, no timers.
// A "step" advances one logical second. step(engine, cfg, mode) where mode
// is "walk" | "catchup" | "freeze" (see docs/adr/0006): catchup recovers
// small jank silently, freeze fast-forwards silently after sleep.
// Timing runs on a single driver: the embedded window's own interval,
// reconciled against wall-clock time (真实计时); gaps never lose time.
(function (global) {
  "use strict";

  const STATE = { STOPPED: "stopped", PREP: "prep", TRAIN: "train", WAIT: "wait", REST: "rest" };

  function createEngine() {
    return {
      state: STATE.STOPPED,
      paused: false,
      session: 0,
      timeLeft: 0,
      prepLeft: 0,
      restLeft: 0
    };
  }

  function emptyEvent() {
    return { beep: null, status: null, progress: null, sessionStart: false, sessionEnd: false, restStart: false };
  }

  // Begin a new run: PREP countdown with an immediate short beep.
  function startRun(engine, prepCount) {
    engine.state = STATE.PREP;
    engine.session = 1;
    engine.timeLeft = 0;
    engine.restLeft = 0;
    engine.prepLeft = prepCount;
    const ev = emptyEvent();
    ev.beep = "short";
    ev.status = "准备开始... " + prepCount + "s";
    return ev;
  }

  function stopRun(engine) {
    engine.state = STATE.STOPPED;
    engine.paused = false;
  }

  function setPaused(engine, paused) {
    engine.paused = paused;
  }

  // Undo lands here: waiting for rate input, timer stays off.
  function setWait(engine) {
    engine.state = STATE.WAIT;
  }

  // Enter REST after a submitted rate.
  function startRest(engine, cfg) {
    engine.state = STATE.REST;
    engine.restLeft = cfg.restDuration;
    const ev = emptyEvent();
    ev.status = "休息中 (" + engine.restLeft + "s)...";
    if (engine.restLeft > 0 && engine.restLeft <= cfg.prepCount) ev.beep = "short";
    ev.restStart = true;
    return ev;
  }

  function beginSession(engine, cfg) {
    engine.state = STATE.TRAIN;
    engine.timeLeft = cfg.sessionDuration;
  }

  // Advance one logical second. Returns an event describing what happened.
  // mode: "walk" (normal — short and long beeps ring), "catchup" (jank
  // recovery — short beeps suppressed, boundary long beep still rings),
  // "freeze" (sleep — fully silent, see docs/adr/0006). `true` is accepted
  // as "freeze" for backward compatibility.
  function step(engine, cfg, mode) {
    if (mode === true) mode = "freeze";
    if (!mode) mode = "walk";
    const ev = emptyEvent();
    if (engine.paused || engine.state === STATE.STOPPED || engine.state === STATE.WAIT) return ev;
    switch (engine.state) {
      case STATE.PREP:
        engine.prepLeft--;
        if (engine.prepLeft > 0) {
          ev.status = "准备开始... " + engine.prepLeft + "s";
          if (mode === "walk") ev.beep = "short";
        } else {
          if (mode !== "freeze") ev.beep = "long";
          beginSession(engine, cfg);
          ev.progress = 100;
          ev.status = "组 " + engine.session + " - " + engine.timeLeft + "s";
          ev.sessionStart = true;
        }
        break;
      case STATE.TRAIN:
        engine.timeLeft--;
        ev.progress = cfg.sessionDuration > 0 ? (engine.timeLeft / cfg.sessionDuration * 100) : 0;
        ev.status = "组 " + engine.session + " - " + engine.timeLeft + "s";
        if (engine.timeLeft > 0) {
          if (engine.timeLeft <= cfg.prepCount && mode === "walk") ev.beep = "short";
        } else {
          if (mode !== "freeze") ev.beep = "long";
          engine.state = STATE.WAIT;
          ev.status = "等待输入成功率";
          ev.sessionEnd = true;
        }
        break;
      case STATE.REST:
        engine.restLeft--;
        ev.status = "休息中 (" + engine.restLeft + "s)...";
        if (engine.restLeft > 0) {
          if (engine.restLeft <= cfg.prepCount && mode === "walk") ev.beep = "short";
        } else {
          if (mode !== "freeze") ev.beep = "long";
          beginSession(engine, cfg);
          ev.progress = 100;
          ev.status = "组 " + engine.session + " - " + engine.timeLeft + "s";
          ev.sessionStart = true;
        }
        break;
    }
    return ev;
  }

  // Wall-clock reconciliation (真实计时). The embedded window's page is
  // always visible, so the interval is the only driver. The clock is a float
  // accumulator: setInterval fires against a nominal schedule, so a delayed
  // fire is followed by a sub-1000ms gap (aligned-snap gaps ~984ms occur even
  // without jank); any drop-based policy loses that time forever, which makes
  // a second visibly stick >1s. The accumulator never loses time. Walk mode
  // steps real seconds; steps>1 in one fire means small jank was recovered —
  // catchup: walk silently (short beeps suppressed, boundary long beep rings);
  // sleep-class gaps fast-forward fully silent (补课, see docs/adr/0006).
  const FREEZE_THRESHOLD_MS = 5000;

  function createClock() {
    return { lastBeatAt: 0, lastWallAt: 0, acc: 0 };
  }

  // now = monotone clock (performance.now()), wallNow = Date.now().
  // The accumulator runs on the monotone clock: Date.now() on this machine
  // gates in ~1s steps (observed), which would freeze steps to 0 then double
  // them (seconds stick then skip). The wall clock is used only to detect
  // sleep/freeze: Date.now() is the one clock that is exact across suspend.
  // Steps are ROUNDED (not floored) so the first delivery after an anchor
  // (which lands ~994-1006ms later, never exactly 1000) never sticks: a
  // sub-1000ms gap would floor to 0 and visibly freeze one second.
  function clockReset(clock, now, wallNow) {
    clock.lastBeatAt = now || 0;
    clock.lastWallAt = wallNow || now || 0;
    clock.acc = 0;
  }

  function clockTick(clock, now, wallNow) {
    if (clock.lastBeatAt === 0) {
      clock.lastBeatAt = now;
      clock.lastWallAt = wallNow || now;
      return { steps: 0, mode: "walk" };
    }
    const wall = wallNow || now;
    const wallGap = wall - clock.lastWallAt;
    const gap = now - clock.lastBeatAt;
    clock.lastBeatAt = now;
    clock.lastWallAt = wall;
    if (wallGap > FREEZE_THRESHOLD_MS) {
      clock.acc = 0;
      return { steps: Math.floor(wallGap / 1000), mode: "freeze" };
    }
    clock.acc += gap / 1000;
    const steps = Math.round(clock.acc + 1e-9);
    clock.acc -= steps;
    return { steps: steps, mode: steps > 1 ? "catchup" : "walk" };
  }

  const ENGINE = { STATE: STATE, FREEZE_THRESHOLD_MS: FREEZE_THRESHOLD_MS, createEngine: createEngine, startRun: startRun, stopRun: stopRun, setPaused: setPaused, setWait: setWait, startRest: startRest, step: step, createClock: createClock, clockReset: clockReset, clockTick: clockTick };

  if (typeof module !== "undefined" && module.exports) module.exports = ENGINE;
  else global.ENGINE = ENGINE;
})(typeof window !== "undefined" ? window : globalThis);
