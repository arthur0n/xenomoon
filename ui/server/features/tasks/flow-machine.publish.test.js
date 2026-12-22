import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_LIMIT, move, allowedMoves } from "./flow-machine.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

/** @param {Partial<FlowState>} over @returns {FlowState} */
const at = (over) => ({ issue: "105", at: "publish", triage: 1, fix: 0, prFix: 0, ...over });

test("publish → fix is allowed (a serious finding of the pull-request review)", () => {
  const s = at({});
  assert.ok(allowedMoves(s).includes("fix"));
  const r = move(s, "fix");
  assert.equal(r.error, undefined);
  assert.equal(r.state?.at, "fix");
  assert.equal(r.state?.from, undefined);
});

test("publish → fix with its review kept spends one round of the PR review count and nothing else", () => {
  const r = move(at({ fix: 1, prFix: 1, review: REVIEW }), "fix");
  assert.deepEqual(r.state, { issue: "105", at: "fix", triage: 1, fix: 1, prFix: 2, fixBy: "pr", sentToFix: SENT }); // prettier-ignore
});

test("publish → fix with no kept review (CI, conflict) is free: no count spent, never refused", () => {
  const r = move(at({ fix: FIX_LIMIT, prFix: FIX_LIMIT }), "fix");
  assert.deepEqual(r.state, { issue: "105", at: "fix", triage: 1, fix: FIX_LIMIT, prFix: FIX_LIMIT, fixBy: "free" }); // prettier-ignore
});

test("publish → fix with the PR review count used forces Waiting for the owner, from Publish", () => {
  const s = at({ prFix: FIX_LIMIT, review: REVIEW });
  const r = move(s, "fix");
  assert.match(r.error ?? "", /PR fix budget is used \(3\/3\)/);
  assert.match(r.error ?? "", /now waits in Waiting for the owner \(from Publish\)/);
  // The used budget is the wait card's why (#230).
  const waitWhy = "The PR fix budget is used (3/3); another round needs the owner's word.";
  assert.deepEqual(r.state, { ...s, at: "waiting-owner", from: "publish", waitWhy });
});

test("the PR review count is apart from the code review count: each stops only at its own 3", () => {
  const pr = move(at({ fix: FIX_LIMIT, prFix: 0, review: REVIEW }), "fix").state;
  assert.deepEqual([pr?.at, pr?.fix, pr?.prFix], ["fix", FIX_LIMIT, 1], "a PR fix does not use the code count"); // prettier-ignore
  const code = move(at({ at: "review", fix: 0, prFix: FIX_LIMIT }), "fix").state;
  assert.deepEqual([code?.at, code?.fix, code?.prFix, code?.fixBy], ["fix", 1, FIX_LIMIT, "code"], "a code fix does not use the PR count"); // prettier-ignore
});

test("other moves out of Publish stay refused, with the state unchanged", () => {
  for (const to of ["review", "commit", "build", "proof", "done"]) {
    const s = at({ fix: 1 });
    const copy = structuredClone(s);
    const r = move(s, to);
    assert.equal(r.state, undefined, to);
    assert.match(r.error ?? "", /refused/, to);
    assert.match(
      r.error ?? "",
      /Allowed: waiting-proof, ready-not-published, fix, waiting-owner, waiting-issue, design\./,
      to,
    );
    assert.deepEqual(s, copy, to);
  }
});

// #162: the move into Fix keeps the Publish review it answers as `sentToFix` before `review` goes.
const REVIEW = { head: "ab12".repeat(10), counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "## [P1] A hole" }; // prettier-ignore
const SENT = { head: REVIEW.head, findings: REVIEW.text };

test("publish → fix with a review saves sentToFix (reviewed head and findings) and drops the review", () => {
  const r = move(at({ fix: 1, review: REVIEW }), "fix");
  assert.deepEqual(r.state, { issue: "105", at: "fix", triage: 1, fix: 1, prFix: 1, fixBy: "pr", sentToFix: SENT }); // prettier-ignore
});

test("a later publish → fix replaces sentToFix; publish → fix without a review drops the old one", () => {
  const old = { head: "cd34".repeat(10), findings: "old" };
  assert.deepEqual(move(at({ sentToFix: old, review: REVIEW }), "fix").state?.sentToFix, SENT);
  assert.equal(move(at({ sentToFix: old }), "fix").state?.sentToFix, undefined);
});

test("sentToFix stays through the rounds of that fix (Fix, Commit) and goes with any other move out of Publish", () => {
  for (const pair of ["fix>fix", "fix>commit", "commit>fix", "commit>publish"]) {
    const [from = "", to = ""] = pair.split(">");
    assert.deepEqual(move(at({ at: from, sentToFix: SENT }), to).state?.sentToFix, SENT, pair);
  }
  for (const to of ["waiting-proof", "ready-not-published", "waiting-owner", "design"])
    assert.equal(move(at({ sentToFix: SENT }), to).state?.sentToFix, undefined, to);
});

test("a fix round entered from Review or Proof failed leaves no sentToFix of an earlier Publish round", () => {
  for (const from of ["review", "proof-failed"])
    assert.equal(move(at({ at: from, sentToFix: SENT }), "fix").state?.sentToFix, undefined, from);
});

test("an old task with no sentToFix and no review moves as before", () => {
  for (const pair of ["publish>fix", "review>fix", "fix>commit"]) {
    const [from = "", to = ""] = pair.split(">");
    const r = move(at({ at: from }), to);
    assert.equal(r.error, undefined);
    assert.equal(r.state && "sentToFix" in r.state, false, pair);
  }
});

test("publish → fix saves the review's findings with their ids and rejections as sentToFix.list, a copy", () => {
  const rejection = { kind: /** @type {const} */ ("cannot-happen"), reason: "guarded", evidence: "a.js:1", head: REVIEW.head, by: "senior-analyst", at: "2026-12-11T00:00:00Z" }; // prettier-ignore
  const findings = [
    { id: "F1", severity: /** @type {const} */ ("P1"), title: "A hole", text: "## [P1] A hole", rejection }, // prettier-ignore
    { id: "F2", severity: /** @type {const} */ ("P0"), title: "B", text: "## [P0] B", rejection, owner: /** @type {const} */ ("stands") }, // prettier-ignore
  ];
  const review = { ...REVIEW, findings };
  const sent = move(at({ review }), "fix").state?.sentToFix;
  assert.deepEqual(sent, { ...SENT, list: findings });
  assert.notEqual(sent?.list, findings, "a copy, not the review's own array");
});
