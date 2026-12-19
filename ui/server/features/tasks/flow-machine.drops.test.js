// The one table of what a move drops (#153): a return to Design from a step after Design, or from
// Waiting for the owner entered from one, drops the approval, the attack and the slices; nothing
// else drops. The wait card's meanings read the same table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MOVE_DROPS, dropsOf } from "./flow-machine.drops.js";
import { waitOptions } from "./tasks-store.wait.js";

/** @param {Partial<import("../../../lib/types.js").FlowState>} s */
const st = (s) => ({ issue: "84", at: "plan", triage: 0, fix: 0, ...s });

test("dropsOf: Design from every step after it, and from a wait entered from one; nothing else", () => {
  for (const at of ["plan", "build", "review", "fix", "commit", "publish", "proof"])
    assert.equal(dropsOf(st({ at }), "design"), MOVE_DROPS.design, at);
  for (const from of ["plan", "build"])
    assert.equal(dropsOf(st({ at: "waiting-owner", from }), "design"), MOVE_DROPS.design, from);
  assert.equal(dropsOf(st({ at: "waiting-owner", from: "design" }), "design"), undefined);
  assert.equal(dropsOf(st({ at: "plan" }), "build"), undefined);
  assert.equal(dropsOf(st({ at: "commit" }), "fix"), undefined);
  assert.deepEqual(MOVE_DROPS.design?.fields, ["design", "attack", "sentToFix", "adopted"]);
});

test("waitOptions: label and meaning per move, the cancel text read from the drops table", () => {
  assert.deepEqual(waitOptions(st({ at: "waiting-owner", from: "plan" })), [
    { to: "plan", label: "Go on at Plan", meaning: "keeps every approval" },
    { to: "design", label: "Back to Design", meaning: `cancels ${MOVE_DROPS.design?.text}` },
  ]);
});
