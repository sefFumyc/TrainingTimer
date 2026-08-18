"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEngine, startRun, stopRun, setPaused, startRest, step, STATE, createClock, clockReset, clockTick } = require("./engine.js");

const cfg = { sessionDuration: 60, restDuration: 15, prepCount: 5 };

function runSteps(engine, n, mode) {
  const evs = [];
  for (let i = 0; i < n; i++) evs.push(step(engine, cfg, mode));
  return evs;
}

function countBeeps(evs, kind) {
  return evs.filter(e => e.beep === kind).length;
}

function landTrained(engine) {
  assert.equal(startRun(engine, cfg.prepCount).status, "准备开始... 5s");
  const evs = runSteps(engine, 5);
  assert.equal(evs[4].beep, "long");
  assert.equal(evs[4].sessionStart, true);
  return evs;
}

test("startRun: PREP with immediate short beep", () => {
  const e = createEngine();
  const ev = startRun(e, cfg.prepCount);
  assert.equal(e.state, STATE.PREP);
  assert.equal(e.session, 1);
  assert.equal(e.prepLeft, 5);
  assert.equal(ev.beep, "short");
  assert.equal(ev.status, "准备开始... 5s");
});

test("PREP countdown: 5 short beeps then 1 long, lands TRAIN with full time", () => {
  const e = createEngine();
  const evs = landTrained(e);
  assert.equal(e.state, STATE.TRAIN);
  assert.equal(e.timeLeft, 60);
  assert.equal(evs[4].progress, 100);
  assert.equal(evs[4].status, "组 1 - 60s");
  assert.equal(countBeeps(evs, "short"), 4);
  assert.equal(countBeeps(evs, "long"), 1);
  assert.equal(countBeeps(evs.slice(0, 4), "short"), 4);
  assert.equal(evs[0].status, "准备开始... 4s");
  assert.equal(evs[3].status, "准备开始... 1s");
});

test("TRAIN 60s: shorts on last 5 seconds, long on end, lands WAIT", () => {
  const e = createEngine();
  landTrained(e);
  const evs = runSteps(e, 55);
  assert.equal(e.timeLeft, 5);
  assert.equal(evs[54].beep, "short");
  const tail = runSteps(e, 5);
  assert.equal(e.state, STATE.WAIT);
  assert.equal(tail[4].sessionEnd, true);
  assert.equal(tail[4].status, "等待输入成功率");
  assert.equal(countBeeps(tail.slice(0, 4), "short"), 4);
  assert.equal(countBeeps(tail.slice(4), "long"), 1);
});

test("WAIT and STOPPED swallow steps", () => {
  const e = createEngine();
  assert.equal(step(e, cfg, false).status, null);
  const evs = landTrained(e);
  runSteps(e, 60);
  assert.equal(e.state, STATE.WAIT);
  const idle = step(e, cfg, false);
  assert.equal(idle.beep, null);
  assert.equal(idle.status, null);
  assert.equal(idle.sessionEnd, false);
});

test("REST 15s: shorts on last 5 seconds, long starts next session", () => {
  const e = createEngine();
  landTrained(e);
  const ev = startRest(e, cfg);
  assert.equal(e.state, STATE.REST);
  assert.equal(e.restLeft, 15);
  assert.equal(ev.beep, null);
  assert.equal(ev.status, "休息中 (15s)...");
  const evs = runSteps(e, 15);
  assert.equal(e.state, STATE.TRAIN);
  assert.equal(e.session, 1);
  assert.equal(e.timeLeft, 60);
  assert.equal(countBeeps(evs.slice(9, 14), "short"), 5);
  assert.equal(evs[14].beep, "long");
  assert.equal(evs[14].sessionStart, true);
});

test("REST shorter than 5s adapts beep count", () => {
  const e = createEngine();
  landTrained(e);
  const shortCfg = { sessionDuration: 60, restDuration: 3, prepCount: 5 };
  const entry = startRest(e, shortCfg);
  assert.equal(entry.beep, "short");
  const evs = runStepsWith(e, 3, shortCfg);
  assert.equal(e.state, STATE.TRAIN);
  assert.equal(countBeeps(evs.slice(0, 2), "short"), 2);
  assert.equal(evs[2].beep, "long");
  assert.equal(evs[2].sessionStart, true);
});

function runStepsWith(engine, n, c) {
  const evs = [];
  for (let i = 0; i < n; i++) evs.push(step(engine, c, false));
  return evs;
}

test("catch-up: 90s silent gap mid-TRAIN lands WAIT with zero beeps", () => {
  const e = createEngine();
  landTrained(e);
  runSteps(e, 30);
  assert.equal(e.timeLeft, 30);
  const evs = runSteps(e, 90, true);
  assert.equal(e.state, STATE.WAIT);
  assert.equal(countBeeps(evs, "short"), 0);
  assert.equal(countBeeps(evs, "long"), 0);
  const end = evs.find(ev => ev.sessionEnd);
  assert.ok(end);
  assert.equal(end.status, "等待输入成功率");
  assert.equal(end.beep, null);
});

