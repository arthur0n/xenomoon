import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DESIGN_LINES,
  checkDesign,
  approve,
  markSlice,
  openSlices,
  slicesFinished,
  sliceLine,
  saveAttack,
  answerFindings,
  designReady,
} from "./design-record.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").DesignAttack} DesignAttack */
/** @typedef {import("../../../lib/types.js").DesignFinding} DesignFinding */
/** @typedef {import("../../../lib/types.js").DesignSlice} DesignSlice */

const LINES = {
  ui: "no change",
  api: "no change",
  server: "one new function",
  db: "no change",
  external: "no change",
  deploy: "no change",
  test: "unit tests",
  notDelivered: "none",
};

/** @param {Record<string, string>} [over] */
const lines = (over = {}) => ({ ...LINES, ...over });

const SLICES = [
  { title: "First", text: "do one" },
  { title: "Second", text: "do two" },
];

/** A valid checked Design. @param {Record<string, string>} [over] */
function design(over = {}) {
  const r = checkDesign({ lines: lines(over), slices: SLICES });
  assert.ok(r.design, r.error);
  return r.design;
}

/** @param {Partial<FlowState>} over @returns {FlowState} */
const flowAt = (over) => ({ issue: "113", at: "design", triage: 0, fix: 0, ...over });

/** @param {unknown} r */
function refused(r) {
  const x = /** @type {{ error?: unknown, state?: unknown }} */ (r);
  assert.equal(typeof x.error, "string");
  assert.equal(x.state, undefined);
  return /** @type {string} */ (x.error);
}

/** A flow at build with an approved two-slice Design. */
function building() {
  const r = approve(flowAt({}), design(), { slices: { 1: "approve", 2: "approve" } }, "t0");
  assert.ok(r.state, r.error);
  return { ...r.state, at: /** @type {FlowState["at"]} */ ("build") };
}

test("DESIGN_LINES is frozen and has the eight labels in order", () => {
  assert.ok(Object.isFrozen(DESIGN_LINES));
  assert.deepEqual(
    DESIGN_LINES.map((l) => l.label),
    ["UI", "API", "Server", "DB", "External", "Deploy", "Test and proof", "Not delivered"],
  );
});

test("checkDesign refuses a blank or missing line and names its label", () => {
  const blank = refused(checkDesign({ lines: lines({ db: "   " }), slices: SLICES }));
  assert.match(blank, /"DB"/);
  const { server: _drop, ...rest } = LINES;
  const missing = refused(checkDesign({ lines: rest, slices: SLICES }));
  assert.match(missing, /"Server"/);
});

test("checkDesign refuses no slices", () => {
  assert.match(refused(checkDesign({ lines: lines(), slices: [] })), /slices are missing/);
  assert.match(refused(checkDesign({ lines: lines() })), /slices are missing/);
});

test("checkDesign refuses a slice with a blank title or text and names its number", () => {
  const noTitle = refused(
    checkDesign({
      lines: lines(),
      slices: [
        { title: "ok", text: "ok" },
        { title: " ", text: "x" },
      ],
    }),
  );
  assert.match(noTitle, /slice 2 has no title/);
  const noText = refused(checkDesign({ lines: lines(), slices: [{ title: "x", text: "" }] }));
  assert.match(noText, /slice 1 has no text/);
});

test("checkDesign trims, numbers the slices 1..k and starts them not done", () => {
  const r = checkDesign({
    lines: lines({ ui: "  padded  " }),
    slices: [
      { title: "  A ", text: " a " },
      { title: "B", text: "b" },
      { title: "C", text: "c" },
    ],
  });
  assert.equal(r.error, undefined);
  assert.equal(r.design?.lines.ui, "padded");
  assert.deepEqual(r.design?.slices, [
    { n: 1, title: "A", text: "a", done: false },
    { n: 2, title: "B", text: "b", done: false },
    { n: 3, title: "C", text: "c", done: false },
  ]);
});

test("approve is refused when the flow is not at design", () => {
  const r = approve(
    flowAt({ at: "build" }),
    design(),
    { slices: { 1: "approve", 2: "approve" } },
    "t",
  );
  assert.match(refused(r), /not "design"/);
});

test("approve is refused when a slice is not approve or has no answer, and names it", () => {
  const changed = approve(flowAt({}), design(), { slices: { 1: "approve", 2: "change" } }, "t");
  assert.match(refused(changed), /slice 2 not approved/);
  const silent = approve(flowAt({}), design(), { slices: { 2: "approve" } }, "t");
  assert.match(refused(silent), /slice 1 not approved/);
});

