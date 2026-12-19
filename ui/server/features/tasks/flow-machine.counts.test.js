// #217 slice 2: the code review count (Review → Fix, Fix → Fix) and the PR review count (Publish →
// Fix with its review kept) each stop at their own 3; `fixBy` says how Fix was entered; an old flow
// (no `prFix`) is split into `fixOld` at its next move.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_LIMIT, allowedMoves, countsText, move, start, title } from "./flow-machine.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @param {Partial<FlowState>} over @returns {FlowState} */
const at = (over) => ({ issue: "217", at: "review", triage: 0, fix: 0, prFix: 0, ...over });
const REVIEW = { head: "d".repeat(40), counts: { p0: 1, p1: 0, p2: 0, p3: 0 }, text: "## [P0] x" };

test("fixBy: code from Review and Fix, pr from Publish with a kept review, free from elsewhere", () => {
  /** @type {Array<[Partial<FlowState>, string]>} */
  const cases = [
    [{ at: "review" }, "code"],
    [{ at: "fix", fixBy: "free" }, "code"],
    [{ at: "publish", review: REVIEW }, "pr"],
    [{ at: "publish" }, "free"],
    [{ at: "commit" }, "free"],
    [{ at: "ready-not-published" }, "free"],
    [{ at: "proof-failed" }, "free"],
  ];
  for (const [over, by] of cases)
    assert.equal(move(at(over), "fix").state?.fixBy, by, String(over.at));
  assert.equal(
    start("217", "fix").state?.fixBy,
    "code",
    "placed at Fix: the first code review round",
  );
});

test("fixBy is kept on a return from a wait and on moves out of Fix", () => {
  for (const by of /** @type {const} */ (["code", "pr", "free"])) {
    const waited = at({ at: "waiting-owner", from: "fix", fixBy: by, wait: { card: "c", answered: true } }); // prettier-ignore
    assert.equal(move(waited, "fix").state?.fixBy, by, by);
    assert.equal(move(at({ at: "fix", fixBy: by }), "commit").state?.fixBy, by, by);
  }
});

test("an old flow (no prFix) is split at its next move: fix → fixOld, both counts from 0", () => {
  /** @type {FlowState} */
  const old = { issue: "217", at: "review", triage: 1, fix: 3 };
  const s = move(old, "fix").state;
  assert.deepEqual([s?.at, s?.fix, s?.prFix, s?.fixOld, s?.fixBy], ["fix", 1, 0, 3, "code"]);
  /** @type {FlowState} */
  const none = { issue: "217", at: "build", triage: 0, fix: 0 };
  const n = move(none, "review").state;
  assert.deepEqual([n?.fix, n?.prFix, n && "fixOld" in n], [0, 0, false], "nothing earlier: no fixOld"); // prettier-ignore
  assert.equal(move(old, "publish").state, undefined, "a refused move changes nothing");
});

test("a split flow keeps fixOld through later moves and never counts it again", () => {
  const s = at({ at: "fix", fix: 1, fixOld: 4 });
  const n = move(s, "fix").state;
  assert.deepEqual([n?.fix, n?.fixOld], [2, 4]);
});

test("round-3 redesign only at the last round of the count Fix was entered by", () => {
  assert.ok(allowedMoves(at({ at: "fix", fix: FIX_LIMIT, fixBy: "code" })).includes("design"));
  const code3 = move(at({ at: "fix", fix: FIX_LIMIT, fixBy: "code" }), "design").state;
  assert.equal(code3?.redesigned, true);
  const pr3 = move(at({ at: "fix", prFix: FIX_LIMIT, fixBy: "pr" }), "design").state;
  assert.equal(pr3?.redesigned, true);
  const free = move(at({ at: "fix", fix: FIX_LIMIT, prFix: FIX_LIMIT, fixBy: "free" }), "design").state; // prettier-ignore
  assert.equal(free?.redesigned, undefined, "a free entry is never round three");
  const prAt1 = move(at({ at: "fix", fix: FIX_LIMIT, prFix: 1, fixBy: "pr" }), "design").state;
  assert.equal(prAt1?.redesigned, undefined, "round 3 of the other count does not count");
});

test("title: fix n/3 is the code count; PR fix n/3 once used; free fix while in a free Fix; earlier fixes n", () => {
  assert.equal(title(at({ at: "design" })), "#217 · Design · triage 0/2 · fix 0/3");
  assert.equal(
    title(at({ at: "fix", fix: 1, prFix: 2, fixOld: 5 })),
    "#217 · Fix · triage 0/2 · fix 1/3 · PR fix 2/3 · earlier fixes 5",
  );
  assert.equal(
    title(at({ at: "waiting-owner", from: "fix", fixBy: "free" })),
    "#217 · Waiting for the owner (from Fix) · triage 0/2 · fix 0/3 · free fix",
  );
  assert.equal(title(at({ at: "commit", fixBy: "free" })), "#217 · Commit · triage 0/2 · fix 0/3");
  assert.match(title(at({ fixGranted: 1 })), / · PR fix 0\/4$/);
});

test("countsText: both counts, how Fix was entered while in it, and the earlier fixes", () => {
  assert.equal(countsText(at({})), "fix 0/3, PR fix 0/3");
  assert.equal(
    countsText(at({ at: "fix", fix: 1, fixBy: "code", fixOld: 2 })),
    "fix 1/3, PR fix 0/3, Fix entered by the code review, earlier fixes 2",
  );
  assert.match(countsText(at({ at: "fix", fixBy: "pr", prFix: 1 })), /PR fix 1\/3, Fix entered by the PR review$/); // prettier-ignore
  assert.match(
    countsText(at({ at: "fix", fixBy: "free" })),
    /Fix entered by a free move \(no count\)$/,
  );
});
