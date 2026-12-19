// #191: the outside landing's gate, the quiet outside Build, landAfter, the release at Proof, the
// landing marker and the records guard at Proof → Done, on plain data (setFlow, flowNext, questionGate).
import { test } from "node:test";
import assert from "node:assert/strict";
import { flowNext, questionGate, setFlow, waitIssueRefusal } from "./flow-task.js";
import { commitLands } from "./flow-task.outside.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").Task} Task */

const NOW = "2026-12-17T10:00:00.000Z";
const LANDED = { repo: "/r", ref: "main", sha: "a".repeat(40) };
/** @type {import("./flow-task.outside.js").OutsideCheck} */
const PASS = () => ({ ready: true, outside: LANDED });

/** @param {string} id @param {Partial<FlowState>} flow @returns {Task} */
const task = (id, flow) => ({
  id,
  title: `#${flow.issue ?? "84"}`,
  owner: "agent",
  status: "in_progress",
  kind: "flow",
  created: NOW,
  flow: { issue: "84", at: "plan", triage: 0, fix: 0, ...flow },
});

/** setFlow on one flow task of #84. @param {Partial<FlowState>} flow @param {Record<string, unknown>} op
 * @param {import("./flow-task.js").FlowOpts} [opts] */
const moveOne = (flow, op, opts = {}) =>
  setFlow([task("t1", flow)], { issue: 84, ...op }, NOW, opts);

/** @param {{ list: Task[] }} r */
const flowOf = (r) => /** @type {FlowState} */ (r.list[0]?.flow);

