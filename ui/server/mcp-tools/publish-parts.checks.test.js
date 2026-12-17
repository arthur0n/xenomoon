// The green checks count of watchChecks (#200): reads one at a time, 30 s apart, dropped after the
// watcher returned, never changing the result. Fake runner and fake timer: no test sleeps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { COUNT_EVERY_MS, COUNT_READ_MS, watchChecks } from "./publish-parts.pr.js";

/** @typedef {import("./publish-parts.io.js").RunOut} RunOut */
/** @typedef {{ resolve: (r: RunOut) => void }} Pending */

/** A runner whose watcher and count reads wait until the test answers them. */
function harness() {
  /** @type {Pending[]} */ const reads = [];
  /** @type {{ timeoutMs?: number }[]} */ const readOpts = [];
  /** @type {Pending | null} */ let watcher = null;
  let open = 0;
  let most = 0;
  /** @type {{ fn: () => void, ms: number, cleared: boolean }[]} */ const timers = [];
  /** @type {[string, string][]} */ const counts = [];
  /** @param {string} _cmd @param {string[]} args @param {{ cwd: string, timeoutMs?: number }} opts */
  const run = (_cmd, args, opts) =>
    /** @type {Promise<RunOut>} */ (
      new Promise((resolve) => {
        if (args.includes("--watch")) {
          watcher = { resolve };
          return;
        }
        open += 1;
        most = Math.max(most, open);
        readOpts.push(opts);
        reads.push({
          resolve: (r) => {
            open -= 1;
            resolve(r);
          },
        });
      })
    );
  const x = /** @type {import("./publish-parts.io.js").Io} */ (/** @type {unknown} */ ({ run }));
  const live = {
    stage: "ci-wait",
    progress: {
      stage: () => {},
      done: () => {},
      /** @param {string} s @param {string} t */
      count: (s, t) => void counts.push([s, t]),
    },
    /** @param {() => void} fn @param {number} ms */
    after: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t;
    },
    /** @param {unknown} t */
    clear: (t) => {
      /** @type {{ cleared: boolean }} */ (t).cleared = true;
    },
  };
  return {
    x,
    live,
    reads,
    readOpts,
    timers,
    counts,
    most: () => most,
    /** @param {RunOut} r */
    endWatch: (r) => watcher?.resolve(r),
  };
}

const rows = (/** @type {string[]} */ ...b) => ({
  code: 0,
  stdout: JSON.stringify(b.map((bucket, i) => ({ name: `c${i}`, bucket }))),
  stderr: "",
});
const tick = () => new Promise((r) => setImmediate(r));

test("watchChecks: 2/3 green goes to the count call while the watcher runs", async () => {
  const h = harness();
  const done = watchChecks(h.x, 7, "/w", 60_000, h.live);
  await tick();
  assert.equal(h.reads.length, 1);
  assert.equal(h.readOpts[0]?.timeoutMs, COUNT_READ_MS);
  h.reads[0]?.resolve(rows("pass", "pass", "pending"));
  await tick();
  assert.deepEqual(h.counts, [["ci-wait", "2/3 checks green"]]);
  h.endWatch({ code: 0, stdout: "", stderr: "" });
  assert.deepEqual(await done, { ok: true });
});

test("watchChecks: a read slower than 30 s — the next starts only 30 s after it ended", async () => {
  const h = harness();
  const done = watchChecks(h.x, 7, "/w", 60_000, h.live);
  await tick();
  assert.equal(h.timers.length, 0, "no timer while the first read runs");
  h.reads[0]?.resolve(rows("pass", "pending"));
  await tick();
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0]?.ms, COUNT_EVERY_MS);
  h.timers[0]?.fn();
  await tick();
  assert.equal(h.reads.length, 2);
  assert.equal(h.timers.length, 1, "the slow second read schedules nothing yet");
  h.reads[1]?.resolve(rows("pass", "pass"));
  await tick();
  assert.equal(h.most(), 1, "never two reads at once");
  assert.deepEqual(h.counts.at(-1), ["ci-wait", "2/2 checks green"]);
  h.endWatch({ code: 0, stdout: "", stderr: "" });
  await done;
  assert.equal(h.timers[1]?.cleared, true, "the timer is cleared at the end");
});

test("watchChecks: an answer after it returned is dropped and no new read starts", async () => {
  const h = harness();
  const done = watchChecks(h.x, 7, "/w", 60_000, h.live);
  await tick();
  h.endWatch({ code: 0, stdout: "", stderr: "" });
  assert.deepEqual(await done, { ok: true });
  h.reads[0]?.resolve(rows("pass", "pass", "pending"));
  await tick();
  assert.deepEqual(h.counts, []);
  assert.equal(h.timers.length, 0);
  assert.equal(h.reads.length, 1);
});

test("watchChecks: a failed read gives no count and the result is the same", async () => {
  const h = harness();
  const done = watchChecks(h.x, 7, "/w", 5_000, h.live);
  await tick();
  h.reads[0]?.resolve({ code: 1, stdout: "not json", stderr: "boom" });
  await tick();
  assert.deepEqual(h.counts, []);
  h.endWatch({ code: 1, stdout: "", stderr: "", timedOut: true });
  assert.deepEqual(await done, { blocked: "ci-time-limit", text: "The checks of pull request #7 were still running after 5 s." }); // prettier-ignore
});

test("watchChecks: no progress — no count read at all", async () => {
  const h = harness();
  const done = watchChecks(h.x, 7, "/w", 60_000);
  await tick();
  h.endWatch({ code: 0, stdout: "", stderr: "" });
  assert.deepEqual(await done, { ok: true });
  assert.equal(h.reads.length, 0);
});

test("a count call that throws changes nothing: the next read is still scheduled, the result is the same", async () => {
  const h = harness();
  h.live.progress.count = () => {
    throw new Error("socket gone");
  };
  const done = watchChecks(h.x, 7, "/tree", 60_000, h.live);
  await Promise.resolve();
  h.reads[0]?.resolve(rows("pass", "pending"));
  await new Promise((r) => setImmediate(r));
  assert.equal(h.timers.length, 1);
  h.endWatch({ code: 0, stdout: "", stderr: "" });
  assert.deepEqual(await done, { ok: true });
});
