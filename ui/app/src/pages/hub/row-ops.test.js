// row-ops.js with hand-held promises: nothing here renders React or waits on a clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { IDLE, SETTLE_MS, blockedOf, makeRowOps } from "./row-ops.js";
import { POST_TIMEOUT_MS, makeHubApi } from "./hub-api.js";
import { withDeadline } from "../../../../server/core/http/test-deadline.js";

/** @typedef {import("./row-ops.js").OpResult} OpResult */

function held() {
  /** @type {(r: OpResult) => void} */
  let resolve = () => {};
  /** @type {Promise<OpResult>} */
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A clock run by hand: `fire()` runs every timer still set; `cleared` lists the cleared handles. */
function handClock() {
  /** @type {Map<number, () => void>} */
  const pending = new Map();
  /** @type {number[]} */
  const delays = [];
  /** @type {unknown[]} */
  const cleared = [];
  let next = 0;
  const timers = {
    set: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      next += 1;
      pending.set(next, fn);
      delays.push(ms);
      return next;
    },
    clear: (/** @type {unknown} */ h) => {
      cleared.push(h);
      pending.delete(/** @type {number} */ (h));
    },
  };
  const fire = () => {
    for (const [h, fn] of [...pending]) {
      pending.delete(h);
      fn();
    }
  };
  return { timers, fire, delays, cleared, pending };
}

/** @param {string} id @param {string} state */
const states = (id, state) => new Map([[id, state]]);

void test("run: a second request for a busy row is not sent; another row's is", () => {
  const ops = makeRowOps();
  const first = held();
  let calls = 0;
  const call = () => {
    calls += 1;
    return first.promise;
  };
  assert.equal(ops.run("a", "stop", call), true);
  assert.equal(ops.run("a", "start", call), false);
  assert.equal(ops.run("b", "start", call), true);
  assert.deepEqual(
    [calls, ops.snapshot().get("a")?.busy, ops.snapshot().get("b")?.busy],
    [2, "stop", "start"],
  );
});

void test("run: the row stays busy until its result, then keeps the refusal by id", async () => {
  const ops = makeRowOps();
  ops.keep(["a"]);
  const p = held();
  ops.run("a", "start", () => p.promise);
  assert.deepEqual(ops.snapshot().get("a"), { busy: "start", problem: null });
  p.resolve({ ok: false, reason: "port 4101 in use" });
  await flush();
  assert.deepEqual(ops.snapshot().get("a"), {
    busy: null,
    problem: { reason: "port 4101 in use" },
  });
});

void test("run: a rejected call is a refusal in words", async () => {
  const ops = makeRowOps();
  ops.run("a", "start", () => Promise.reject(new Error("boom")));
  await flush();
  assert.deepEqual(ops.snapshot().get("a"), { busy: null, problem: { reason: "boom" } });
});

void test("run: a successful open keeps the refusal of an earlier stop", async () => {
  const ops = makeRowOps();
  ops.run("a", "stop", () => Promise.resolve({ ok: false, reason: "stop refused" }));
  await Promise.resolve();
  ops.run("a", "open", () => Promise.resolve({ ok: true }));
  await Promise.resolve();
  assert.deepEqual(ops.snapshot().get("a"), { busy: null, problem: { reason: "stop refused" } });
});

void test("run: a successful start or stop clears an earlier refusal", async () => {
  for (const kind of /** @type {const} */ (["start", "stop"])) {
    const ops = makeRowOps({ timers: handClock().timers });
    ops.run("a", "stop", () => Promise.resolve({ ok: false, reason: "stop refused" }));
    await Promise.resolve();
    ops.run("a", kind, () => Promise.resolve({ ok: true }));
    await Promise.resolve();
    assert.deepEqual(ops.snapshot().get("a"), { busy: kind, problem: null }, kind);
  }
});

void test("settle: an accepted start stays busy until the feed shows another state for the row", async () => {
  const clock = handClock();
  const ops = makeRowOps({ timers: clock.timers });
  ops.keep(["a"], states("a", "off"));
  ops.run("a", "start", () => Promise.resolve({ ok: true }));
  await flush();
  assert.deepEqual(ops.snapshot().get("a"), { busy: "start", problem: null }, "answered");
  ops.keep(["a"], states("a", "off"));
  assert.equal(ops.snapshot().get("a")?.busy, "start", "the same state keeps it busy");
  ops.keep(["a"], states("a", "on"));
  assert.deepEqual(ops.snapshot().get("a"), IDLE);
  assert.deepEqual([clock.cleared, clock.pending.size], [[1], 0], "its timer is cleared");
});

