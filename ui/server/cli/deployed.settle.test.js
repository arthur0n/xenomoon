// deployedVerdict on a run still in progress (#201): a deploy job that succeeded beside one that
// has not finished is not a deploy yet; the run is the run in progress. Pure, no gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deployedVerdict } from "./deployed.js";

const LANDING = "a".repeat(40);
const NEWER = "c".repeat(40);
const contains = (/** @type {string} */ sha) => sha === LANDING || sha === NEWER;
/** @param {string} sha @param {number} id @param {object[]} jobs @param {object} [over] */
const run = (sha, id, jobs, over = {}) => ({
  id, url: `https://x/runs/${id}`, sha, status: "completed", conclusion: "success", jobs, ...over,
}); // prettier-ignore
const RUNNING = { status: "in_progress", conclusion: "" };
/** @param {import("./deployed.js").VerdictRun[]} runs */
const verdict = (runs) => deployedVerdict({ landing: LANDING, runs, contains });

test("a carrying run with one deploy job green and another still running is waiting on that run, not deployed", () => {
  const unfinished = [
    [
      { name: "Deploy API", conclusion: "success" },
      { name: "Deploy Web", conclusion: "" },
    ],
    [
      { name: "Deploy API", conclusion: "success" },
      { name: "Deploy Web", status: "in_progress" },
    ],
    [{ name: "Deploy API", conclusion: "success", status: "completed" }, { name: "Deploy Web", status: "queued", conclusion: null }], // prettier-ignore
  ];
  for (const jobs of unfinished) {
    const v = verdict([run(LANDING, 1, /** @type {object[]} */ (jobs), RUNNING)]);
    assert.deepEqual(v, { state: "waiting", url: "https://x/runs/1" }, JSON.stringify(jobs));
  }
});

test("the same run once settled: the late failure is failed, both green is deployed", () => {
  const late = verdict([run(LANDING, 1, [{ name: "Deploy API", conclusion: "success" }, { name: "Deploy Web", conclusion: "failure" }])]); // prettier-ignore
  assert.equal(late.state === "failed" && late.failedJob, "Deploy Web");
  const both = verdict([run(LANDING, 1, [{ name: "Deploy API", conclusion: "success" }, { name: "Deploy Web", conclusion: "success" }])]); // prettier-ignore
  assert.deepEqual(both, { state: "deployed", url: "https://x/runs/1", sha: LANDING });
});

test("an older settled deploy still decides deployed while a newer carrying run is half done", () => {
  const runs = [
    run(NEWER, 2, [{ name: "Deploy API", conclusion: "success" }, { name: "Deploy Web", conclusion: "" }], RUNNING), // prettier-ignore
    run(LANDING, 1, [{ name: "Deploy API", conclusion: "success" }]),
  ];
  assert.deepEqual(verdict(runs), { state: "deployed", url: "https://x/runs/1", sha: LANDING });
});

test("a completed run whose deploy job reports no conclusion is not a deploy (no unfinished job counts)", () => {
  const odd = verdict([run(LANDING, 1, [{ name: "Deploy API", conclusion: "success" }, { name: "Deploy Web" }])]); // prettier-ignore
  assert.notEqual(odd.state, "deployed");
});

test("an older carrying run with a failed deploy job and a newer carrying run still going is waiting on the newer run", () => {
  const failedOld = run(LANDING, 1, [{ name: "deploy", conclusion: "failure" }]);
  const retry = run(NEWER, 2, [{ name: "deploy", status: "in_progress", conclusion: null }], RUNNING); // prettier-ignore
  assert.deepEqual(verdict([retry, failedOld]), { state: "waiting", url: "https://x/runs/2" });
  const queued = run(NEWER, 3, [], RUNNING);
  assert.deepEqual(verdict([queued, failedOld]), { state: "waiting", url: "https://x/runs/3" });
});

test("the newest carrying run that says something decides: a newer run that deploys nothing (skipped, cancelled) is passed over", () => {
  const failedOld = run(LANDING, 1, [{ name: "deploy", conclusion: "failure" }]);
  const skipped = run(NEWER, 2, [{ name: "deploy", conclusion: "skipped" }]);
  const cancelled = run(NEWER, 3, [{ name: "deploy", conclusion: "cancelled" }], { conclusion: "cancelled" }); // prettier-ignore
  const v = verdict([cancelled, skipped, failedOld]);
  assert.deepEqual(v, {
    state: "failed",
    url: "https://x/runs/1",
    sha: LANDING,
    failedJob: "deploy",
  });
  const runningOld = run(LANDING, 1, [{ name: "deploy", status: "in_progress", conclusion: null }], RUNNING); // prettier-ignore
  const failedNew = run(NEWER, 2, [{ name: "deploy", conclusion: "timed_out" }]);
  assert.equal(verdict([failedNew, runningOld]).state, "failed");
  assert.deepEqual(verdict([skipped]), { state: "waiting" });
});
