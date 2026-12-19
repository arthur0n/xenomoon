// #217 slice 1: a move into Fix not caused by a Codex review (Commit, Ready not published, Proof
// failed) is not counted and never refused; a return from a wait is no new entry into Fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_LIMIT, move } from "./flow-machine.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

/** @param {Partial<FlowState>} over @returns {FlowState} */
const at = (over) => ({ issue: "217", at: "commit", triage: 0, fix: 0, prFix: 0, ...over });

const FREE = ["commit", "ready-not-published", "proof-failed"];
const SENT = { head: "b".repeat(40), findings: "one finding" };
const REVIEW = { head: "c".repeat(40), counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "a review" };

test("Commit, Ready not published and Proof failed with the fix count used move to Fix, uncounted", () => {
  for (const from of FREE) {
    const r = move(at({ at: from, fix: FIX_LIMIT }), "fix");
    assert.equal(r.error, undefined, from);
    assert.deepEqual([r.state?.at, r.state?.fix, r.state?.from], ["fix", FIX_LIMIT, undefined], from); // prettier-ignore
  }
});

test("a free entry into Fix leaves the count unchanged at any value", () => {
  for (const from of FREE) assert.equal(move(at({ at: from, fix: 1 }), "fix").state?.fix, 1, from);
});

test("a free entry into Fix is a new entry: the kept review goes; sentToFix stays only from Commit", () => {
  for (const from of FREE) {
    const s = move(at({ at: from, review: REVIEW, sentToFix: SENT }), "fix").state;
    assert.equal(s?.review, undefined, from);
    assert.deepEqual(s?.sentToFix, from === "commit" ? SENT : undefined, from);
  }
});

test("a return from a wait into Fix keeps sentToFix and the kept review", () => {
  const waits = [
    { at: "waiting-owner", wait: { card: "c1", answered: true } },
    { at: "waiting-issue", waitsFor: "12" },
    { at: "needs-information" },
  ];
  for (const w of waits) {
    const s = move(at({ ...w, from: "fix", fix: 2, sentToFix: SENT, review: REVIEW }), "fix").state;
    assert.deepEqual([s?.at, s?.fix, s?.sentToFix, s?.review], ["fix", 2, SENT, REVIEW], w.at);
  }
});