test("approve is refused when Not delivered names a loss that is not accepted", () => {
  const d = design({ notDelivered: "the export" });
  /** @type {Record<string, "approve">} */
  const all = { 1: "approve", 2: "approve" };
  assert.match(refused(approve(flowAt({}), d, { slices: all }, "t")), /Not delivered/);
  const ok = approve(flowAt({}), d, { slices: all, loss: "accept" }, "t");
  assert.equal(ok.error, undefined);
  assert.equal(ok.state?.design?.lossAccepted, true);
});

test('approve treats "none" in any case with spaces as no loss', () => {
  const r = approve(
    flowAt({}),
    design({ notDelivered: "  NoNe " }),
    { slices: { 1: "approve", 2: "approve" } },
    "t",
  );
  assert.equal(r.error, undefined);
  assert.equal(r.state?.design?.lossAccepted, undefined);
});

test("approve writes the record with approvedAt, replaces an older one, keeps other fields, does not mutate", () => {
  const old = { lines: lines({ ui: "old" }), slices: [], approvedAt: "old" };
  /** @type {DesignAttack} */
  const kept = { at: "2026-11-27T00:00:00Z", findings: [], answers: {} };
  const flow = flowAt({ attack: kept, design: old });
  const d = design();
  const answer = { slices: { 1: "approve", 2: "approve" } };
  const flowCopy = structuredClone(flow);
  const dCopy = structuredClone(d);
  const r = approve(flow, d, /** @type {never} */ (answer), "2026-11-28T00:00:00Z");
  assert.equal(r.error, undefined);
  assert.equal(r.state?.design?.approvedAt, "2026-11-28T00:00:00Z");
  assert.deepEqual(r.state?.design?.slices, d.slices);
  assert.equal(r.state?.design?.lines.ui, "no change");
  assert.deepEqual(r.state?.attack, kept);
  assert.deepEqual(flow, flowCopy);
  assert.deepEqual(d, dCopy);
});

test("markSlice is refused when not at build, with no record, or with an unknown slice", () => {
  assert.match(refused(markSlice({ ...building(), at: "design" }, 1)), /not "build"/);
  assert.match(refused(markSlice(flowAt({ at: "build" }), 1)), /no approved Design/);
  assert.match(refused(markSlice(building(), 7)), /slice numbers: 1, 2/);
});

test("markSlice ticks only that slice, twice gives the same content, and keeps the slices", () => {
  const flow = building();
  const once = markSlice(flow, 2);
  assert.equal(once.error, undefined);
  const s = /** @type {FlowState} */ (once.state).design?.slices ?? [];
  assert.deepEqual(
    s.map((x) => x.done),
    [false, true],
  );
  const twice = markSlice(/** @type {FlowState} */ (once.state), 2);
  assert.deepEqual(twice.state, once.state);
  assert.deepEqual(
    s.map((x) => [x.n, x.title]),
    [
      [1, "First"],
      [2, "Second"],
    ],
  );
  assert.equal(flow.design?.slices[1]?.done, false);
});

test("openSlices tells no record (null) apart from all finished ([])", () => {
  assert.equal(openSlices(flowAt({ at: "build" })), null);
  const flow = building();
  assert.deepEqual(
    openSlices(flow)?.map((x) => x.n),
    [1, 2],
  );
  const one = /** @type {FlowState} */ (markSlice(flow, 1).state);
  const both = /** @type {FlowState} */ (markSlice(one, 2).state);
  assert.deepEqual(
    openSlices(one)?.map((x) => x.n),
    [2],
  );
  assert.deepEqual(openSlices(both), []);
  assert.notEqual(openSlices(both), null);
});

test("sliceLine: names the slice, then the open and the finished numbers", () => {
  const flow = building();
  const one = /** @type {FlowState} */ (markSlice(flow, 2).state);
  assert.equal(sliceLine(one, 2), "#113: slice 2 finished. Open: 1. Finished: 2.");
  assert.equal(sliceLine(flow, 1), "#113: slice 1 finished. Open: 1, 2. Finished: none.");
});

test("sliceLine: with every slice finished it says so and that the issue can move to Review", () => {
  const one = /** @type {FlowState} */ (markSlice(building(), 1).state);
  const both = /** @type {FlowState} */ (markSlice(one, 2).state);
  assert.equal(
    sliceLine(both, 2),
    "#113: slice 2 finished. All 2 slices are finished: the issue can move to Review.",
  );
});

