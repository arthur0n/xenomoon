// design-rules.js under bare node: the answer rules (ported from the old page's design.test.js) and
// which findings screen is shown with the reply each button sends (from design.dropped.test.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answerKeys,
  asksLines,
  designReply,
  findingsScreen,
  isNoChange,
  missingAnswer,
  otherValues,
  typedOnly,
} from "./design-rules.js";

void test("otherValues (#288): Other sends the words alone, no pick and no OK; nothing without words", () => {
  assert.deepEqual(designReply(otherValues("  split slice 2 ")), { values: { other: "split slice 2" } }); // prettier-ignore
  assert.equal(otherValues("   "), null);
});

void test("typedOnly (#288): Submit with words and no pick is Other; with a pick or no words it is not", () => {
  assert.deepEqual(typedOnly({ slices: {}, change: " later " }), { other: "later" });
  assert.deepEqual(typedOnly({ findings: {}, change: "later" }), { other: "later" });
  assert.equal(typedOnly({ slices: { 1: "change" }, change: "split" }), null);
  assert.equal(typedOnly({ findings: { F1: "leave" }, change: "note" }), null);
  assert.equal(typedOnly({ slices: {} }), null);
});

/** @typedef {import("../../../../lib/types.js").DesignScreen} DesignScreen */
/** @typedef {Extract<DesignScreen, { screen: "findings" }>} FindingsScreen */

/** @param {number} n */
const slice = (n) => ({ n, title: `Slice ${n}`, text: `text ${n}` });
/** @param {Array<{ n: number, title: string, text: string }>} slices @param {boolean} [loss]
 * @returns {DesignScreen} */
const design = (slices, loss = false) => ({
  screen: "design",
  issue: 1,
  title: "T",
  lines: [
    { id: "ui", label: "UI", text: "No change" },
    { id: "notDelivered", label: "Not delivered", text: "the export" },
  ],
  slices,
  loss,
});
/** @param {string[]} ids @returns {FindingsScreen} */
const findings = (ids) => ({
  screen: "findings",
  issue: 1,
  title: "T",
  findings: ids.map((id) => ({
    id,
    serious: "small",
    wrong: "w",
    happens: "h",
    suggests: "s",
    original: "o",
    view: "agree",
    why: "y",
  })),
});
const DROPPED = [
  { id: "F2", by: /** @type {const} */ ("senior-analyst"), why: "not a real risk" },
  { id: "F5", by: /** @type {const} */ ("product-owner"), why: "the rule is settled" },
];
/** @param {string[]} kept @returns {FindingsScreen} */
const withDrops = (kept) => ({ ...findings(kept), dropped: DROPPED });

void test("isNoChange: any case and padding is true, other text is false", () => {
  assert.equal(isNoChange("no change"), true);
  assert.equal(isNoChange("  No Change "), true);
  assert.equal(isNoChange("no changes needed"), false);
  assert.equal(isNoChange("none"), true);
  assert.equal(isNoChange("  NONE "), true);
  assert.equal(isNoChange("nothing changes here"), false);
});

void test("answerKeys: one slice is key 1, several are their numbers, findings are their ids", () => {
  assert.deepEqual(answerKeys(design([slice(4)])), ["1"]);
  assert.deepEqual(answerKeys(design([slice(1), slice(2), slice(3)])), ["1", "2", "3"]);
  assert.deepEqual(answerKeys(findings(["f1", "f7"])), ["f1", "f7"]);
});

void test("missingAnswer design: an unanswered slice blocks, first one first", () => {
  const two = design([slice(1), slice(2)]);
  assert.deepEqual(missingAnswer(two, {}), { kind: "slice", key: "1" });
  assert.deepEqual(missingAnswer(two, { slices: { 1: "approve" } }), { kind: "slice", key: "2" });
  assert.deepEqual(missingAnswer(two, { slices: { 1: "approve", 2: "maybe" } }), {
    kind: "slice",
    key: "2",
  });
});

