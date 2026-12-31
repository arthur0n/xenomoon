// running-driver.js with fake timers (recorded, fired by hand) and a real store from makeStore().
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeRunningDriver } from "./running-driver.js";
import { makeStore } from "../../core/store.js";

/** @typedef {import("../../core/state.js").RunningAgent} RunningAgent */

const NOW = 100_000_000;

function fakeTimers() {
  let next = 1;
  /** @type {Map<number, { fn: () => void, ms: number, kind: string }>} */
  const pending = new Map();
  /** @param {string} kind */
  const add = (kind) => (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
    const id = next++;
    pending.set(id, { fn, ms, kind });
    return id;
  };
  const clear = (/** @type {unknown} */ h) => {
    pending.delete(/** @type {number} */ (h));
  };
  /** @param {string} kind */
  const of = (kind) => [...pending.entries()].filter(([, t]) => t.kind === kind);
  return {
    pending,
    of,
    setInterval: add("interval"),
    clearInterval: clear,
    setTimeout: add("timeout"),
    clearTimeout: clear,
  };
}

/** @param {Partial<RunningAgent> & { id: string }} r @returns {RunningAgent} */
const chip = (r) => ({ label: "builder", desc: "", started: NOW, background: true, ...r });

/** @param {RunningAgent[]} running */
function setup(running = []) {
  const timers = fakeTimers();
  const store = makeStore({ newCid: () => "c" });
  store.update((s) => ({ ...s, running }));
  /** @type {object[]} */
  const sent = [];
  const driver = makeRunningDriver({
    store,
    send: (m) => {
      sent.push(m);
    },
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    now: () => NOW,
  });
  return { timers, store, sent, driver };
}

void test("sync starts one 1000 ms interval for a non-empty list and stops it on empty", () => {
  const { timers, driver } = setup();
  const list = [chip({ id: "a" })];
  driver.sync(list);
  driver.sync(list);
  assert.equal(timers.of("interval").length, 1);
  assert.equal(timers.of("interval")[0]?.[1].ms, 1000);
  driver.sync([]);
  assert.equal(timers.of("interval").length, 0);
  driver.sync(list);
  assert.equal(timers.of("interval").length, 1);
});

void test("a tick sweeps a 31-minute-old chip, keeps a fresh one and calls listeners with now", () => {
  const old = chip({ id: "old", started: NOW - 31 * 60 * 1000 });
  const fresh = chip({ id: "fresh" });
  const { timers, store, driver } = setup([old, fresh]);
  /** @type {number[]} */
  const seen = [];
  driver.onTick((t) => seen.push(t));
  driver.sync(store.getState().running);
  timers.of("interval")[0]?.[1].fn();
  assert.deepEqual(
    store.getState().running.map((r) => r.id),
    ["fresh"],
  );
  assert.deepEqual(seen, [NOW]);
});

void test("a tick with nothing stale keeps the state reference", () => {
  const { timers, store, driver } = setup([chip({ id: "a" })]);
  driver.sync(store.getState().running);
  const before = store.getState();
  timers.of("interval")[0]?.[1].fn();
  assert.equal(store.getState(), before);
});

void test("stopAgent sends once, marks stopping, and the fallback drops the chip after 4000 ms", () => {
  const { timers, store, sent, driver } = setup([
    chip({ id: "a", taskId: "t1" }),
    chip({ id: "b" }),
  ]);
  const r = store.getState().running[0];
  assert.ok(r);
  driver.stopAgent(r);
  driver.stopAgent(r);
  assert.deepEqual(sent, [{ type: "stop_task", taskId: "t1" }]);
  assert.equal(store.getState().running[0]?.stopping, true);
  const fallbacks = timers.of("timeout");
  assert.equal(fallbacks.length, 1);
  assert.equal(fallbacks[0]?.[1].ms, 4000);
  fallbacks[0]?.[1].fn();
  assert.deepEqual(
    store.getState().running.map((x) => x.id),
    ["b"],
  );
});

void test("the fallback keeps the state reference when the chip is already gone", () => {
  const { timers, store, driver } = setup([chip({ id: "a", taskId: "t1" })]);
  const r = store.getState().running[0];
  assert.ok(r);
  driver.stopAgent(r);
  store.update((s) => ({ ...s, running: [] }));
  const before = store.getState();
  timers.of("timeout")[0]?.[1].fn();
  assert.equal(store.getState(), before);
});

void test("stopAgent refuses a chip without taskId: nothing sent, no timer, state unchanged", () => {
  const { timers, store, sent, driver } = setup([chip({ id: "a" })]);
  const before = store.getState();
  const r = before.running[0];
  assert.ok(r);
  driver.stopAgent(r);
  assert.deepEqual(sent, []);
  assert.equal(timers.pending.size, 0);
  assert.equal(store.getState(), before);
});

void test("stopTurn sends the turn stop (platform timers type-check as deps)", () => {
  /** @type {object[]} */
  const sent = [];
  // The platform timers are passed as the component will; stopTurn starts none of them.
  const driver = makeRunningDriver({
    store: makeStore(),
    send: (m) => {
      sent.push(m);
    },
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    now: Date.now,
  });
  driver.stopTurn();
  assert.deepEqual(sent, [{ type: "stop" }]);
});

void test("dispose clears every timer; a stale callback afterwards changes nothing and calls no listener", () => {
  const old = chip({ id: "old", started: NOW - 31 * 60 * 1000, taskId: "t1" });
  const { timers, store, driver } = setup([old]);
  let calls = 0;
  driver.onTick(() => calls++);
  driver.sync(store.getState().running);
  const r = store.getState().running[0];
  assert.ok(r);
  driver.stopAgent(r);
  const callbacks = [...timers.pending.values()].map((t) => t.fn);
  assert.equal(callbacks.length, 2);
  driver.dispose();
  assert.equal(timers.pending.size, 0);
  const before = store.getState();
  for (const fn of callbacks) fn();
  driver.sync(before.running);
  assert.equal(store.getState(), before);
  assert.equal(calls, 0);
  assert.equal(timers.pending.size, 0);
});

void test("a disposed driver and a new one (StrictMode re-mount) leave exactly one interval", () => {
  const { timers, store, driver } = setup([chip({ id: "a" })]);
  driver.sync(store.getState().running);
  driver.dispose();
  const second = makeRunningDriver({
    store,
    send: () => {},
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    now: () => NOW,
  });
  second.sync(store.getState().running);
  assert.equal(timers.of("interval").length, 1);
});

void test("a publish's stop sends stop_task and marks it stopping; no fallback drops it (#345)", () => {
  const { timers, store, sent, driver } = setup([chip({ id: "publish:7", taskId: "publish:7" })]);
  const r = store.getState().running[0];
  assert.ok(r);
  driver.stopAgent(r);
  assert.deepEqual(sent, [{ type: "stop_task", taskId: "publish:7" }]);
  assert.equal(store.getState().running[0]?.stopping, true);
  assert.equal(timers.of("timeout").length, 0);
});
