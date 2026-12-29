// The small route (#324) in the flow machine and its rules: Contract goes to Build (no Design, no
// Plan), Build → Review asks no slices, and a return to Design ends the route. Pure: no board file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedMoves, move } from "./flow-machine.js";
import { dropsOf } from "./flow-machine.drops.js";
import { FLOW_VERSION, flowRules, setFlow } from "./flow-task.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** A v2 flow of #84 at `at`. @param {string} at @param {Partial<FlowState>} [more] @returns {FlowState} */
const at = (at, more = {}) => ({ issue: "84", at, triage: 0, fix: 0, prFix: 0, v: FLOW_VERSION, ...more }); // prettier-ignore

test("small route: Contract goes to Build and not to Design; today's path goes to Design", () => {
  const small = at("contract", { route: "small", request: "a small fix" });
  assert.ok(allowedMoves(small).includes("build"));
  assert.ok(!allowedMoves(small).includes("design"));
  assert.equal(move(small, "build").state?.at, "build");
  const today = at("contract");
  assert.ok(allowedMoves(today).includes("design"));
  assert.match(move(today, "build").error ?? "", /refused/);
  const bug = at("contract", { route: "bug" });
  assert.ok(!allowedMoves(bug).includes("build"), "the bug route keeps Design");
});

test("small route: Build → Review needs no slices; with no Design today's path is refused", () => {
  const small = at("build", { route: "small" });
  const res = flowRules(small, move(small, "review"), "84");
  assert.equal(res.error, undefined, res.error);
  assert.equal(res.state?.at, "review");
  const today = at("build");
  assert.match(flowRules(today, move(today, "review"), "84").error ?? "", /refused/);
});

test("small route: a return to Design on the owner's word drops the route and says it ends the short path", () => {
  const small = at("build", { route: "small", request: "small" });
  assert.match(dropsOf(small, "design")?.text ?? "", /the short path/);
  const back = move(small, "design").state;
  assert.equal(back?.at, "design");
  assert.equal(back?.route, undefined);
  const waiting = move(small, "waiting-owner").state;
  assert.ok(waiting);
  const fromWait = move(waiting, "design").state;
  assert.equal(fromWait?.route, undefined);
  const bug = move(at("build", { route: "bug" }), "design").state;
  assert.equal(bug?.route, "bug", "the bug route is not dropped");
});

/** A board of one open flow task holding `flow`. @param {FlowState} flow
 * @returns {import("../../../lib/types.js").Task[]} */
const boardOf = (flow) => [{ id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", flow, created: "" }]; // prettier-ignore

test("small route: the return to Design needs the owner's confirmation, from Build and from Waiting for the owner", () => {
  const fromBuild = at("build", { route: "small", request: "small" });
  const fromWait = at("waiting-owner", { from: "build", route: "small", request: "small" });
  for (const flow of [fromBuild, fromWait]) {
    const list = boardOf(flow);
    const refused = setFlow(list, { issue: 84, to: "design" }, "2026-12-29T10:00:00Z");
    assert.match(refused.error ?? "", /cancels the short path.*confirmed: true/, flow.at);
    assert.equal(refused.list, list, "nothing changes");
    assert.equal(refused.list[0]?.flow?.route, "small");
    const moved = setFlow(list, { issue: 84, to: "design", confirmed: true }, "2026-12-29T10:00:00Z"); // prettier-ignore
    assert.equal(moved.error, undefined, moved.error);
    assert.deepEqual([moved.list[0]?.flow?.at, moved.list[0]?.flow?.route], ["design", undefined]);
  }
});

test("small route: a checked start keeps the route and the request at the step asked, Screening by default", () => {
  const out = setFlow([], { issue: 84, _route: "small", _request: "a small fix" }, "2026-12-29T10:00:00Z"); // prettier-ignore
  const flow = out.list[0]?.flow;
  assert.deepEqual([flow?.at, flow?.route, flow?.request], ["screening", "small", "a small fix"]);
  const triage = setFlow([], { issue: 85, to: "triage", _route: "small", _request: "small" }, "2026-12-29T10:00:00Z"); // prettier-ignore
  assert.equal(triage.list[0]?.flow?.at, "triage");
  const plain = setFlow([], { issue: 86, _route: "small" }, "2026-12-29T10:00:00Z");
  assert.equal(plain.list[0]?.flow?.route, undefined, "no request: no route");
});
