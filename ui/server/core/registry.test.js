// The two session registries: the id-keyed `live` map and the identity-keyed tracked set (issue #60),
// plus the process-wide activity counter. Pure state over hand-built LiveSession objects.
// Static imports HOIST, so the env is set before a dynamic import (config.js resolves a domain at import).
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const {
  getLive,
  registerLive,
  dropLive,
  trackSession,
  untrackSession,
  liveSessions,
  nextActivity,
  onStatusChange,
  findByKey,
} = await import("./registry.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */

/** @param {string} id @returns {LiveSession} */
const fakeLs = (id) => /** @type {LiveSession} */ (/** @type {unknown} */ ({ id }));

test("liveSessions returns exactly the tracked sessions; untrack removes one", () => {
  const a = fakeLs("a");
  const b = fakeLs("b");
  trackSession(a);
  trackSession(b);
  assert.deepEqual(new Set(liveSessions()), new Set([a, b]));
  assert.equal(liveSessions().length, 2);
  untrackSession(a);
  assert.deepEqual(liveSessions(), [b]);
  untrackSession(b);
  assert.deepEqual(liveSessions(), []);
});

test("tracking the same session twice holds it once", () => {
  const a = fakeLs("dup");
  trackSession(a);
  trackSession(a);
  assert.deepEqual(liveSessions(), [a]);
  untrackSession(a);
});

test("untracking an unknown session is a no-op", () => {
  const a = fakeLs("known");
  trackSession(a);
  assert.doesNotThrow(() => {
    untrackSession(fakeLs("unknown"));
  });
  assert.deepEqual(liveSessions(), [a]);
  untrackSession(a);
});

test("the tracked set and the live map are independent", () => {
  const a = fakeLs("indep");
  trackSession(a);
  registerLive("indep", a);
  untrackSession(a);
  assert.equal(getLive("indep"), a);
  trackSession(a);
  dropLive("indep");
  assert.deepEqual(liveSessions(), [a]);
  assert.equal(getLive("indep"), undefined);
  untrackSession(a);
});

test("nextActivity starts above 0 and strictly increases", () => {
  let prev = nextActivity();
  assert.ok(Number.isInteger(prev) && prev > 0);
  for (let i = 0; i < 5; i++) {
    const n = nextActivity();
    assert.ok(Number.isInteger(n) && n > prev);
    prev = n;
  }
});

test("liveSessions keeps insertion order regardless of activity stamps", () => {
  const a = fakeLs("first");
  const b = fakeLs("second");
  trackSession(a);
  trackSession(b);
  Object.assign(a, { activitySeq: nextActivity() });
  Object.assign(b, { activitySeq: nextActivity() }); // B is newer; a recency sort would put it first
  assert.deepEqual(liveSessions(), [a, b]);
  untrackSession(a);
  untrackSession(b);
});

/** Resolves after every pending microtask has run. @returns {Promise<void>} */
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("onStatusChange delivers once per change and stops after unsubscribe", async () => {
  let calls = 0;
  const off = onStatusChange(() => calls++);
  nextActivity();
  await flush();
  assert.equal(calls, 1);
  off();
  nextActivity();
  await flush();
  assert.equal(calls, 1);
});

test("notifications are coalesced to one per tick and run after the caller's sync code", async () => {
  const a = fakeLs("notify");
  const state = { busy: true, seq: 0 };
  /** @type {{ busy: boolean, seq: number }[]} */
  const seen = [];
  const off = onStatusChange(() => seen.push({ ...state }));
  trackSession(a);
  state.seq = nextActivity();
  untrackSession(a);
  state.busy = false;
  assert.deepEqual(seen, []); // never inside the call
  await flush();
  assert.deepEqual(seen, [{ busy: false, seq: state.seq }]);
  trackSession(a);
  await flush();
  untrackSession(a);
  await flush();
  nextActivity();
  await flush();
  assert.equal(seen.length, 4); // each of the three schedules its own delivery
  off();
});

test("a throwing listener is logged and does not stop the others", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  let calls = 0;
  const offBad = onStatusChange(() => {
    throw new Error("boom");
  });
  const offGood = onStatusChange(() => calls++);
  nextActivity();
  await flush();
  assert.equal(calls, 1);
  assert.equal(logged.mock.callCount(), 1);
  offBad();
  offGood();
});

test("findByKey finds a tracked session by key, also one with no SDK id yet; an untracked one is not found", () => {
  const pre = /** @type {LiveSession} */ (/** @type {unknown} */ ({ key: "k-pre", id: null }));
  const other = /** @type {LiveSession} */ (/** @type {unknown} */ ({ key: "k-other", id: "o" }));
  trackSession(pre);
  assert.equal(findByKey("k-pre"), pre);
  assert.equal(findByKey("k-other"), undefined); // never tracked
  trackSession(other);
  assert.equal(findByKey("k-other"), other);
  untrackSession(pre);
  assert.equal(findByKey("k-pre"), undefined);
  untrackSession(other);
});

test("findByKey with no key finds nothing, even a tracked session with no key", () => {
  const a = fakeLs("nokey");
  trackSession(a);
  assert.equal(findByKey(null), undefined);
  assert.equal(findByKey(""), undefined);
  untrackSession(a);
});