void test("settle: an accepted stop ends SETTLE_MS after the answer when the state never changes", async () => {
  const clock = handClock();
  const ops = makeRowOps({ timers: clock.timers });
  ops.keep(["a"], states("a", "on"));
  ops.run("a", "stop", () => Promise.resolve({ ok: true }));
  await flush();
  assert.deepEqual(clock.delays, [SETTLE_MS]);
  assert.equal(SETTLE_MS, 6000);
  assert.equal(ops.snapshot().get("a")?.busy, "stop");
  clock.fire();
  assert.deepEqual(ops.snapshot().get("a"), IDLE);
});

void test("settle: a new state shown before the answer ends busy when the answer comes", async () => {
  const clock = handClock();
  const ops = makeRowOps({ timers: clock.timers });
  ops.keep(["a"], states("a", "off"));
  const p = held();
  ops.run("a", "start", () => p.promise);
  ops.keep(["a"], states("a", "on"));
  assert.equal(ops.snapshot().get("a")?.busy, "start", "still busy while the request runs");
  p.resolve({ ok: true });
  await flush();
  assert.deepEqual(ops.snapshot().get("a"), IDLE);
  assert.deepEqual(clock.delays, [], "no settle timer");
});

void test("settle: a refused start ends busy at once with its message and sets no timer", async () => {
  const clock = handClock();
  const ops = makeRowOps({ timers: clock.timers });
  ops.keep(["a"], states("a", "off"));
  ops.run("a", "start", () => Promise.resolve({ ok: false, reason: "port 4101 in use" }));
  await flush();
  assert.deepEqual(ops.snapshot().get("a"), {
    busy: null,
    problem: { reason: "port 4101 in use" },
  });
  assert.deepEqual(clock.delays, []);
});

void test("settle: a row that leaves while it waits, and dispose, clear the timer", async () => {
  const clock = handClock();
  const ops = makeRowOps({ timers: clock.timers });
  ops.keep(
    ["a", "b"],
    new Map([
      ["a", "off"],
      ["b", "off"],
    ]),
  );
  ops.run("a", "start", () => Promise.resolve({ ok: true }));
  ops.run("b", "start", () => Promise.resolve({ ok: true }));
  await flush();
  ops.keep(["b"], states("b", "off"));
  assert.deepEqual([clock.cleared, ops.snapshot().has("a")], [[1], false], "a left");
  ops.dispose();
  assert.deepEqual([clock.cleared, clock.pending.size], [[1, 2], 0], "dispose");
});

void test("blockedOf: busy blocks every button; reconnecting blocks start and stop, not open", () => {
  assert.deepEqual(
    [
      blockedOf(null, "start", false),
      blockedOf("open", "start", false),
      blockedOf(null, "start", true),
      blockedOf(null, "stop", true),
      blockedOf(null, "open", true),
    ],
    [false, true, true, true, false],
  );
});

void test("keep: a row that left the list drops its result; one that came back stays busy", async () => {
  const ops = makeRowOps();
  ops.keep(["a", "b"]);
  const a = held();
  const b = held();
  ops.run("a", "stop", () => a.promise);
  ops.run("b", "stop", () => b.promise);
  ops.keep([]);
  assert.equal(ops.snapshot().get("a")?.busy, "stop", "a running request is kept while it runs");
  ops.keep(["b"]);
  assert.equal(
    ops.run("b", "start", () => b.promise),
    false,
    "b came back busy",
  );
  a.resolve({ ok: false, reason: "late" });
  await flush();
  assert.equal(ops.snapshot().has("a"), false);
  assert.equal(ops.snapshot().get("a") ?? IDLE, IDLE);
});

void test("run: a row that left while its never-settling start ran has no entry once the deadline ends it", async () => {
  /** @type {Array<() => void>} */
  const fired = [];
  const timers = {
    set: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      assert.equal(ms, POST_TIMEOUT_MS);
      fired.push(fn);
      return fired.length;
    },
    clear: () => {},
  };
  const api = makeHubApi({ timers, fetchImpl: () => new Promise(() => {}) });
  const ops = makeRowOps();
  ops.keep(["a"]);
  await withDeadline("the store change after the deadline", (/** @type {() => void} */ res) => {
    ops.run("a", "start", () => api.startRow("a"));
    ops.keep([]);
    const stop = ops.subscribe(() => {
      stop();
      res();
    });
    fired[0]?.();
  });
  assert.equal(ops.snapshot().has("a"), false);
});

