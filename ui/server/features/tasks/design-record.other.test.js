// #288: Other on a findings screen (answerOther) is no answer and no OK. Its time is saved, an open
// screen's stamp sees it, and the Design must be approved again before it may leave Design.
import { test } from "node:test";
import assert from "node:assert/strict";
import { approve, checkDesign, designReady, designStamp, saveAttack } from "./design-record.js";
import { answerOther } from "./design-record.other.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

const LINES = {
  ui: "no change",
  api: "no change",
  server: "one new function",
  db: "no change",
  external: "no change",
  deploy: "no change",
  test: "unit test: existing a.test.js. For this change, prove it works with: npm run hub, then open the board",
  notDelivered: "none",
};
const ALL = { slices: { 1: "approve" } };
const T0 = "2026-01-01T00:00:00.000Z";

/** An approved one-slice Design at `at`. @param {FlowState} flow @param {string} at */
function approved(flow, at) {
  const d = checkDesign({ lines: LINES, slices: [{ title: "One", text: "do one" }] });
  assert.ok(d.design, d.error);
  const r = approve(flow, d.design, /** @type {any} */ (ALL), at);
  assert.ok(r.state, r.error);
  return r.state;
}

/** A flow at Design, approved at T0, attacked with no findings (the found-nothing screen). */
function attacked() {
  const flow = /** @type {FlowState} */ ({ issue: "288", at: "design", triage: 0, fix: 0 });
  const a = saveAttack(approved(flow, T0), [], T0);
  assert.ok(a.state, a.error);
  return a.state;
}

test("Other saves its time, never an answer or an OK; the Design must be approved again", () => {
  const none = attacked();
  assert.equal(designReady(none).ready, true);
  const other = answerOther(none, "2026-01-01T00:01:00.000Z");
  assert.ok(other.state, other.error);
  assert.equal(other.state.attack?.otherAt, "2026-01-01T00:01:00.000Z");
  assert.deepEqual(other.state.attack?.answers, {}, "no finding answered");
  assert.equal(other.state.attack?.noneKeptOkAt, undefined, "nothing OK'd");
  assert.notEqual(designStamp(other.state), designStamp(none), "an open screen sees the change");
  const r = designReady(other.state);
  assert.equal(r.ready, false);
  assert.match(r.ready ? "" : r.missing, /answered Other .* new approval/);
  assert.equal(designReady(approved(other.state, "2026-01-01T00:02:00.000Z")).ready, true);
});

test("Other is refused away from Design or with no saved attack", () => {
  const none = attacked();
  assert.match(answerOther({ ...none, at: "plan" }, T0).error ?? "", /^Other refused/);
  const { attack: _gone, ...bare } = none;
  assert.match(answerOther(bare, T0).error ?? "", /^Other refused/);
});
