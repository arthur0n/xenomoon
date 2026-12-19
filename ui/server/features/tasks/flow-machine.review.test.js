// #164: the owner's granted fix rounds raise the PR review count's limit (#217) everywhere it is
// read or shown, and a new fix round drops the Publish review record.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_LIMIT, limitOf, move, title } from "./flow-machine.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
const review = { head: "a".repeat(40), counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "## [P1] x" };
/** @param {Partial<FlowState>} over @returns {FlowState} */
const at = (over) => ({ issue: "164", at: "publish", triage: 0, fix: 0, prFix: FIX_LIMIT, review, ...over }); // prettier-ignore

test("fixGranted: the PR fix limit is FIX_LIMIT plus the grant, in the move, the refusal and the title", () => {
  assert.equal(limitOf(at({}), "prFix"), FIX_LIMIT);
  assert.equal(limitOf(at({ fixGranted: 1 }), "triage"), 2);
  assert.equal(limitOf(at({ fixGranted: 1 }), "fix"), FIX_LIMIT, "a grant never raises the code review count"); // prettier-ignore
  const granted = move(at({ fixGranted: 1 }), "fix");
  assert.equal(granted.error, undefined);
  assert.equal(granted.state?.prFix, FIX_LIMIT + 1);
  assert.match(title(/** @type {FlowState} */ (granted.state)), / PR fix 4\/4/);
  const over = move(at({ prFix: FIX_LIMIT + 1, fixGranted: 1 }), "fix");
  assert.match(over.error ?? "", /PR fix budget is used \(4\/4\)/);
  assert.equal(over.state?.at, "waiting-owner");
});

test("review: dropped by a counted move into Fix, kept by any other move and by the forced wait", () => {
  const fixed = move(at({ prFix: 1 }), "fix");
  assert.equal(fixed.state?.review, undefined);
  assert.deepEqual(move(at({ prFix: 1 }), "waiting-owner").state?.review, review);
  assert.deepEqual(move(at({}), "fix").state?.review, review, "the forced wait keeps it");
});
