// runById and waitForRunId (#201) with gh injected: one run by its id in, one verdict out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runById, waitForRunId } from "./ci-run.js";

const URL9 = "https://x/runs/9";
const BAD_JOBS = { jobs: [{ name: "deploy", conclusion: "failure", steps: [{ name: "push", conclusion: "failure" }] }] }; // prettier-ignore

/** gh answering each `run view` read with the next of `runs` (the last repeats; an Error throws),
 * the jobs read with `jobs`; the clock moves only by sleep. @param {(object | Error | null)[]} runs @param {object} [jobs] */
function world(runs, jobs = BAD_JOBS) {
  let t = 0;
  let n = 0;
  /** @type {string[]} */ const calls = [];
  const deps = {
    now: () => t,
    sleep: async (/** @type {number} */ ms) => void (t += ms),
    gh: (/** @type {string[]} */ a) => {
      calls.push(a.join(" "));
      if (a.includes("jobs")) return JSON.stringify(jobs);
      const next = runs[Math.min(n++, runs.length - 1)];
      if (next instanceof Error) throw next;
      return JSON.stringify(next);
    },
  };
  return { deps, calls };
}
const run = (/** @type {object} */ o) => ({ databaseId: 9, status: "completed", conclusion: "success", url: URL9, ...o }); // prettier-ignore

test("runById: queued or running is running, success is success, each with the run's link", () => {
  assert.deepEqual(runById({ repo: "o/r", id: 9 }, world([run({ status: "queued", conclusion: "" })]).deps), { state: "running", url: URL9 }); // prettier-ignore
  assert.deepEqual(runById({ repo: "o/r", id: 9 }, world([run({})]).deps), { state: "success", url: URL9 }); // prettier-ignore
});

test("runById: a red run names its first failed job and step, the jobs read by the id asked for even when the answer has no databaseId", () => {
  const w = world([{ status: "completed", conclusion: "failure", url: URL9 }]);
  assert.deepEqual(runById({ repo: "o/r", id: 9 }, w.deps), { state: "failed", url: URL9, failedStep: "deploy / push", conclusion: "failure" }); // prettier-ignore
  assert.deepEqual(w.calls, ["run view 9 -R o/r --json databaseId,status,conclusion,url", "run view 9 -R o/r --json jobs"]); // prettier-ignore
  const bare = world([run({ conclusion: "timed_out" })], { jobs: [] });
  assert.equal(/** @type {{ failedStep: string }} */ (runById({ repo: "o/r", id: 9 }, bare.deps)).failedStep, "run timed_out"); // prettier-ignore
});

test("runById: a failed or non-run answer throws, naming the run; it never guesses a state", () => {
  assert.throws(() => runById({ repo: "o/r", id: 9 }, world([new Error("HTTP 502")]).deps), /cannot read run 9 of o\/r: HTTP 502/); // prettier-ignore
  assert.throws(() => runById({ repo: "o/r", id: 9 }, world([null]).deps), /cannot read run 9 of o\/r: gh did not answer a run/); // prettier-ignore
  const noJobs = { ...world([run({ conclusion: "failure" })]).deps, gh: (/** @type {string[]} */ a) => { if (a.includes("jobs")) throw new Error("HTTP 500"); return JSON.stringify(run({ conclusion: "failure" })); } }; // prettier-ignore
  assert.throws(() => runById({ repo: "o/r", id: 9 }, noJobs), /cannot read the jobs of run 9 of o\/r: HTTP 500/); // prettier-ignore
});

test("waitForRunId: a cancelled run is undecided cancelled with its link; a red run whose jobs cannot be read is undecided gh-error, never a throw", async () => {
  const stop = world([run({ status: "in_progress", conclusion: "" }), run({ conclusion: "cancelled" })], { jobs: [] }); // prettier-ignore
  assert.deepEqual(await waitForRunId({ repo: "o/r", id: 9 }, {}, stop.deps), { state: "undecided", reason: "cancelled", detail: "the run was cancelled", url: URL9 }); // prettier-ignore
  const blind = { ...world([run({ conclusion: "failure" })]).deps, gh: (/** @type {string[]} */ a) => { if (a.includes("jobs")) throw new Error("HTTP 500"); return JSON.stringify(run({ conclusion: "failure" })); } }; // prettier-ignore
  const v = await waitForRunId({ repo: "o/r", id: 9 }, {}, blind);
  assert.equal(v.state === "undecided" && v.reason, "gh-error");
});
