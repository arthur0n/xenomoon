import assert from "node:assert/strict";
import { test } from "node:test";
import { QUEUE_LIMIT, RUN_LIMIT_MS, SCRIPT, makeDefaultRun, makeNotifier } from "./notifier.js";

/** @typedef {import("./watcher.js").WatchEntry} WatchEntry */
/** @typedef {import("./notifier.js").NotifyRunResult} NotifyRunResult */
/** @typedef {{ body: string | undefined, signal: AbortSignal, settle: (r: NotifyRunResult) => void }} Run */
/** @typedef {{ fn: () => void, ms: number, live: boolean }} Timer */

/** @param {string} lastLine @returns {WatchEntry} */
const waiting = (lastLine) => ({
  kind: "stream",
  status: {
    name: "alpha",
    path: "/tmp/alpha",
    domain: "webapp",
    port: 4100,
    pid: 1,
    state: "waiting",
    sessions: 1,
    lastLine,
    at: "2026-12-10T00:00:00.000Z",
    waitingKey: lastLine,
  },
});

const OK = { status: 0, stdout: "", stderr: "" };
const tick = () => new Promise((r) => setImmediate(r));

/** A darwin notifier whose runs and timers the test settles by hand. */
function setup() {
  /** @type {Run[]} */
  const runs = [];
  /** @type {Timer[]} */
  const timers = [];
  /** @type {unknown[][]} */
  const logs = [];
  const notifier = makeNotifier({
    platform: "darwin",
    run: (_file, _args, { env, signal }) =>
      new Promise((settle) => runs.push({ body: env.XM_BODY, signal, settle })),
    log: (...a) => void logs.push(a),
    setTimeout: (fn, ms) => timers.push({ fn, ms, live: true }) - 1,
    clearTimeout: (/** @type {number} */ i) => {
      const t = timers[i];
      if (t) t.live = false;
    },
  });
  const fire = (/** @type {number} */ i) => {
    const t = /** @type {Timer} */ (timers[i]);
    t.live = false;
    t.fn();
  };
  const live = () => timers.filter((t) => t.live).length;
  return { runs, timers, logs, fire, live, ...notifier };
}

test("a second notification runs only after the first settles, in order", async () => {
  const n = setup();
  const p1 = n.onRowChange("r1", waiting("Q1"));
  const p2 = n.onRowChange("r2", waiting("Q2"));
  await tick();
  assert.deepEqual(
    n.runs.map((r) => r.body),
    ["Q1"],
  );
  n.runs[0]?.settle(OK);
  await p1;
  await tick();
  assert.deepEqual(
    n.runs.map((r) => r.body),
    ["Q1", "Q2"],
  );
  n.runs[1]?.settle(OK);
  await p2;
});

test("25 arrive while one runs: 20 wait, the 5 oldest waiting are dropped, the rest run in order", async () => {
  const n = setup();
  void n.onRowChange("r0", waiting("Q0"));
  const later = Array.from({ length: 25 }, (_, i) =>
    n.onRowChange(`r${i + 1}`, waiting(`Q${i + 1}`)),
  );
  await Promise.all(later.slice(0, 5));
  for (let i = 0; n.runs[i]; i += 1) {
    n.runs[i]?.settle(OK);
    await tick();
  }
  await Promise.all(later);
  assert.equal(QUEUE_LIMIT, 20);
  assert.deepEqual(
    n.runs.map((r) => r.body),
    ["Q0", ...Array.from({ length: 20 }, (_, i) => `Q${i + 6}`)],
  );
});

test("at the time limit the running command is aborted, logged once, and the next one starts", async () => {
  const n = setup();
  const p1 = n.onRowChange("r1", waiting("Q1"));
  void n.onRowChange("r2", waiting("Q2"));
  await tick();
  assert.equal(n.timers[0]?.ms, RUN_LIMIT_MS);
  assert.equal(RUN_LIMIT_MS, 10_000);
  n.fire(0);
  await p1;
  assert.equal(n.runs[0]?.signal.aborted, true);
  assert.equal(n.logs.length, 1);
  assert.match(String(n.logs[0]?.[1]), /^timeout \(osascript ended after 10000 ms\)$/);
  await tick();
  assert.equal(n.runs[1]?.body, "Q2");
  n.runs[0]?.settle({ status: null, stdout: "", stderr: "" });
  n.fire(1);
  await tick();
  assert.equal(n.logs.length, 1);
});

