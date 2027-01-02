// #345 slice 7: the parts card. Above 50 parts the owner picks "Review all N parts" or "Do not review
// now", each with its up and down; the pick is kept with its commit, and a yes holds for that commit
// only. Pure: plain task lists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PARTS_NO, PARTS_NO_TO, PARTS_YES, partsAnswer, partsCard, partsOptions, partsPick, withPartsAsk } from "./tasks-store.wait.parts.js"; // prettier-ignore

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./tasks-store.wait.parts.js").PartsFlow} PartsFlow */

const C1 = "1".repeat(40);
const C2 = "2".repeat(40);

/** A board with one open flow for #84 at `at` (from `from`). @param {string} at @param {string} [from]
 * @returns {Task[]} */
const board = (at, from) => {
  const flow = { issue: "84", at, triage: 0, fix: 0, ...(from ? { from } : {}) };
  return /** @type {Task[]} */ ([{ id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: "2026-12-31T00:00:00.000Z", flow }]); // prettier-ignore
};
/** @param {Task[]} list @returns {PartsFlow} */
const flowOf = (list) => /** @type {PartsFlow} */ (list[0]?.flow);

test("the card opens only on a wait from Publish and shows N parts and the commit; each option carries its up and down", () => {
  assert.deepEqual(withPartsAsk(board("waiting-owner", "build"), 84, { parts: 51, commit: C1 }), board("waiting-owner", "build")); // prettier-ignore
  const list = withPartsAsk(board("waiting-owner", "publish"), 84, { parts: 51, commit: C1 });
  const card = partsCard("84", flowOf(list));
  assert.match(card?.title ?? "", /#84: review all 51 parts\?/);
  assert.match(card?.fields.findings ?? "", new RegExp(`Parts to review: 51 .*\\nCommit: ${C1}`));
  const [yes, no] = partsOptions(flowOf(list)) ?? [];
  assert.ok(yes && no);
  assert.equal(yes.label, "Review all 51 parts");
  assert.match(yes.meaning, /Holds for commit [0-9a-f]{12} only/);
  assert.match(`${yes.upside} ${yes.downside}`, /the push can go on.* hours .* plan/);
  assert.equal(no.label, "Do not review now");
  assert.match(no.meaning, /goes to Ready, not published/);
  assert.match(`${no.upside} ${no.downside}`, /no plan use.* Nothing is pushed/);
  assert.equal(partsAnswer(list, 84, C1), "not asked", "no pick yet");
});

test("Review all: back to Publish, a yes for that commit only; another commit is not asked yet", () => {
  const list = withPartsAsk(board("waiting-owner", "publish"), 84, { parts: 51, commit: C1 });
  const picked = partsPick(list, { issue: "84", to: PARTS_YES });
  assert.equal(picked?.to, "publish");
  assert.equal(partsAnswer(picked?.list ?? [], 84, C1), "yes");
  assert.equal(partsAnswer(picked?.list ?? [], 84, C2), "not asked");
});

test("Do not review now: back to Publish with the answer no, for the publish side to move on to Ready, not published", () => {
  const list = withPartsAsk(board("waiting-owner", "publish"), 84, { parts: 60, commit: C1 });
  const picked = partsPick(list, { issue: "84", to: PARTS_NO });
  assert.equal(picked?.to, "publish");
  assert.equal(PARTS_NO_TO, "ready-not-published");
  assert.equal(partsAnswer(picked?.list ?? [], 84, C1), "no");
  assert.equal(partsPick(board("publish"), { issue: "84", to: PARTS_YES }), undefined);
});
