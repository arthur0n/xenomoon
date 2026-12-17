// #191: Ready, not published → Fix is one fix round; over the budget it waits for the owner and the
// wait offers only the return to Ready, not published.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_LIMIT, allowedMoves, fromLegacyTitle, move, title } from "./flow-machine.js";

/** @param {Partial<import("../../../lib/types.js").FlowState>} over */
const at = (over) => ({ issue: "84", at: "ready-not-published", triage: 0, fix: 0, ...over });

test("Ready, not published → Fix uses one fix round", () => {
  const r = move(at({ fix: 1 }), "fix");
  assert.equal(r.error, undefined);
  assert.equal(r.state?.at, "fix");
  assert.equal(r.state?.fix, 2);
});

test("an exhausted fix budget from Ready, not published waits for the owner and offers only that return", () => {
  const r = move(at({ fix: FIX_LIMIT }), "fix");
  assert.match(r.error ?? "", /fix budget is used/);
  const forced = r.state;
  assert.ok(forced);
  assert.equal(forced.at, "waiting-owner");
  assert.equal(forced.from, "ready-not-published");
  assert.deepEqual(allowedMoves(forced), ["ready-not-published"]);
  assert.equal(move(forced, "proof").state, undefined);
  assert.equal(move(forced, "ready-not-published").state?.at, "ready-not-published");
});

test("a hand-written title of that wait keeps its origin", () => {
  const s = fromLegacyTitle(title({ ...at({}), at: "waiting-owner", from: "ready-not-published" }));
  assert.equal(s?.from, "ready-not-published");
});
