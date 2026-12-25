import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_LIMIT } from "./flow-machine.js";
import { FLOW_VERSION, flowNext, setFlow } from "./flow-task.js";
import {
  ackNoneKept,
  answerFindings,
  approve,
  checkDesign,
  dropFinding,
  markSlice,
  saveAttack,
} from "./design-record.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").DesignFinding} DesignFinding */

const READY_LINES = {
  ...Object.fromEntries(
    ["ui", "api", "server", "db", "external", "deploy"].map((k) => [k, "no change"]),
  ),
  test: "unit test: existing a.test.js. For this change, prove it works with npm test",
  notDelivered: "none",
};

const T = (/** @type {number} */ n) => `2026-11-28T00:00:0${n}.000Z`;

/** @type {DesignFinding} */
const F1 = { id: "F1", severity: "P1", title: "a finding", text: "the whole block" };

/** @param {FlowState} s @param {string} at @returns {FlowState} */
function approved(s, at) {
  const checked = checkDesign({ lines: READY_LINES, slices: [{ title: "s", text: "t" }] });
  assert.ok(checked.design, checked.error);
  const r = approve(s, checked.design, { slices: { 1: "approve" } }, at);
  assert.ok(r.state, r.error);
  return r.state;
}

/** @param {FlowState} s @param {DesignFinding[]} findings @param {string} at @returns {FlowState} */
function attacked(s, findings, at) {
  const r = saveAttack(s, findings, at);
  assert.ok(r.state, r.error);
  return r.state;
}

/** @param {FlowState} s @param {Record<string, "change" | "leave">} a @param {string} at @returns {FlowState} */
function answered(s, a, at) {
  const r = answerFindings(s, a, at);
  assert.ok(r.state, r.error);
  return r.state;
}

/** A one-task list with issue 84 in `flow`. @param {FlowState} flow @returns {Task[]} */
const listOf = (flow) => [
  {
    id: "t1",
    title: "#84 · flow",
    owner: "agent",
    status: "in_progress",
    kind: "flow",
    created: T(0),
    flow,
  },
];

/** A marked flow at Design, no record. @returns {FlowState} */
const atDesign = () => ({ issue: "84", at: "design", triage: 0, fix: 0, v: FLOW_VERSION });