test("a command that finishes in time clears its timer and is not aborted", async () => {
  const n = setup();
  const p1 = n.onRowChange("r1", waiting("Q1"));
  await tick();
  assert.equal(n.live(), 1);
  n.runs[0]?.settle(OK);
  await p1;
  assert.equal(n.live(), 0);
  assert.equal(n.runs[0]?.signal.aborted, false);
});

test("stop() while one runs and two wait: aborted, the two never start, no timer, later calls do nothing", async () => {
  const n = setup();
  const all = ["Q1", "Q2", "Q3"].map((q) => n.onRowChange(q, waiting(q)));
  await tick();
  n.stop();
  await Promise.all(all);
  assert.equal(n.runs[0]?.signal.aborted, true);
  assert.equal(n.live(), 0);
  n.runs[0]?.settle({ status: null, stdout: "", stderr: "" });
  await n.onRowChange("r9", waiting("Q9"));
  await tick();
  assert.deepEqual(
    n.runs.map((r) => r.body),
    ["Q1"],
  );
  assert.equal(n.logs.length, 0);
});

test("stop() twice is harmless", async () => {
  const n = setup();
  const p = n.onRowChange("r1", waiting("Q1"));
  await tick();
  n.stop();
  n.stop();
  await p;
  assert.equal(n.live(), 0);
  assert.equal(n.runs.length, 1);
});

test("announce (#260): true only for exit 0, false for another exit, a time limit or a stop; it waits its turn in the queue", async () => {
  const n = setup();
  const row = n.onRowChange("r1", waiting("Q1"));
  const ok = n.announce({ title: "Mac check", body: "B1" });
  const bad = n.announce({ title: "Mac check", body: "B2" });
  const slow = n.announce({ title: "Mac check", body: "B3" });
  const stopped = n.announce({ title: "Mac check", body: "B4" });
  await tick();
  assert.deepEqual(
    n.runs.map((r) => r.body),
    ["Q1"],
    "behind the row's notification",
  );
  n.runs[0]?.settle(OK);
  await row;
  await tick();
  n.runs[1]?.settle(OK);
  assert.equal(await ok, true);
  await tick();
  n.runs[2]?.settle({ status: 1, stdout: "", stderr: "" });
  assert.equal(await bad, false);
  await tick();
  n.fire(3);
  assert.equal(await slow, false);
  await tick();
  assert.equal(n.runs[4]?.body, "B4");
  n.stop();
  assert.equal(await stopped, false);
  assert.equal(await n.announce({ title: "t", body: "b" }), false, "after stop");
});

test("announce off macOS or disabled runs nothing and is false", async () => {
  for (const opts of [{ platform: /** @type {const} */ ("linux") }, { enabled: false }]) {
    let runs = 0;
    const n = makeNotifier({
      platform: "darwin",
      run: async () => {
        runs += 1;
        return OK;
      },
      ...opts,
    });
    assert.equal(await n.announce({ title: "t", body: "b" }), false);
    assert.equal(runs, 0);
  }
});

test("the default run passes the abort signal and env to execFile, never a shell", async () => {
  /** @type {unknown[][]} */
  const calls = [];
  const run = makeDefaultRun((file, args, opts, cb) => {
    calls.push([file, args, opts]);
    cb(null, "", "");
  });
  const { signal } = new AbortController();
  const env = { XM_TITLE: "t" };
  const result = await run("osascript", ["-e", SCRIPT], { env, signal });
  assert.deepEqual(result, OK);
  assert.deepEqual(calls, [["osascript", ["-e", SCRIPT], { env, signal }]]);
  const opts = /** @type {{ signal: AbortSignal }} */ (calls[0]?.[2]);
  assert.equal(opts.signal, signal);
});