test("catch-up across PREP: lands mid-TRAIN, silent start", () => {
  const e = createEngine();
  startRun(e, cfg.prepCount);
  const evs = runSteps(e, 10, true);
  assert.equal(e.state, STATE.TRAIN);
  assert.equal(e.timeLeft, 55);
  const start = evs[4];
  assert.equal(start.sessionStart, true);
  assert.equal(start.beep, null);
  assert.equal(countBeeps(evs, "short"), 0);
});

test("pause freezes the engine, resume continues", () => {
  const e = createEngine();
  landTrained(e);
  const before = e.timeLeft;
  setPaused(e, true);
  const idle = step(e, cfg, false);
  assert.equal(e.timeLeft, before);
  assert.equal(idle.beep, null);
  assert.equal(idle.status, null);
  runSteps(e, 3);
  assert.equal(e.timeLeft, before);
  setPaused(e, false);
  const ev = step(e, cfg, false);
  assert.equal(e.timeLeft, before - 1);
  assert.equal(ev.status, "组 1 - " + (before - 1) + "s");
});

test("stopRun resets to STOPPED", () => {
  const e = createEngine();
  landTrained(e);
  stopRun(e);
  assert.equal(e.state, STATE.STOPPED);
  assert.equal(e.paused, false);
  assert.equal(step(e, cfg, false).status, null);
});

test("freeze: 4s gap steps silently (regression: no clump)", () => {
  const e = createEngine();
  landTrained(e);
  const big = runSteps(e, 4, true);
  assert.equal(countBeeps(big, "short"), 0);
  assert.equal(e.timeLeft, 56);
  const small = step(e, cfg, false);
  assert.equal(small.beep, null);
  assert.equal(e.timeLeft, 55);
});

test("clock: real 30s with jittered beats must produce ~30 steps (regression: 2s-per-second)", () => {
  const clock = createClock();
  clockReset(clock, 1000);
  let now = 1000;
  let steps = 0;
  for (let i = 0; i < 30; i++) {
    now += i % 2 ? 1010 : 990;
    steps += clockTick(clock, now).steps;
  }
  assert.ok(steps >= 29, "30 real seconds produced only " + steps + " steps (countdown runs slow)");
  assert.ok(steps <= 31, "30 real seconds produced " + steps + " steps (countdown runs fast)");
});

test("clock: long-run accuracy under jitter", () => {
  const clock = createClock();
  clockReset(clock, 0);
  let now = 0;
  let steps = 0;
  for (let i = 0; i < 1000; i++) {
    now += 1000 + ((i * 37) % 31) - 15;
    steps += clockTick(clock, now).steps;
  }
  assert.ok(steps >= 998, "expected ~1000s, got " + steps);
  assert.ok(steps <= 1002, "expected ~1000s, got " + steps);
});

test("clock: sleep-gap fast-forwards silently (freeze mode)", () => {
  const clock = createClock();
  clockReset(clock, 1000);
  const t = clockTick(clock, 1000 + 3600000);
  assert.equal(t.steps, 3600);
  assert.equal(t.mode, "freeze");
});

test("clock: burst recovers real time in one catchup fire (no loss)", () => {
  const clock = createClock();
  clockReset(clock, 1000);
  const gaps = [1000, 1000, 3000, 1000, 1000, 1000];
  let now = 1000;
  let steps = 0;
  const modes = [];
  for (const g of gaps) {
    now += g;
    const t = clockTick(clock, now);
    steps += t.steps;
    modes.push(t.mode);
  }
  assert.equal(steps, 8, "8 real seconds must produce 8 steps (3s burst loses nothing)");
  assert.deepEqual(modes[2], "catchup");
  assert.deepEqual(modes, ["walk", "walk", "catchup", "walk", "walk", "walk"]);
});

test("clock: alternating 1043/957 gaps never lose time (nominal-cadence recovery)", () => {
  const clock = createClock();
  clockReset(clock, 1000);
  const t1 = clockTick(clock, 2043);
  const t2 = clockTick(clock, 3000);
  assert.equal(t1.steps, 1);
  assert.equal(t2.steps, 1);
  assert.equal(t1.mode, "walk");
  assert.equal(t2.mode, "walk");
});

test("catchup mode: shorts suppressed, boundary long rings", () => {
  const e = createEngine();
  landTrained(e);
  runSteps(e, 55);
  assert.equal(e.timeLeft, 5);
  const evs = [];
  for (let i = 0; i < 5; i++) evs.push(step(e, cfg, "catchup"));
  assert.equal(e.state, STATE.WAIT);
  assert.equal(countBeeps(evs, "short"), 0);
  assert.equal(countBeeps(evs, "long"), 1);
  assert.equal(evs[4].sessionEnd, true);
});

test("catchup mode: PREP countdown silent, start long rings", () => {
  const e = createEngine();
  startRun(e, cfg.prepCount);
  const evs = [];
  for (let i = 0; i < 5; i++) evs.push(step(e, cfg, "catchup"));
  assert.equal(e.state, STATE.TRAIN);
  assert.equal(countBeeps(evs, "short"), 0);
  assert.equal(countBeeps(evs, "long"), 1);
  assert.equal(evs[4].sessionStart, true);
});