test("slicesFinished: no Design record is not ready, and the way back is named", () => {
  const r = slicesFinished(flowAt({ at: "build" }));
  assert.equal(r.ready, false);
  assert.match(r.ready ? "" : r.missing, /#113 has no approved Design/);
  assert.match(r.ready ? "" : r.missing, /to:"waiting-owner"/);
});

test("slicesFinished: one open slice is not ready and missing names only that slice", () => {
  const one = /** @type {FlowState} */ (markSlice(building(), 1).state);
  const r = slicesFinished(one);
  assert.equal(r.ready, false);
  const missing = r.ready ? "" : r.missing;
  assert.match(missing, /2 "Second"/);
  assert.doesNotMatch(missing, /"First"/);
  assert.match(missing, /issue:113, slice:2/);
});

test("slicesFinished: every slice finished is ready", () => {
  const one = /** @type {FlowState} */ (markSlice(building(), 1).state);
  const both = /** @type {FlowState} */ (markSlice(one, 2).state);
  assert.deepEqual(slicesFinished(both), { ready: true });
});

/** @param {string} id @returns {DesignFinding} */
const finding = (id) => ({ id, severity: "P1", title: `title ${id}`, text: `text ${id}` });

/** A flow at design with an approved Design. @param {string} [approvedAt] @param {Partial<FlowState>} [over] */
function approvedAt(approvedAt = "2026-11-28T10:00:00Z", over = {}) {
  const r = approve(flowAt({}), design(), { slices: { 1: "approve", 2: "approve" } }, approvedAt);
  assert.ok(r.state, r.error);
  return { ...r.state, ...over };
}

/** A flow at design, approved, with an attack of the given findings and answers.
 * @param {string[]} ids @param {DesignAttack["answers"]} [answers] @param {string} [approved] */
function attacked(ids, answers = {}, approved) {
  const base = approvedAt(approved);
  return { ...base, attack: { at: "t1", findings: ids.map(finding), answers } };
}

test("saveAttack is refused when not at design, with no Design, or when already attacked", () => {
  assert.match(refused(saveAttack({ ...approvedAt(), at: "build" }, [], "t")), /not "design"/);
  assert.match(refused(saveAttack(flowAt({}), [], "t")), /no approved Design/);
  const first = saveAttack(approvedAt(), [finding("F1"), finding("F2")], "t1");
  const saved = /** @type {FlowState} */ (first.state);
  const before = structuredClone(saved.attack);
  assert.match(
    refused(saveAttack(saved, [finding("F9")], "t2")),
    /already attacked \(2 findings\)/,
  );
  assert.deepEqual(saved.attack, before);
  const one = /** @type {FlowState} */ (saveAttack(approvedAt(), [finding("F1")], "t1").state);
  assert.match(refused(saveAttack(one, [], "t2")), /\(1 finding\)/);
});

test("saveAttack stores at, findings and empty answers, file only when given, no mutation", () => {
  const flow = approvedAt();
  const findings = [finding("F1")];
  const flowCopy = structuredClone(flow);
  const findingsCopy = structuredClone(findings);
  const r = saveAttack(flow, findings, "2026-11-28T11:00:00Z");
  assert.equal(r.error, undefined);
  assert.deepEqual(r.state?.attack, { at: "2026-11-28T11:00:00Z", findings, answers: {} });
  assert.equal(Object.hasOwn(/** @type {DesignAttack} */ (r.state?.attack), "file"), false);
  const withFile = saveAttack(flow, findings, "t", "/tmp/codex.txt");
  assert.equal(withFile.state?.attack?.file, "/tmp/codex.txt");
  assert.notEqual(r.state?.attack?.findings[0], findings[0]);
  assert.deepEqual(flow, flowCopy);
  assert.deepEqual(findings, findingsCopy);
});

test("saveAttack accepts an attack with no findings", () => {
  const r = saveAttack(approvedAt(), [], "t1");
  assert.equal(r.error, undefined);
  assert.deepEqual(r.state?.attack, { at: "t1", findings: [], answers: {} });
});

test("answerFindings is refused when not at design or with no attack", () => {
  assert.match(
    refused(answerFindings({ ...attacked(["F1"]), at: "build" }, { F1: "leave" }, "t")),
    /not "design"/,
  );
  assert.match(refused(answerFindings(approvedAt(), {}, "t")), /no saved attack/);
});

test("answerFindings is refused for an unanswered finding, naming its id", () => {
  const flow = attacked(["F1", "F2", "F3"]);
  const msg = refused(answerFindings(flow, { F2: "leave" }, "t"));
  assert.match(msg, /finding F1, F3 has no answer/);
});

test("answerFindings is refused for an unknown id, naming it", () => {
  const flow = attacked(["F1"]);
  const msg = refused(answerFindings(flow, { F1: "leave", F7: "change" }, "t"));
  assert.match(msg, /F7 is not a finding/);
});

test("answerFindings is refused for a value that is neither change nor leave, naming the id", () => {
  const flow = attacked(["F1", "F2"]);
  const bad = /** @type {never} */ ({ F1: "leave", F2: "maybe" });
  assert.match(refused(answerFindings(flow, bad, "t")), /finding F2 has an answer/);
  const empty = /** @type {never} */ ({ F1: "", F2: "leave" });
  assert.match(refused(answerFindings(flow, empty, "t")), /finding F1 has an answer/);
});

test("answerFindings stores answer and time per id, the second call replaces, no mutation", () => {
  const flow = attacked(["F1", "F2"]);
  const flowCopy = structuredClone(flow);
  const first = answerFindings(flow, { F1: "change", F2: "leave" }, "t1");
  assert.equal(first.error, undefined);
  assert.deepEqual(first.state?.attack?.answers, {
    F1: { answer: "change", at: "t1" },
    F2: { answer: "leave", at: "t1" },
  });
  assert.deepEqual(flow, flowCopy);
  const second = answerFindings(
    /** @type {FlowState} */ (first.state),
    { F1: "leave", F2: "leave" },
    "t2",
  );
  assert.deepEqual(second.state?.attack?.answers, {
    F1: { answer: "leave", at: "t2" },
    F2: { answer: "leave", at: "t2" },
  });
});

test("approve after answerFindings keeps the attack and its answers untouched", () => {
  const answered = /** @type {FlowState} */ (
    answerFindings(attacked(["F1"]), { F1: "change" }, "t1").state
  );
  const again = approve(answered, design(), { slices: { 1: "approve", 2: "approve" } }, "t9");
  assert.equal(again.error, undefined);
  assert.equal(again.state?.design?.approvedAt, "t9");
  assert.deepEqual(again.state?.attack, answered.attack);
});

test("designReady is not ready with no Design, and with no attack (not the same as no findings)", () => {
  const none = designReady(flowAt({}));
  assert.equal(none.ready, false);
  assert.match(/** @type {{ missing: string }} */ (none).missing, /not approved the Design/);
  const noAttack = designReady(approvedAt());
  assert.equal(noAttack.ready, false);
  assert.match(/** @type {{ missing: string }} */ (noAttack).missing, /was not attacked/);
});

test("designReady is not ready with an unanswered finding, naming the id", () => {
  const r = designReady(
    attacked(["F1", "F2"], { F1: { answer: "leave", at: "2026-11-28T10:30:00Z" } }),
  );
  assert.equal(r.ready, false);
  assert.match(/** @type {{ missing: string }} */ (r).missing, /finding F2 has no answer/);
});

test('designReady: "change" at or after the approval is not ready; a later approval makes it ready', () => {
  const at = "2026-11-28T10:00:00Z";
  const same = designReady(attacked(["F1"], { F1: { answer: "change", at } }, at));
  assert.equal(same.ready, false);
  assert.match(/** @type {{ missing: string }} */ (same).missing, /finding F1 .*"change"/);
  const after = designReady(
    attacked(["F1"], { F1: { answer: "change", at: "2026-11-28T10:05:00Z" } }, at),
  );
  assert.equal(after.ready, false);
  const reapproved = attacked(
    ["F1"],
    { F1: { answer: "change", at: "2026-11-28T10:05:00Z" } },
    "2026-11-28T10:10:00Z",
  );
  assert.deepEqual(designReady(reapproved), { ready: true });
  const left = attacked(["F1"], { F1: { answer: "leave", at: "2026-11-28T10:05:00Z" } }, at);
  assert.deepEqual(designReady(left), { ready: true });
});

test("designReady is ready with an approval and an attack of zero findings", () => {
  assert.deepEqual(designReady(attacked([])), { ready: true });
});

test("designReady with an unparsable approvedAt and a change answer is not ready", () => {
  const flow = attacked(["F1"], { F1: { answer: "change", at: "2026-11-28T10:00:00Z" } }, "nope");
  assert.equal(designReady(flow).ready, false);
  const badAt = attacked(["F1"], { F1: { answer: "change", at: "nope" } });
  assert.equal(designReady(badAt).ready, false);
});

test('designReady: an unparsable approvedAt with a "leave" answer is not ready and names the time', () => {
  const r = designReady(attacked(["F1"], { F1: { answer: "leave", at: "nope" } }, "nope"));
  assert.equal(r.ready, false);
  assert.match(
    /** @type {{ missing: string }} */ (r).missing,
    /approval time .*unreadable.*Design/,
  );
});

test('designReady: an unparsable "leave" answer time with a parsable approval is not ready', () => {
  const r = designReady(
    attacked(["F1", "F2"], {
      F1: { answer: "leave", at: "2026-11-28T10:05:00Z" },
      F2: { answer: "leave", at: "nope" },
    }),
  );
  assert.equal(r.ready, false);
  assert.match(/** @type {{ missing: string }} */ (r).missing, /finding F2 .*unreadable.*findings/);
});

test('designReady: valid times with "leave" answers stay ready', () => {
  const answers = { F1: { answer: /** @type {const} */ ("leave"), at: "2026-11-28T09:00:00Z" } };
  assert.deepEqual(designReady(attacked(["F1"], answers)), { ready: true });
});