/** Drive design → plan and expect a refusal: error names the issue and the move, list is the same. @param {FlowState} flow @param {RegExp} missing */
function refusedPlan(flow, missing) {
  const list = listOf(flow);
  const r = setFlow(list, { issue: 84, to: "plan" }, T(9));
  assert.match(r.error ?? "", /#84/);
  assert.match(r.error ?? "", /move Design → Plan is refused/);
  assert.match(r.error ?? "", missing);
  assert.equal(r.list, list);
  assert.equal(r.list[0]?.flow?.at, "design");
}

/** @param {FlowState} flow */
function allowedPlan(flow) {
  const r = setFlow(listOf(flow), { issue: 84, to: "plan" }, T(9));
  assert.equal(r.error, undefined);
  assert.equal(r.list[0]?.flow?.at, "plan");
}

test("design → plan is refused with no approval", () => {
  refusedPlan(atDesign(), /has not approved the Design/);
});

test("design → plan is refused with an approval and no saved attack", () => {
  refusedPlan(approved(atDesign(), T(1)), /was not attacked/);
});

test("design → plan is refused while a finding has no answer", () => {
  const s = attacked(approved(atDesign(), T(1)), [F1], T(2));
  refusedPlan(s, /finding F1 has no answer/);
});

test('design → plan is refused when a finding answered "change" is newer than the approval', () => {
  const s = answered(attacked(approved(atDesign(), T(1)), [F1], T(2)), { F1: "change" }, T(3));
  refusedPlan(s, /answered "change" after the last approval/);
});

test("design → plan is allowed: attack with no findings, all findings left, or a change older than the approval", () => {
  allowedPlan(attacked(approved(atDesign(), T(1)), [], T(2)));
  allowedPlan(answered(attacked(approved(atDesign(), T(1)), [F1], T(2)), { F1: "leave" }, T(3)));
  // The change answer (T3) is older than the new approval (T4); the attack survives it.
  const changed = answered(
    attacked(approved(atDesign(), T(1)), [F1], T(2)),
    { F1: "change" },
    T(3),
  );
  allowedPlan(approved(changed, T(4)));
});

test("design → plan with every finding dropped needs the owner's OK of the 0-kept screen; with one kept it needs that answer, not the OK", () => {
  const base = attacked(approved(atDesign(), T(1)), [F1, { ...F1, id: "F2", kind: "tech" }], T(2));
  const drop = (/** @type {FlowState} */ s, /** @type {string} */ id) => {
    const r = dropFinding(
      s,
      { id, why: "settled", by: "senior-analyst", findingTitle: F1.title },
      T(3),
    );
    assert.ok(r.state, r.error);
    return r.state;
  };
  const one = drop(base, "F1");
  refusedPlan(one, /finding F2 has no answer/);
  allowedPlan(answered(one, { F2: "leave" }, T(4)));
  const all = drop(one, "F2");
  refusedPlan(all, /every finding \(2\) was dropped/);
  const ok = ackNoneKept(all, T(5));
  assert.ok(ok.state, ok.error);
  allowedPlan(ok.state);
});

/** A marked flow with a full record, at `at` (a later step), ready to return to Design. @param {Partial<FlowState>} over @returns {FlowState} */
const withRecord = (over) => ({
  ...answered(attacked(approved(atDesign(), T(1)), [F1], T(2)), { F1: "leave" }, T(3)),
  ...over,
});

/** @param {FlowState} before @param {FlowState | undefined} after */
function dropsRecord(before, after) {
  assert.ok(before.design && before.attack, "the record to drop is there before the return");
  assert.equal(after?.at, "design");
  assert.equal("design" in (after ?? {}), false);
  assert.equal("attack" in (after ?? {}), false);
  assert.equal(after?.fix, before.fix);
  assert.equal(after?.triage, before.triage);
  const back = /** @type {FlowState} */ (after);
  // Until a new approval the way to Plan stays shut.
  refusedPlan(back, /has not approved the Design/);
  // A new approval alone is not enough: the old attack is gone, a new one must run.
  const reapproved = approved(back, T(5));
  refusedPlan(reapproved, /was not attacked/);
  // The new attack is accepted (the old one no longer blocks it) and, answered, opens Plan.
  allowedPlan(answered(attacked(reapproved, [F1], T(6)), { F1: "leave" }, T(7)));
}

test("fix → design (redesign, round 3) drops the approval and the attack, keeps the counters", () => {
  const before = withRecord({ at: "fix", fix: FIX_LIMIT, prFix: 0, triage: 1 });
  const r = setFlow(listOf(before), { issue: 84, to: "design", confirmed: true }, T(9));
  assert.equal(r.error, undefined);
  dropsRecord(before, r.list[0]?.flow);
  assert.equal(r.list[0]?.flow?.redesigned, true);
});

test("waiting-owner entered from build → design drops the approval and the attack the same way", () => {
  const before = withRecord({ at: "waiting-owner", from: "build", fix: 2, prFix: 0, triage: 1 });
  const r = setFlow(listOf(before), { issue: 84, to: "design", confirmed: true }, T(9));
  assert.equal(r.error, undefined);
  dropsRecord(before, r.list[0]?.flow);
});

test("plan → waiting-owner → design (the owner's word) drops the approval and the attack the same way", () => {
  const before = withRecord({ at: "plan", fix: 0, triage: 1 });
  const wait = setFlow(listOf(before), { issue: 84, to: "waiting-owner" }, T(8));
  assert.equal(wait.error, undefined);
  assert.equal(wait.list[0]?.flow?.from, "plan");
  assert.deepEqual(wait.list[0]?.flow?.attack, before.attack, "waiting alone keeps the record");
  const r = setFlow(wait.list, { issue: 84, to: "design", confirmed: true }, T(9));
  assert.equal(r.error, undefined);
  dropsRecord(before, r.list[0]?.flow);
});

test("plan → design (#153): refused once with what it cancels, nothing written; with confirmed: true it drops the record", () => {
  const before = withRecord({ at: "plan" });
  const list = listOf(before);
  const r = setFlow(list, { issue: 84, to: "design" }, T(9));
  assert.equal(
    r.error,
    'op "flow" refused: the move Plan → Design for #84 cancels the approved Design, its Codex attack and its slices. Tell the owner what this cancels, then call again with `confirmed: true`.',
  );
  assert.equal(r.list, list);
  const ok = setFlow(list, { issue: 84, to: "design", confirmed: true }, T(9));
  assert.equal(ok.error, undefined);
  dropsRecord(before, ok.list[0]?.flow);
});

test("a move that drops nothing never needs confirmed (#153): build → waiting-owner and review → commit go through without it", () => {
  for (const at of ["build", "review"]) {
    const r = setFlow(listOf(withRecord({ at })), { issue: 84, to: at === "build" ? "waiting-owner" : "commit" }, T(9)); // prettier-ignore
    assert.equal(r.error, undefined, at);
  }
});

test("waiting-owner entered from design → design leaves the record untouched", () => {
  const before = withRecord({ at: "waiting-owner", from: "design" });
  const r = setFlow(listOf(before), { issue: 84, to: "design" }, T(9));
  assert.equal(r.error, undefined);
  assert.equal(r.list[0]?.flow?.at, "design");
  assert.deepEqual(r.list[0]?.flow?.design, before.design);
  assert.deepEqual(r.list[0]?.flow?.attack, before.attack);
  // No return: the saved attack stays, and a second attack on it is refused.
  const again = saveAttack(/** @type {FlowState} */ (r.list[0]?.flow), [], T(10));
  assert.equal(again.state, undefined);
  assert.match(again.error ?? "", /#84 was already attacked \(1 finding\)/);
});

test("contract → design changes nothing on the record", () => {
  const before = withRecord({ at: "contract" });
  const r = setFlow(listOf(before), { issue: 84, to: "design" }, T(9));
  assert.equal(r.error, undefined);
  assert.deepEqual(r.list[0]?.flow?.design, before.design);
  assert.deepEqual(r.list[0]?.flow?.attack, before.attack);
});

test("a task without v: design → plan needs no record, and a return to design drops the approval and the attack", () => {
  const { v: _v, ...old } = atDesign();
  const r = setFlow(listOf(old), { issue: 84, to: "plan" }, T(9));
  assert.equal(r.error, undefined);
  assert.equal(r.list[0]?.flow?.at, "plan");
  assert.ok(!("v" in (r.list[0]?.flow ?? {})));
  // The same return paths that drop the record on a marked task drop it here too, and the
  // task stays unmarked (no version-gated check is enrolled).
  for (const over of [
    { at: "fix", fix: FIX_LIMIT },
    { at: "waiting-owner", from: "build" },
    { at: "waiting-owner", from: "plan" },
  ]) {
    const { v: _w, ...rec } = withRecord(over);
    assert.ok(rec.design && rec.attack, over.at);
    const back = setFlow(listOf(rec), { issue: 84, to: "design", confirmed: true }, T(9));
    assert.equal(back.error, undefined, over.at);
    const flow = back.list[0]?.flow;
    assert.equal(flow?.at, "design");
    assert.equal("design" in (flow ?? {}), false, `${over.at} ${over.from ?? ""}`);
    assert.equal("attack" in (flow ?? {}), false, `${over.at} ${over.from ?? ""}`);
    assert.equal("v" in (flow ?? {}), false);
    // Still unmarked: design → plan needs no record.
    const on = setFlow(back.list, { issue: 84, to: "plan" }, T(10));
    assert.equal(on.error, undefined, over.at);
  }
});

const TITLES = ["Alpha", "Beta", "Gamma"];

/** A marked flow at build with an approved Design of `n` slices; the slices in `done` are marked through markSlice. @param {number} n @param {number[]} done @returns {FlowState} */
function building(n, done) {
  const checked = checkDesign({
    lines: READY_LINES,
    slices: TITLES.slice(0, n).map((title) => ({ title, text: `do ${title}` })),
  });
  assert.ok(checked.design, checked.error);
  const slices = /** @type {Record<string, "approve">} */ (
    Object.fromEntries(TITLES.slice(0, n).map((_t, i) => [i + 1, "approve"]))
  );
  const r = approve(atDesign(), checked.design, { slices }, T(1));
  assert.ok(r.state, r.error);
  let s = /** @type {FlowState} */ ({ ...r.state, at: "build" });
  for (const k of done) {
    const m = markSlice(s, k);
    assert.ok(m.state, m.error);
    s = m.state;
  }
  return s;
}

/** Drive build → review and expect a refusal that names the issue, the move and every open slice (and no finished one). @param {FlowState} flow @param {number[]} open @param {number[]} finished */
function refusedReview(flow, open, finished) {
  const list = listOf(flow);
  const r = setFlow(list, { issue: 84, to: "review" }, T(9));
  const e = r.error ?? "";
  assert.match(e, /#84/);
  assert.match(e, /move Build → Review is refused/);
  for (const n of open) assert.ok(e.includes(`${n} "${TITLES[n - 1]}"`), `names slice ${n}: ${e}`);
  for (const n of finished) assert.ok(!e.includes(`"${TITLES[n - 1]}"`), `omits slice ${n}: ${e}`);
  assert.ok(e.includes(`{op:"flow", issue:84, slice:${open[0]}}`), e);
  assert.equal(r.list, list);
  assert.equal(r.list[0]?.flow?.at, "build");
}

/** @param {FlowState} flow */
function allowedReview(flow) {
  const r = setFlow(listOf(flow), { issue: 84, to: "review" }, T(9));
  assert.equal(r.error, undefined);
  assert.equal(r.list[0]?.flow?.at, "review");
}

test("build → review is refused while the one slice is open", () => {
  refusedReview(building(1, []), [1], []);
});

test("build → review is refused with several slices open, and names only the one open of three", () => {
  refusedReview(building(3, []), [1, 2, 3], []);
  refusedReview(building(3, [1, 3]), [2], [1, 3]);
});

test("build → review is allowed when every slice is finished (one slice, three slices)", () => {
  allowedReview(building(1, [1]));
  allowedReview(building(3, [3, 1, 2]));
});

/** A marked flow at Build with no Design record: setFlow cannot start one there, so it is hand-built. @returns {{ list: Task[] }} */
const atBuildNoRecord = () => ({ list: listOf({ ...atDesign(), at: "build", placed: "build" }) });

test("build → review is refused with no Design record, and the error names the way back", () => {
  const placed = atBuildNoRecord();
  assert.equal(placed.list[0]?.flow?.at, "build");
  assert.equal(placed.list[0]?.flow?.design, undefined);
  const r = setFlow(placed.list, { issue: 84, to: "review" }, T(9));
  assert.match(r.error ?? "", /move Build → Review is refused/);
  assert.match(r.error ?? "", /has no approved Design/);
  assert.ok((r.error ?? "").includes('{op:"flow", issue:84, to:"waiting-owner", why:"#84 has no approved Design to build"}'), r.error); // prettier-ignore
  assert.match(r.error ?? "", /then build its slices|move to design/);
  assert.equal(r.list, placed.list);
  assert.equal(r.list[0]?.flow?.at, "build");
});

test("the way back works: build → waiting-owner → design is accepted with no record", () => {
  const placed = atBuildNoRecord();
  const wait = setFlow(placed.list, { issue: 84, to: "waiting-owner" }, T(1));
  assert.equal(wait.error, undefined);
  assert.equal(wait.list[0]?.flow?.at, "waiting-owner");
  const back = setFlow(wait.list, { issue: 84, to: "design", confirmed: true }, T(2));
  assert.equal(back.error, undefined);
  assert.equal(back.list[0]?.flow?.at, "design");
});

test("a marked task with an open slice can still go build → waiting-owner and back to build", () => {
  const wait = setFlow(listOf(building(3, [1])), { issue: 84, to: "waiting-owner" }, T(9));
  assert.equal(wait.error, undefined);
  assert.equal(wait.list[0]?.flow?.at, "waiting-owner");
  const back = setFlow(wait.list, { issue: 84, to: "build" }, T(10));
  assert.equal(back.error, undefined);
  assert.equal(back.list[0]?.flow?.at, "build");
});

test("a task without v moves build → review with open slices and with no record", () => {
  const { v: _v, ...open } = building(3, []);
  allowedReview(open);
  const { v: _w, ...bare } = atDesign();
  allowedReview({ ...bare, at: "build" });
});

/** A new flow started at `to` is refused: the error, the same list, no task added. @param {"plan" | "build"} to @param {RegExp} step */
function refusedStart(to, step) {
  /** @type {Task[]} */
  const list = [];
  const r = setFlow(list, { issue: 84, to }, T(0));
  assert.match(r.error ?? "", /^op "flow" refused: a new flow cannot start at /);
  assert.match(r.error ?? "", step);
  assert.match(r.error ?? "", /#84 has no approved Design/);
  assert.ok((r.error ?? "").includes('{op:"flow", issue:84, to:"design"}'), r.error);
  assert.equal(r.list, list);
  assert.equal(r.list.length, 0);
}

test("a new flow cannot start at Plan", () => {
  refusedStart("plan", /start at Plan because/);
});

test("a new flow cannot start at Build", () => {
  refusedStart("build", /start at Build because/);
});

test("a new flow still starts at Design and at Review, marked v 2", () => {
  for (const to of ["design", "review"]) {
    const r = setFlow([], { issue: 84, to }, T(0));
    assert.equal(r.error, undefined, to);
    assert.equal(r.list.length, 1, to);
    assert.equal(r.list[0]?.flow?.at, to);
    assert.equal(r.list[0]?.flow?.v, FLOW_VERSION, to);
  }
});

test("a new flow at an unknown id keeps the machine's own refusal", () => {
  /** @type {Task[]} */
  const list = [];
  const r = setFlow(list, { issue: 84, to: "nowhere" }, T(0));
  assert.match(r.error ?? "", /^start refused: "nowhere" is not a step/);
  assert.equal(r.list, list);
});

// #151: the issue's How far stop (rules.stop) holds the flow before Commit or Publish.
/** A v2 flow task at `at`. @param {string} at @param {Partial<FlowState>} [extra] @returns {Task[]} */
const heldAt = (at, extra = {}) => [
  {
    id: "t1",
    title: `#84 · ${at}`,
    owner: "agent",
    status: "in_progress",
    kind: "flow",
    created: T(0),
    flow: { issue: "84", at, triage: 0, fix: 0, v: FLOW_VERSION, ...extra },
  },
];
/** setFlow on `list` to `to` with `opts`: where it lands and the status line.
 * @param {Task[]} list @param {string} to @param {import("./flow-task.js").FlowOpts} [opts] */
function land(list, to, opts = {}) {
  const r = setFlow(list, { issue: 84, to }, T(1), opts);
  assert.equal(r.error, undefined, `${to} ${JSON.stringify(opts)}`);
  return { at: r.list[0]?.flow?.at, info: r.info ?? "" };
}

test("stop no-commit: Review or Fix → Commit lands in Ready, not committed; an unknown or later stop still enters Commit", () => {
  for (const from of ["review", "fix"]) {
    const held = land(heldAt(from, { fix: 1 }), "commit", { stop: "no-commit" });
    assert.equal(held.at, "ready-not-committed", from);
    assert.match(held.info, /stop is no commit: it waits in Ready, not committed/);
    for (const stop of [undefined, null, "commit", "push"])
      assert.equal(land(heldAt(from, { fix: 1 }), "commit", { stop }).at, "commit", `${stop}`);
  }
});

test("Ready, not committed: the owner's word sends it to Commit (not held again); any other move is refused", () => {
  assert.equal(land(heldAt("ready-not-committed"), "commit", { stop: "no-commit" }).at, "commit");
  const r = setFlow(heldAt("ready-not-committed"), { issue: 84, to: "publish" }, T(1), {
    stop: "no-commit",
  });
  assert.match(r.error ?? "", /^move to "publish" refused: .*Allowed: commit\.$/);
});

test("stop commit: Commit → Publish lands in Ready, not published, and the line says the stop holds it; push enters Publish", () => {
  const held = land(heldAt("commit"), "publish", { stop: "commit" });
  assert.equal(held.at, "ready-not-published");
  assert.match(held.info, /stop is commit: it waits in Ready, not published for the owner's word/);
  assert.doesNotMatch(held.info, /noAgentPush/);
  for (const stop of [undefined, null, "push", "no-commit"])
    assert.equal(land(heldAt("commit"), "publish", { stop }).at, "publish", `${stop}`);
  assert.equal(land(heldAt("ready-not-published"), "publish", { stop: "commit" }).at, "publish");
});

test("noAgentPush with a stop past commit still ends in Ready, not published; the line names noAgentPush, not the stop", () => {
  for (const stop of ["push", "pr", "merged", "commit", null]) {
    const held = land(heldAt("commit"), "publish", { noAgentPush: true, stop });
    assert.equal(held.at, "ready-not-published", `${stop}`);
    assert.match(held.info, /github\.noAgentPush/);
    assert.doesNotMatch(held.info, /stop is/);
  }
  const again = land(heldAt("ready-not-published"), "publish", { noAgentPush: true, stop: "push" });
  assert.equal(again.at, "ready-not-published");
});

test("flowNext shows the hold: at Review, commit lands in Ready, not committed (a stop) only at stop no-commit", () => {
  const s = heldAt("review")[0]?.flow;
  assert.ok(s);
  const commit = (/** @type {string | null} */ stop) =>
    flowNext(s, "84", { stop }).forward.find((m) => m.to === "commit");
  assert.deepEqual(commit("no-commit"), {
    to: "commit",
    name: "Commit",
    lands: "ready-not-committed",
    stop: true,
  });
  assert.deepEqual(commit(null), { to: "commit", name: "Commit", lands: "commit", stop: false });
});

test("a hold the machine does not allow passes: the return from Waiting for the owner to Commit, a flow placed at Commit", () => {
  const back = land(heldAt("waiting-owner", { from: "commit" }), "commit", { stop: "no-commit" });
  assert.equal(back.at, "commit");
  assert.equal(land([], "commit", { stop: "no-commit" }).at, "commit");
  assert.equal(land([], "publish", { stop: "commit" }).at, "ready-not-published");
});
