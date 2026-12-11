import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_LIMIT, move, allowedMoves } from "./flow-machine.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

/** @param {Partial<FlowState>} over @returns {FlowState} */
const at = (over) => ({ issue: "105", at: "publish", triage: 1, fix: 0, ...over });

test("publish → fix is allowed (a serious finding of the pull-request review)", () => {
  const s = at({});
  assert.ok(allowedMoves(s).includes("fix"));
  const r = move(s, "fix");
  assert.equal(r.error, undefined);
  assert.equal(r.state?.at, "fix");
  assert.equal(r.state?.from, undefined);
});

test("publish → fix spends one round of the fix budget and nothing else", () => {
  const r = move(at({ fix: 1 }), "fix");
  assert.deepEqual(r.state, { issue: "105", at: "fix", triage: 1, fix: 2 });
});

test("publish → fix with the fix budget used forces Waiting for the owner, from Publish", () => {
  const s = at({ fix: FIX_LIMIT });
  const r = move(s, "fix");
  assert.match(r.error ?? "", /fix budget is used \(3\/3\)/);
  assert.match(r.error ?? "", /now waits in Waiting for the owner \(from Publish\)/);
  assert.deepEqual(r.state, { ...s, at: "waiting-owner", from: "publish" });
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