void test("missingAnswer design: loss needed only when all approved; change needs its text", () => {
  const lossy = design([slice(1), slice(2)], true);
  const approved = { slices: { 1: "approve", 2: "approve" } };
  assert.deepEqual(missingAnswer(lossy, approved), { kind: "loss" });
  assert.equal(missingAnswer(lossy, { ...approved, loss: "accept" }), null);
  const changed = { slices: { 1: "approve", 2: "change" } };
  assert.deepEqual(missingAnswer(lossy, changed), { kind: "change" });
  assert.deepEqual(missingAnswer(lossy, { ...changed, change: "   " }), { kind: "change" });
  assert.equal(missingAnswer(lossy, { ...changed, change: "fix 2" }), null);
});

void test("missingAnswer findings: unanswered or invalid blocks; all answered, zero findings pass", () => {
  const two = findings(["a", "b"]);
  assert.deepEqual(missingAnswer(two, { findings: { a: "leave" } }), { kind: "finding", key: "b" });
  assert.deepEqual(missingAnswer(two, { findings: { a: "leave", b: "approve" } }), {
    kind: "finding",
    key: "b",
  });
  assert.equal(missingAnswer(two, { findings: { a: "leave", b: "change" } }), null);
  assert.equal(missingAnswer(findings([]), {}), null);
});

void test("findings screen, 0 kept and 2 dropped: '0 kept, 2 dropped', OK sends the owner's OK, Skip sends cancelled", () => {
  const s = findingsScreen(withDrops([]));
  assert.equal(s.kind, "noneKept");
  assert.ok(s.kind === "noneKept");
  assert.equal(s.head, "0 kept, 2 dropped");
  assert.equal(s.label, "OK");
  assert.deepEqual(designReply(s.values), { values: { noneKeptOk: true } });
  assert.deepEqual(designReply(null), { cancelled: true });
});

void test("findings screen, no finding and nothing dropped: Continue sends empty findings", () => {
  const s = findingsScreen(findings([]));
  assert.ok(s.kind === "nothing");
  assert.equal(s.label, "Continue");
  assert.deepEqual(designReply(s.values), { values: { findings: {} } });
});

void test("findings screen with a kept finding (dropped or not) is the answer form", () => {
  assert.deepEqual(findingsScreen(withDrops(["F1"])), { kind: "form" });
  assert.deepEqual(findingsScreen(findings(["F1"])), { kind: "form" });
});

void test("#292 a re-showing asks only the slices not approved before; none asked asks the changed lines", () => {
  const changed = { lines: ["test"], keep: [], removed: [], removedKeep: [] };
  /** @param {Array<{ n: number, title: string, text: string, approved?: true }>} slices @returns {DesignScreen} */
  const again = (slices) => /** @type {DesignScreen} */ ({ ...design(slices), changed });
  const one = again([{ ...slice(1), approved: true }, slice(2)]);
  assert.deepEqual(answerKeys(one), ["2"]);
  assert.equal(asksLines(one), false);
  assert.equal(missingAnswer(one, { slices: { 2: "approve" } }), null);
  const none = again([
    { ...slice(1), approved: true },
    { ...slice(2), approved: true },
  ]);
  assert.deepEqual(answerKeys(none), []);
  assert.equal(asksLines(none), true);
  assert.deepEqual(missingAnswer(none, { slices: {} }), { kind: "lines" });
  assert.equal(missingAnswer(none, { slices: {}, lines: "approve" }), null);
  assert.deepEqual(missingAnswer(none, { slices: {}, lines: "change" }), { kind: "change" });
  assert.equal(asksLines(design([slice(1)])), false, "a first showing has no changed lines");
});

void test("#292 typedOnly: the changed lines' answer is a pick, so words with it are not Other", () => {
  assert.equal(typedOnly({ slices: {}, lines: "change", change: "shorter" }), null);
  assert.deepEqual(typedOnly({ slices: {}, change: "shorter" }), { other: "shorter" });
});

void test("designReply: the values a button gives go out as they are", () => {
  const values = { findings: { F1: "leave" } };
  assert.deepEqual(designReply(values), { values: { findings: { F1: "leave" } } });
});
