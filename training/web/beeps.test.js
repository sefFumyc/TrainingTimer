const test = require("node:test");
const assert = require("node:assert");
const Beeps = require("./beeps.js");

test("R=5: five short beeps at 1s spacing then a long beep", () => {
  const s = Beeps.computeCountdownBeepSchedule(5, 0);
  assert.strictEqual(s.length, 6);
  assert.deepStrictEqual(s.map(e => e.freq), [800, 800, 800, 800, 800, 1200]);
  assert.deepStrictEqual(s.map(e => e.t), [0, 1, 2, 3, 4, 5]);
  assert.deepStrictEqual(s.map(e => e.dur), [0.15, 0.15, 0.15, 0.15, 0.15, 0.3]);
});

test("R=15: short beeps confined to the final 5 seconds", () => {
  const s = Beeps.computeCountdownBeepSchedule(15, 0);
  assert.strictEqual(s.length, 6);
  assert.deepStrictEqual(s.map(e => e.t), [10, 11, 12, 13, 14, 15]);
  assert.deepStrictEqual(s.map(e => e.freq), [800, 800, 800, 800, 800, 1200]);
});

test("R=3: adapts to fewer than 5 seconds", () => {
  const s = Beeps.computeCountdownBeepSchedule(3, 0);
  assert.strictEqual(s.length, 4);
  assert.deepStrictEqual(s.map(e => e.t), [0, 1, 2, 3]);
  assert.deepStrictEqual(s.map(e => e.freq), [800, 800, 800, 1200]);
});

test("R=1: single short beep then the long beep", () => {
  const s = Beeps.computeCountdownBeepSchedule(1, 0);
  assert.strictEqual(s.length, 2);
  assert.deepStrictEqual(s.map(e => e.t), [0, 1]);
});

test("R=0: empty schedule (no countdown)", () => {
  assert.deepStrictEqual(Beeps.computeCountdownBeepSchedule(0, 0), []);
});

test("beep times are anchored to the given t0", () => {
  const s = Beeps.computeCountdownBeepSchedule(5, 100.5);
  assert.deepStrictEqual(s.map(e => e.t), [100.5, 101.5, 102.5, 103.5, 104.5, 105.5]);
});

test("zero tick wall: scheduling exactly at the grid anchor (prep case)", () => {
  assert.strictEqual(Beeps.computeZeroTickWall(1000, 1000, 5), 6000);
});

test("zero tick wall: mid-grid scheduling (rest case)", () => {
  assert.strictEqual(Beeps.computeZeroTickWall(1000, 2500, 15), 17000);
});

test("zero tick wall: exact grid boundary counts from the next tick", () => {
  assert.strictEqual(Beeps.computeZeroTickWall(1000, 3000, 15), 18000);
});

test("zero tick wall: single remaining second", () => {
  assert.strictEqual(Beeps.computeZeroTickWall(1000, 2500, 1), 3000);
});