void test("subscribe: every change notifies and gives a new snapshot object", () => {
  const ops = makeRowOps();
  let n = 0;
  const stop = ops.subscribe(() => {
    n += 1;
  });
  const before = ops.snapshot();
  ops.run("a", "start", () => new Promise(() => {}));
  stop();
  ops.run("b", "start", () => new Promise(() => {}));
  assert.deepEqual([n, before === ops.snapshot()], [1, false]);
});

void test("run: a call that throws synchronously ends the request with its message and frees the row", async () => {
  const ops = makeRowOps();
  const result = ops.run("a", "open", () => {
    throw new Error("sync boom");
  });
  assert.equal(result, true);
  await Promise.resolve();
  assert.deepEqual(ops.snapshot().get("a"), { busy: null, problem: { reason: "sync boom" } });
  assert.equal(
    ops.run("a", "open", () => new Promise(() => {})),
    true,
    "the row accepts a later request",
  );
});

for (const kind of /** @type {const} */ (["session-open", "session-new", "session-stop"])) {
  void test(`run (${kind}): the row is free as soon as the answer is in, with no settle wait`, async () => {
    const clock = handClock();
    const ops = makeRowOps({ timers: clock.timers });
    ops.keep(["a"], states("a", "on"));
    const one = held();
    ops.run("a", kind, () => one.promise);
    assert.deepEqual(ops.snapshot().get("a"), { busy: kind, problem: null });
    one.resolve({ ok: true });
    await flush();
    assert.deepEqual(ops.snapshot().get("a"), { busy: null, problem: null });
    assert.deepEqual(clock.delays, [], "no settle timer was set");
  });
}

void test("run: a refusal sets the problem; a session stop clears it, a session open or new keeps it", async () => {
  const ops = makeRowOps();
  /** @param {"session-open" | "session-new" | "session-stop"} kind @param {OpResult} res */
  const answer = async (kind, res) => {
    ops.run("a", kind, () => Promise.resolve(res));
    await flush();
    return ops.snapshot().get("a")?.problem;
  };
  const refusal = { reason: "That session has already ended." };
  assert.deepEqual(await answer("session-stop", { ok: false, ...refusal }), refusal);
  assert.deepEqual(await answer("session-open", { ok: true }), refusal, "open keeps it");
  assert.deepEqual(await answer("session-new", { ok: true }), refusal, "new keeps it");
  assert.equal(await answer("session-stop", { ok: true }), null, "a stop clears it");
  assert.deepEqual(await answer("session-open", { ok: false, reason: "blocked" }), {
    reason: "blocked",
  });
});

void test("blockedOf: stale blocks a session stop, not a session open or new; any busy blocks all", () => {
  assert.equal(blockedOf(null, "session-stop", true), true);
  assert.equal(blockedOf(null, "session-open", true), false);
  assert.equal(blockedOf(null, "session-new", true), false);
  assert.equal(blockedOf(null, "session-stop", false), false);
  for (const kind of /** @type {const} */ (["session-open", "session-new", "session-stop"]))
    assert.equal(blockedOf("stop", kind, false), true, `${kind} while another request runs`);
});

void test("a go idle settles when the row's paused value flips, while its state stays on (F20)", async () => {
  const clock = handClock();
  const ops = makeRowOps({ timers: clock.timers });
  ops.keep(["a"], states("a", "on"), new Map([["a", false]]));
  const p = held();
  ops.run("a", "idle", () => p.promise);
  p.resolve({ ok: true });
  await flush();
  assert.equal(ops.snapshot().get("a")?.busy, "idle", "busy after the answer");
  ops.keep(["a"], states("a", "on"), new Map([["a", false]]));
  assert.equal(ops.snapshot().get("a")?.busy, "idle", "same state, not paused yet");
  ops.keep(["a"], states("a", "on"), new Map([["a", true]]));
  assert.equal(ops.snapshot().get("a")?.busy, null, "settled on paused");
});

void test("a continue whose row is already unpaused at the answer settles at once", async () => {
  const clock = handClock();
  const ops = makeRowOps({ timers: clock.timers });
  ops.keep(["a"], states("a", "on"), new Map([["a", true]]));
  const p = held();
  ops.run("a", "continue", () => p.promise);
  ops.keep(["a"], states("a", "on"), new Map([["a", false]]));
  p.resolve({ ok: true });
  await flush();
  assert.equal(ops.snapshot().get("a")?.busy, null);
  assert.equal(clock.pending.size, 0, "no settle timer");
});
