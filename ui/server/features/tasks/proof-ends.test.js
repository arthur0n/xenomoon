// #241 slice 4, "The proof ends without you": works → Done with no owner card; a failed proof goes to
// Proof failed and on to Fix with no owner stop and one laptop notice; the other-team production
// card keeps asking, with "Go to Proof failed"; outside work waits at Fix for its new commit.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
import { flowNext, mayStopAt, questionGate, setFlow } from "./flow-task.js";
import { move } from "./flow-machine.js";
import { failedNotice, withFailNotice } from "./proof-run.carry.js";
import { waitOptions } from "./tasks-store.wait.js";
import { sweepLandings } from "./outside-landing.js";
import { issueWithWork } from "../../core/issue-work.js";
import { alertsOf } from "../../core/http/status.js";
import { installFeatures } from "../../start/install-features.js";

installFeatures(); // core's issue-work.js reads the tasks feature through the port

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").Task} Task */

const NOW = "2026-12-25T10:00:00.000Z";
const LATER = "2026-12-25T11:00:00.000Z";
const LANDED = { repo: "/r", ref: "main", sha: "a".repeat(40) };

/** @param {Partial<FlowState>} flow @returns {Task} */
const task = (flow) => ({
  id: "t1",
  title: "#84",
  owner: "agent",
  status: "in_progress",
  kind: "flow",
  created: NOW,
  flow: { issue: "84", at: "proof", triage: 0, fix: 0, prFix: 0, ...flow },
});

/** One move of #84 at `now`. @param {Task[]} list @param {string} to @param {string} [now]
 * @param {import("./flow-task.js").FlowOpts} [opts] */
function step(list, to, now = NOW, opts = {}) {
  const r = setFlow(list, { issue: 84, to }, now, opts);
  assert.equal(r.error, undefined, to);
  return r.list;
}

/** @param {Task[]} list */
const flowOf = (list) => /** @type {FlowState} */ (list[0]?.flow);

test("works: Proof → Done closes with no owner card and no question on the board", () => {
  const list = step([task({})], "done");
  assert.equal(list.length, 1);
  assert.equal(list[0]?.status, "done");
  assert.equal(flowOf(list).at, "done");
  assert.equal(list.filter((t) => t.kind === "question").length, 0);
  assert.equal(alertsOf(list).length, 0);
});

test("fails: Proof → Proof failed → Fix is free of an owner stop, with one notice in the Design's words, kept during Fix and not raised twice", () => {
  const failed = step([task({ proofRun: { tries: 1, at: NOW, session: "s1" } })], "proof-failed");
  const run = flowOf(failed).proofRun;
  assert.deepEqual(run, { tries: 0, notice: { at: NOW, text: "#84: the proof failed, it goes to Fix. No answer needed." } }); // prettier-ignore
  // No owner stop at Proof failed: op next says go on, a question is refused, the reminder nudges.
  assert.equal(flowNext(flowOf(failed)).mayStop, false);
  assert.equal(questionGate(failed, 84).ok, false);
  assert.equal(issueWithWork(/** @type {Task} */ (failed[0]), failed, false), "84");
  const fix = step(failed, "fix", LATER);
  assert.deepEqual(flowOf(fix).proofRun, run); // same notice, same `at`: one laptop alert
  const keys = [failed, fix].map((l) => alertsOf(l).map((a) => `${a.kind}:${a.key}`));
  assert.deepEqual(keys, [[`notice:notice:t1:${NOW}`], [`notice:notice:t1:${NOW}`]]);
  assert.equal(flowOf(step(fix, "commit", LATER)).proofRun, undefined); // leaving Fix clears it
});

test("a second failure raises a new notice; a wait's return to Proof failed and the owner's own pick raise none", () => {
  const again = withFailNotice(/** @type {FlowState} */ (flowOf([task({})])), /** @type {FlowState} */ ({ ...flowOf([task({})]), at: "proof-failed" }), LATER); // prettier-ignore
  assert.equal(again.proofRun?.notice?.at, LATER);
  const at = (/** @type {string} */ where, /** @type {string} */ from) => /** @type {FlowState} */ ({ ...flowOf([task({})]), at: where, from }); // prettier-ignore
  const back = { ...at("proof-failed", "x") };
  assert.equal(withFailNotice(at("waiting-owner", "proof-failed"), back, NOW).proofRun, undefined);
  assert.equal(withFailNotice(at("waiting-owner", "proof"), back, NOW).proofRun, undefined);
  // Done's exit (#232) and a task that starts at Proof failed are failures too.
  assert.equal(withFailNotice(at("done", "x"), back, NOW).proofRun?.notice?.text, failedNotice("84")); // prettier-ignore
  assert.equal(withFailNotice(undefined, back, NOW).proofRun?.notice?.at, NOW);
});

test("other-team production: the wait card from Proof keeps asking, with one more button, Go to Proof failed, whose pick moves there", () => {
  const w = move(flowOf([task({})]), "waiting-owner").state;
  assert.ok(w);
  assert.equal(flowNext(w).mayStop, true); // the owner's card: a stop, as today
  const labels = waitOptions(w).map((o) => o.label);
  assert.deepEqual(labels, ["Go on at Proof", "Go to Proof failed"]);
  const to = waitOptions(w).find((o) => o.label === "Go to Proof failed")?.to;
  assert.equal(to, "proof-failed");
  assert.equal(move(w, "proof-failed").state?.at, "proof-failed");
});

test("outside-built work waits at Fix for its new commit: a quiet stop, then its landing moves it to Proof", async () => {
  const fix = [task({ at: "fix", fixBy: "free", landAfter: NOW })];
  assert.equal(mayStopAt("fix", true), true);
  assert.equal(mayStopAt("fix", false), false);
  assert.equal(issueWithWork(/** @type {Task} */ (fix[0]), fix, true), undefined);
  assert.deepEqual(flowNext(flowOf(fix), "84", { buildOutside: true }).forward.map((m) => m.to).includes("proof"), true); // prettier-ignore
  const pass = () => ({ ready: /** @type {const} */ (true), outside: LANDED });
  const proof = step(fix, "proof", LATER, { buildOutside: true, outsideCheck: pass });
  assert.deepEqual([flowOf(proof).at, flowOf(proof).landing], ["proof", "merged"]);
  const hub = setFlow(fix, { issue: 84, to: "proof" }, LATER, { outsideCheck: pass });
  assert.match(String(hub.error), /Fix → Proof is only for a project built outside the hub/);
  /** @type {unknown[]} */
  const landed = [];
  await sweepLandings({
    readTasks: () => fix,
    check: pass,
    landOutside: (l) => (landed.push(l), { skipped: "test" }),
    broadcast: () => {},
    buildOutside: () => true,
    log: () => {},
  });
  assert.deepEqual(landed.map((l) => /** @type {{ from: string, landAfter: string }} */ (l)).map((l) => [l.from, l.landAfter]), [["fix", NOW]]); // prettier-ignore
});
