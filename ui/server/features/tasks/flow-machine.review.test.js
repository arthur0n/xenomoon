// #164: the owner's granted fix rounds raise the Fix limit everywhere it is read or shown, and a
// new fix round drops the Publish review record.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_LIMIT, limitOf, move, title } from "./flow-machine.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
const review = { head: "a".repeat(40), counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "## [P1] x" };
/** @param {Partial<FlowState>} over @returns {FlowState} */
const at = (over) => ({ issue: "164", at: "publish", triage: 0, fix: FIX_LIMIT, ...over });

test("fixGranted: the limit is FIX_LIMIT plus the grant, in the move, the refusal and the title", () => {
  assert.equal(limitOf(at({}), "fix"), FIX_LIMIT);
  assert.equal(limitOf(at({ fixGranted: 1 }), "triage"), 2);
  const granted = move(at({ fixGranted: 1 }), "fix");
  assert.equal(granted.error, undefined);
  assert.equal(granted.state?.fix, FIX_LIMIT + 1);
  assert.match(title(/** @type {FlowState} */ (granted.state)), / fix 4\/4/);
  const over = move(at({ fix: FIX_LIMIT + 1, fixGranted: 1 }), "fix");
  assert.match(over.error ?? "", /budget is used \(4\/4\)/);
  assert.equal(over.state?.at, "waiting-owner");
});

test("review: dropped by a counted move into Fix, kept by any other move and by the forced wait", () => {
  const fixed = move(at({ fix: 1, review }), "fix");
  assert.equal(fixed.state?.review, undefined);
  assert.deepEqual(move(at({ fix: 1, review }), "waiting-owner").state?.review, review);
  assert.deepEqual(move(at({ review }), "fix").state?.review, review, "the forced wait keeps it");
});
