// designStamp (#111): the fingerprint the design tool compares between showing a screen and
// writing the owner's answer. Moved out of design-record.test.js for its 500-line cap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { designStamp } from "./design-record.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

/** A flow at Design: approved at `approvedAt` (none when undefined), attacked when `answers` is
 * given. Only the fields designStamp reads are real.
 * @param {string | undefined} approvedAt @param {Record<string, { answer: string, at: string }>} [answers]
 * @returns {FlowState} */
function flow(approvedAt, answers) {
  /** @type {Record<string, unknown>} */
  const f = { issue: "111", at: "design", triage: 0, fix: 0 };
  if (approvedAt) f.design = { lines: {}, slices: [{ n: 1, done: false }], approvedAt };
  if (answers) f.attack = { at: "t1", findings: [{ id: "F1" }], answers };
  return /** @type {FlowState} */ (/** @type {unknown} */ (f));
}

test("designStamp changes with the approval, the attack and each answer; not with a slice tick or comment ids", () => {
  const leave = { F1: { answer: "leave", at: "t2" } };
  const stamp = designStamp(flow("a1", leave));
  assert.equal(stamp, designStamp(flow("a1", leave)));
  assert.notEqual(designStamp(flow(undefined)), designStamp(flow("a1")));
  assert.notEqual(designStamp(flow("a1")), designStamp(flow("a2")));
  assert.notEqual(designStamp(flow("a1")), designStamp(flow("a1", {})));
  assert.notEqual(stamp, designStamp(flow("a1", { F1: { answer: "change", at: "t2" } })));
  assert.notEqual(stamp, designStamp(flow("a1", { F1: { answer: "leave", at: "t3" } })));
  const base = flow("a1", leave);
  const design = /** @type {NonNullable<FlowState["design"]>} */ (base.design);
  const slices = design.slices.map((s) => ({ ...s, done: true }));
  const ticked = { ...base, design: { ...design, slices }, published: { design: "1" } };
  assert.equal(designStamp(ticked), stamp);
});
