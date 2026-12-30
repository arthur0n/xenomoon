// The landing the board keeps (#155): the Publish check's pass says what it saw land
// (publish-check.js publishVerdict / landingOf), the Publish → Waiting for the proof move records it
// as `landing`, it stays through Proof and Done, and a move back before Proof clears it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setFlow } from "./flow-task.js";
import { publishVerdict } from "./publish-check.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("./publish-check.js").PublishFacts} PublishFacts */

const NOW = "2026-12-11T00:00:00.000Z";

/** A flow task of #84 at `at`. @param {string} at @param {Partial<FlowState>} [over] @returns {Task[]} */
const at = (at, over = {}) => [
  {
    id: "t1",
    title: `#84 · ${at}`,
    owner: "agent",
    status: "pending",
    kind: "flow",
    created: NOW,
    flow: { issue: "84", at, triage: 0, fix: 0, ...over },
  },
];

/** @param {Task[]} list @param {string} to @param {import("./flow-task.js").FlowOpts} [opts] */
const moved = (list, to, opts) => {
  const r = setFlow(list, { issue: 84, to }, NOW, opts);
  assert.equal(r.error, undefined, to);
  return r.list[0]?.flow;
};

test("publish → waiting-proof records landing when the check saw the merge, and not otherwise", () => {
  const seen = moved(at("publish"), "waiting-proof", {
    publishCheck: () => ({ ready: true, landing: "merged" }),
  });
  assert.equal(seen?.landing, "merged");
  const notSeen = moved(at("publish"), "waiting-proof", { publishCheck: () => ({ ready: true }) });
  assert.equal(notSeen && "landing" in notSeen, false);
});

test("landing stays through Proof, Proof failed and Done; a move back before Proof clears it", () => {
  const kept = { landing: /** @type {"merged"} */ ("merged") };
  assert.equal(moved(at("waiting-proof", kept), "proof")?.landing, "merged");
  assert.equal(moved(at("proof", kept), "proof-failed")?.landing, "merged");
  assert.equal(moved(at("proof", kept), "done")?.landing, "merged");
  const back = moved(at("proof-failed", kept), "fix");
  assert.equal(back?.at, "fix");
  assert.equal(back && "landing" in back, false);
});

const OPEN = { number: 7, merged: false, mergeCommit: "", headRefName: "fix/84", headRefOid: "" };

/** @param {Partial<PublishFacts>} over @returns {PublishFacts} */
const facts = (over) => ({
  issue: "84",
  errors: [],
  howFar: "merged",
  ways: { way: "pr-into-main", main: "main", goLive: "none" },
  pr: null,
  promotion: null,
  mainCommit: null,
  deployWorkflow: "",
  run: null,
  branchLeft: false,
  worktrees: [],
  ...over,
});

test("publish → waiting-proof keeps in the task's note what the check let pass (#320), after the move's own note", () => {
  const publishCheck = () => /** @type {const} */ ({ ready: true, dropped: "local branch fix/84" });
  const note = (/** @type {string} */ to, was = "", /** @type {string | undefined} */ said = undefined) =>
    setFlow(at(to === "waiting-proof" ? "publish" : "build").map((t) => ({ ...t, note: was })), { issue: 84, to, note: said }, NOW, { publishCheck }).list[0]?.note; // prettier-ignore
  const left = "Cleanup left: local branch fix/84";
  assert.equal(note("waiting-proof"), left);
  assert.equal(note("waiting-proof", undefined, "my words"), `my words\n${left}`);
  assert.equal(note("waiting-proof", "my words"), `my words\n${left}`);
  assert.equal(note("waiting-proof", undefined, "Cleanup left: x"), "Cleanup left: x");
  assert.equal(note("review", "kept"), "kept");
});

test("publishVerdict: merged PR or a main commit under push-to-main → landing merged; else none", () => {
  const merged = { ...OPEN, merged: true, mergeCommit: "m".repeat(40) };
  assert.deepEqual(publishVerdict(facts({ pr: merged })), { ready: true, landing: "merged" });
  /** @type {PublishFacts["ways"]} */
  const pushWay = { way: "push-to-main", main: "main", goLive: "none" };
  const push = facts({ ways: pushWay, howFar: "push", mainCommit: "c".repeat(40) });
  assert.deepEqual(publishVerdict(push), { ready: true, landing: "merged" });
  assert.deepEqual(publishVerdict(facts({ howFar: "pr", pr: OPEN })), { ready: true });
  assert.deepEqual(publishVerdict(facts({ howFar: "commit" })), { ready: true });
  const refused = publishVerdict(facts({ pr: OPEN }));
  assert.equal(refused.ready, false);
  assert.equal("landing" in refused, false);
});
