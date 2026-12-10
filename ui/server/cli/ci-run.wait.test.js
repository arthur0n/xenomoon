// waitForRun with gh, sleep and the clock injected: a script of reads in, one verdict out.
// No network, no real time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { waitForRun } from "./ci-run.js";

const SHA = "a".repeat(40);
const Q = { repo: "o/r", workflow: "ci.yml", branch: "main", sha: SHA };

/** @param {Partial<Record<string, unknown>>} over */
const row = (over) => ({
  databaseId: 1,
  headSha: SHA,
  status: "completed",
  conclusion: "success",
  createdAt: "2026-12-07T10:00:00Z",
  url: "https://x/runs/1",
  ...over,
});

/** A fake world: each list read answers the next entry of `lists` (the last repeats); sleep
 * moves the fake clock. @param {(object[] | Error)[]} lists @param {object} [jobs] */
function world(lists, jobs = { jobs: [] }) {
  let t = 0;
  let reads = 0;
  /** @type {number[]} */
  const slept = [];
  const deps = {
    now: () => t,
    sleep: async (/** @type {number} */ ms) => {
      slept.push(ms);
      t += ms;
    },
    gh: (/** @type {string[]} */ args) => {
      if (args[1] === "view") return JSON.stringify(jobs);
      const next = lists[Math.min(reads++, lists.length - 1)];
      if (next instanceof Error) throw next;
      return JSON.stringify(next);
    },
  };
  return { deps, slept, reads: () => reads };
}

test("waitForRun: polls a running run until it is green, sleeping the default 15 s between reads", async () => {
  const w = world([[row({ status: "queued", conclusion: "" })], [row({ status: "in_progress", conclusion: "" })], [row({})]]); // prettier-ignore
  assert.deepEqual(await waitForRun(Q, {}, w.deps), { state: "success", url: "https://x/runs/1" });
  assert.deepEqual(w.slept, [15_000, 15_000]);
});

test("waitForRun: a red run is failed with its first failed step", async () => {
  const jobs = { jobs: [{ name: "test", conclusion: "failure", steps: [{ name: "npm test", conclusion: "failure" }] }] }; // prettier-ignore
  const w = world([[row({ status: "in_progress", conclusion: "" })], [row({ conclusion: "failure" })]], jobs); // prettier-ignore
  assert.deepEqual(await waitForRun(Q, {}, w.deps), {
    state: "failed",
    url: "https://x/runs/1",
    failedStep: "test / npm test",
  });
});

test("waitForRun: several runs of the commit — the newest decides (an old red does not fail a new green)", async () => {
  const oldRed = row({ databaseId: 1, conclusion: "failure", createdAt: "2026-12-07T09:00:00Z" });
  const newRunning = row({ databaseId: 2, status: "in_progress", conclusion: "", url: "https://x/runs/2", createdAt: "2026-12-07T11:00:00Z" }); // prettier-ignore
  const newGreen = { ...newRunning, status: "completed", conclusion: "success" };
  const w = world([
    [oldRed, newRunning],
    [newGreen, oldRed],
  ]);
  assert.deepEqual(await waitForRun(Q, {}, w.deps), { state: "success", url: "https://x/runs/2" });
});

test("waitForRun: no run within the grace is undecided no-run, after the default 90 s", async () => {
  const w = world([[]]);
  const v = await waitForRun(Q, {}, w.deps);
  assert.deepEqual(v, { state: "undecided", reason: "no-run", detail: "no run started within 90 s" }); // prettier-ignore
  assert.equal(w.reads(), 7); // reads at 0, 15, ... 90 s
});

test("waitForRun: a run that appears inside the grace is waited on", async () => {
  const w = world([[], [], [row({})]]);
  assert.equal((await waitForRun(Q, {}, w.deps)).state, "success");
});

test("waitForRun: a cancelled run is undecided cancelled, not failed", async () => {
  const w = world([[row({ conclusion: "cancelled" })]]);
  assert.deepEqual(await waitForRun(Q, {}, w.deps), {
    state: "undecided",
    reason: "cancelled",
    detail: "the run was cancelled",
    url: "https://x/runs/1",
  });
});

test("waitForRun: still running at the limit is undecided time-limit; the default limit is 20 min", async () => {
  const w = world([[row({ status: "in_progress", conclusion: "" })]]);
  assert.deepEqual(await waitForRun(Q, {}, w.deps), {
    state: "undecided",
    reason: "time-limit",
    detail: "still running after 1200 s",
    url: "https://x/runs/1",
  });
  const short = world([[row({ status: "in_progress", conclusion: "" })]]);
  const v = await waitForRun(Q, { pollMs: 1_000, limitMs: 3_000 }, short.deps);
  assert.equal(v.state === "undecided" && v.reason, "time-limit");
  assert.deepEqual(short.slept, [1_000, 1_000, 1_000]);
});

test("waitForRun: a gh failure never throws — undecided gh-error with gh's text", async () => {
  const w = world([[row({ status: "in_progress", conclusion: "" })], new Error("HTTP 502 Bad Gateway")]); // prettier-ignore
  assert.deepEqual(await waitForRun(Q, {}, w.deps), {
    state: "undecided",
    reason: "gh-error",
    detail: "cannot read the ci.yml runs on main of o/r: HTTP 502 Bad Gateway",
  });
});
