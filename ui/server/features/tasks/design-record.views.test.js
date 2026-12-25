// The agent's view of each finding, saved with the owner's answers (#115): stored in the one
// returned state, refused as a whole when it does not fit the attack, and absent (the old shape)
// when no views are given.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDesign, approve, saveAttack, answerFindings, designStamp } from "./design-record.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").FindingView} FindingView */

const LINES = {
  ui: "no change",
  api: "no change",
  server: "one new function",
  db: "no change",
  external: "no change",
  deploy: "no change",
  test: "unit test: existing a.test.js. For this change, prove it works with npm test",
  notDelivered: "none",
};
const SLICES = [{ title: "First", text: "do one" }];
/** @type {FindingView} */
const AGREE = { view: "agree", why: "it is right" };
/** @type {Record<string, "change" | "leave">} */
const LEAVE_ALL = { F1: "leave", F2: "leave" };

/** A flow at design, approved, with an attack of F1 and F2. @returns {FlowState} */
function attacked() {
  const checked = checkDesign({ lines: LINES, slices: SLICES });
  assert.ok(checked.design, checked.error);
  const flow = { issue: "115", at: "design", triage: 0, fix: 0 };
  const a = approve(flow, checked.design, { slices: { 1: "approve" } }, "t0");
  assert.ok(a.state, a.error);
  const findings = ["F1", "F2"].map((id) => ({
    id,
    severity: /** @type {const} */ ("P1"),
    title: id,
    text: id,
  }));
  const s = saveAttack(a.state, findings, "t1");
  assert.ok(s.state, s.error);
  return s.state;
}

/** @param {unknown} r @returns {string} */
function refused(r) {
  const x = /** @type {{ error?: unknown, state?: unknown }} */ (r);
  assert.equal(typeof x.error, "string");
  assert.equal(x.state, undefined);
  return /** @type {string} */ (x.error);
}

/** @param {FlowState} flow @param {unknown} views */
const withViews = (flow, views) =>
  answerFindings(flow, LEAVE_ALL, "t2", /** @type {Record<string, FindingView>} */ (views));

void test("views: stored beside answer and time in one state, the why trimmed", () => {
  const r = withViews(attacked(), { F1: AGREE, F2: { view: "disagree", why: "  not a bug  " } });
  assert.equal(r.error, undefined);
  assert.deepEqual(r.state?.attack?.answers, {
    F1: { answer: "leave", at: "t2", view: "agree", why: "it is right" },
    F2: { answer: "leave", at: "t2", view: "disagree", why: "not a bug" },
  });
});

void test("views: a map that is not a plain object is refused", () => {
  for (const bad of [null, [AGREE, AGREE], "agree"])
    assert.match(refused(withViews(attacked(), bad)), /answer refused: the views are not a map/);
});

void test("views: an id with no view is refused, naming it", () => {
  assert.match(
    refused(withViews(attacked(), { F1: AGREE })),
    /answer refused: finding F2 has no view/,
  );
});

void test("views: a view for an id outside the attack is refused, naming it", () => {
  const views = { F1: AGREE, F2: AGREE, F7: AGREE };
  assert.match(refused(withViews(attacked(), views)), /answer refused: F7 is not a finding/);
});

void test("views: a view that is not agree or disagree is refused, naming the id", () => {
  const views = { F1: AGREE, F2: { view: "maybe", why: "x" } };
  assert.match(refused(withViews(attacked(), views)), /finding F2 has a view that is not/);
});

void test("views: a blank why is refused, naming the id", () => {
  const views = { F1: { view: "agree", why: "   " }, F2: AGREE };
  assert.match(refused(withViews(attacked(), views)), /finding F1 has a view that is not/);
});

void test("views: a refused call leaves the flow without answers", () => {
  const flow = attacked();
  refused(withViews(flow, { F1: AGREE }));
  assert.deepEqual(flow.attack?.answers, {});
});

void test("views: without views the answers keep the old shape, { answer, at } only", () => {
  const r = answerFindings(attacked(), LEAVE_ALL, "t2");
  assert.deepEqual(r.state?.attack?.answers, {
    F1: { answer: "leave", at: "t2" },
    F2: { answer: "leave", at: "t2" },
  });
});

void test("views: the stamp of a record saved before views is the same string as before", () => {
  const old = /** @type {FlowState} */ ({
    ...attacked(),
    attack: { at: "t1", findings: [], answers: { F1: { answer: "leave", at: "t2" } } },
  });
  assert.equal(
    designStamp(old),
    '{"approvedAt":"t0","attack":{"at":"t1","answers":{"F1":{"answer":"leave","at":"t2"}}}}',
  );
});
