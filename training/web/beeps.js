(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) module.exports = factory();
  else root.TrainingBeeps = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const COUNTDOWN_BEEPS = 5;
  const SHORT_BEEP_FREQ = 800;
  const SHORT_BEEP_DUR = 0.15;
  const LONG_BEEP_FREQ = 1200;
  const LONG_BEEP_DUR = 0.3;

  function computeCountdownBeepSchedule(secondsLeft, t0) {
    const schedule = [];
    const n = Math.max(0, Math.min(COUNTDOWN_BEEPS, secondsLeft));
    for (let i = n; i >= 1; i--) {
      schedule.push({ t: t0 + (secondsLeft - i), freq: SHORT_BEEP_FREQ, dur: SHORT_BEEP_DUR });
    }
    if (n > 0) {
      schedule.push({ t: t0 + secondsLeft, freq: LONG_BEEP_FREQ, dur: LONG_BEEP_DUR });
    }
    return schedule;
  }

  function computeZeroTickWall(gridAnchorMs, nowMs, secondsLeft) {
    const tickMs = 1000;
    const nextGridMs = gridAnchorMs + (Math.floor((nowMs - gridAnchorMs) / tickMs) + 1) * tickMs;
    return nextGridMs + (secondsLeft - 1) * tickMs;
  }

  return {
    computeCountdownBeepSchedule: computeCountdownBeepSchedule,
    computeZeroTickWall: computeZeroTickWall,
    COUNTDOWN_BEEPS: COUNTDOWN_BEEPS,
    SHORT_BEEP_FREQ: SHORT_BEEP_FREQ,
    SHORT_BEEP_DUR: SHORT_BEEP_DUR,
    LONG_BEEP_FREQ: LONG_BEEP_FREQ,
    LONG_BEEP_DUR: LONG_BEEP_DUR
  };
});