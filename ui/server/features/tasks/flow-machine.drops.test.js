// The one table of what a move drops (#153): a return to Design from a step after Design, or from
// Waiting for the owner entered from one, drops the approval, the attack and the slices; nothing
// else drops. The wait card's meanings read the same table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MOVE_DROPS, applyDrop, dropsOf } from "./flow-machine.drops.js";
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
  assert.deepEqual(MOVE_DROPS.design?.fields, [
    "design",
    "attack",
    "sentToFix",
    "adopted",
    "partApproved",
    "plannedAt",
    "skippedSteps",
  ]);
});

test("#292 applyDrop: a return to Design drops the slices approved one by one", () => {
  const drop = /** @type {import("./flow-machine.drops.js").MoveDrop} */ (MOVE_DROPS.design);
  const partApproved = [{ n: 1, title: "T", text: "X" }];
  const out = applyDrop(st({ partApproved }), drop);
  assert.equal(Object.hasOwn(out, "partApproved"), false);
});

test("#235 applyDrop: a dropped Design leaves its keep as earlierKeep; a Design that kept none leaves none", () => {
  const drop = /** @type {import("./flow-machine.drops.js").MoveDrop} */ (MOVE_DROPS.design);
  const k = { sentence: "S", why: "W", audience: /** @type {const} */ ("client") };
  const design = { lines: /** @type {any} */ ({}), slices: [], approvedAt: "t", keep: [k] };
  const out = applyDrop(st({ design, attack: /** @type {any} */ ({}) }), drop);
  assert.deepEqual(out.earlierKeep, [k]);
  assert.equal(Object.hasOwn(out, "design") || Object.hasOwn(out, "attack"), false);
  const none = applyDrop(st({ design: { ...design, keep: undefined }, earlierKeep: [k] }), drop);
  assert.equal(Object.hasOwn(none, "earlierKeep"), false);
});

test("waitOptions: label and meaning per move, the cancel text read from the drops table", () => {
  const options = waitOptions(st({ at: "waiting-owner", from: "plan" }));
  assert.deepEqual(
    options.map((o) => [o.to, o.label, o.meaning]),
    [
      ["plan", "Go on at Plan", "keeps every approval"],
      ["design", "Back to Design", `cancels ${MOVE_DROPS.design?.text}`],
    ],
  );
});