test("Plan → Proof is refused with no outside check, and with a check that finds nothing", () => {
  const out = { buildOutside: true };
  assert.match(String(moveOne({}, { to: "proof" }, out).error), /only a commit of the issue on main/); // prettier-ignore
  const none = () => ({ ready: /** @type {false} */ (false), missing: "no (#84) commit on main" });
  assert.match(String(moveOne({}, { to: "proof" }, { ...out, outsideCheck: none }).error), /no \(#84\) commit on main/); // prettier-ignore
});

test("Plan (outside project) and Ready, not published (any project) → Proof pass the check, with the landing marker and the commit", () => {
  for (const [at, buildOutside] of /** @type {const} */ ([
    ["plan", true],
    ["ready-not-published", false],
  ])) {
    // prettier-ignore
    const r = moveOne({ at }, { to: "proof" }, { outsideCheck: PASS, buildOutside });
    assert.equal(r.error, undefined, at);
    assert.deepEqual([flowOf(r).at, flowOf(r).landing, flowOf(r).outside], ["proof", "merged", LANDED]); // prettier-ignore
  }
});

test("Plan → Proof and Build → Proof only in a project built outside the hub", () => {
  for (const at of ["plan", "build"]) {
    const hub = moveOne({ at }, { to: "proof" }, { outsideCheck: PASS });
    assert.match(String(hub.error), /only for a project built outside the hub/, at);
    const out = moveOne({ at }, { to: "proof" }, { outsideCheck: PASS, buildOutside: true });
    assert.equal(flowOf(out).at, "proof", at);
  }
});

test("an outside Build may stop, refuses Waiting for the owner and a question; a hub Build is unchanged", () => {
  const build = { issue: "84", at: "build", triage: 0, fix: 0 };
  assert.equal(flowNext(build, "84", { buildOutside: true }).mayStop, true);
  assert.equal(flowNext(build).mayStop, false);
  const wait = moveOne({ at: "build" }, { to: "waiting-owner" }, { buildOutside: true });
  assert.match(String(wait.error), /waits for its commit on main/);
  assert.equal(flowOf(moveOne({ at: "build" }, { to: "waiting-owner" })).at, "waiting-owner");
  const asked = questionGate([task("t1", { at: "build" })], 84, { buildOutside: true });
  assert.ok(!asked.ok && /waits for its commit on main/.test(asked.message));
  const hubAsk = questionGate([task("t1", { at: "build" })], 84);
  assert.ok(!hubAsk.ok && /waiting-owner/.test(hubAsk.message));
});

test("landAfter: a free entry into Fix (#217) stamps it, even at the used count; a wait return keeps it", () => {
  for (const at of ["commit", "ready-not-published", "proof-failed"])
    assert.equal(flowOf(moveOne({ at, fix: 3, landAfter: "x" }, { to: "fix" })).landAfter, NOW, at);
  const wait = { at: "waiting-owner", from: "fix", landAfter: "x", wait: { card: "c1", answered: true } }; // prettier-ignore
  assert.deepEqual([flowOf(moveOne(wait, { to: "fix" })).at, flowOf(moveOne(wait, { to: "fix" })).landAfter], ["fix", "x"]); // prettier-ignore
  const issueWait = { at: "waiting-issue", from: "fix", waitsFor: "12", landAfter: "x" };
  assert.equal(flowOf(moveOne(issueWait, { to: "fix" })).landAfter, "x");
});

test("landAfter: set at Design → Plan, a counted Fix and a return to Design; absent on a placed flow", () => {
  assert.equal(flowOf(moveOne({ at: "design" }, { to: "plan" })).landAfter, NOW);
  assert.equal(flowOf(moveOne({ at: "review" }, { to: "fix" })).landAfter, NOW);
  assert.equal(flowOf(moveOne({ at: "ready-not-published" }, { to: "fix" })).landAfter, NOW);
  assert.equal(flowOf(moveOne({ at: "build" }, { to: "design", confirmed: true })).landAfter, NOW);
  assert.equal(flowOf(moveOne({ at: "plan", landAfter: "x" }, { to: "build" })).landAfter, "x");
  const placed = setFlow([], { issue: 84, to: "commit" }, NOW);
  assert.equal(flowOf(placed).landAfter, undefined);
});

test("a move back before Proof clears the landing marker and the commit", () => {
  const r = moveOne({ at: "proof-failed", landing: "merged", outside: LANDED }, { to: "fix" });
  assert.equal(flowOf(r).at, "fix");
  assert.equal(flowOf(r).landing, undefined);
  assert.equal(flowOf(r).outside, undefined);
});

test("an outside landing into Proof releases the issues waiting for it, in the same write", () => {
  const waiter = task("t2", { issue: "85", at: "waiting-issue", from: "build", waitsFor: "84" });
  const r = setFlow([task("t1", {}), waiter], { issue: 84, to: "proof" }, NOW, { outsideCheck: PASS, buildOutside: true }); // prettier-ignore
  assert.equal(r.list[1]?.flow?.at, "build");
  assert.match(String(r.info), /#85 goes on at Build/);
});

test("no new wait on an issue an outside landing moved to Proof", () => {
  const list = [task("t1", { at: "proof", outside: LANDED, landing: "merged" })];
  assert.match(String(waitIssueRefusal(list, "85", { to: "waiting-issue", waitsFor: 84 })), /already out/); // prettier-ignore
});

test("records guard: an outside Proof → Done is refused while a held record is not at the landed ref", () => {
  const held = [{ kind: /** @type {const} */ ("business-rules"), slug: "refund-30", description: "d", sections: {} }]; // prettier-ignore
  const flow = { at: "proof", outside: LANDED, landing: /** @type {const} */ ("merged"), held };
  const missing = moveOne(
    flow,
    { to: "done" },
    { missingAtRef: () => ["business-rules/refund-30"] },
  );
  assert.match(String(missing.error), /not at the landed ref main .*business-rules\/refund-30/);
  assert.match(String(moveOne(flow, { to: "done" }).error), /business-rules\/refund-30/);
  assert.equal(moveOne(flow, { to: "done" }, { missingAtRef: () => [] }).list[0]?.status, "done");
  const hub = moveOne({ at: "proof", held }, { to: "done" });
  assert.equal(hub.list[0]?.status, "done");
});

test("the evidence rule: a citing commit after landAfter; with no landAfter the citation is enough", () => {
  const c = { cited: ["84"], time: "2026-12-17T11:00:00Z" };
  assert.equal(commitLands(c, "84", "2026-12-17T10:00:00Z"), true);
  assert.equal(commitLands(c, "84", "2026-12-17T12:00:00Z"), false);
  assert.equal(commitLands(c, "84"), true);
  assert.equal(commitLands({ ...c, cited: ["8"] }, "84"), false);
});
