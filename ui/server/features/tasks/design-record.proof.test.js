// design-record (#237): the "Test and proof" line holds the proof template of
// ui/lib/issue-texts.js, filled with a real run. Pure: no file, no gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDesign } from "./design-record.js";
import { PROOF_TEMPLATE } from "../../../lib/issue-texts.js";
import { UNIT_TEST_FORM } from "../../../lib/design-tests.js";

const LINES = {
  ui: "no change",
  api: "no change",
  server: "one new function",
  db: "no change",
  external: "no change",
  deploy: "no change",
  notDelivered: "none",
};

const SLICES = [{ title: "First", text: "do one" }];

/** The checkDesign result with `test` as the "Test and proof" line. @param {string} test */
const withProof = (test) => checkDesign({ lines: { ...LINES, test }, slices: SLICES });

test('checkDesign refuses a "Test and proof" line without the proof template and shows it', () => {
  const e = withProof("unit tests").error ?? "";
  assert.match(e, /^the line "Test and proof" does not hold the words /);
  assert.ok(e.includes(`"${PROOF_TEMPLATE}"`), e);
  assert.equal(PROOF_TEMPLATE, "For this change, prove it works with ...");
});

test('checkDesign refuses the bare proof template: only dots, quotes, colons or a "<placeholder>"', () => {
  for (const bare of [
    "For this change, prove it works with ...",
    "Unit tests. For this change, prove it works with: …",
    'For this change, prove it works with "..."',
    "For this change, prove it works with <the real run>.",
    "for this change, prove it works with `<command>`",
  ]) {
    const r = withProof(bare);
    assert.equal(r.design, undefined, bare);
    assert.match(r.error ?? "", /^the line "Test and proof" does not fill "For this change/, bare);
  }
});

test("checkDesign accepts the proof template filled with a real run, in any case, anywhere in the line", () => {
  for (const filled of [
    "unit test: existing a.test.js. For this change, prove it works with npm run hub and a click on Approve",
    "Tests: unit test: none, text only.\nfor this change, prove it works with: the board page shows the card",
  ]) {
    const r = withProof(filled);
    assert.equal(r.error, undefined, filled);
    assert.equal(r.design?.lines.test, filled);
  }
});

test("checkDesign refuses a Test and proof line with no unit test and no reason, and shows the form (#241)", () => {
  const proof = "For this change, prove it works with npm run hub";
  for (const line of [proof, `unit test: none. ${proof}`, `unit test: new <file>. ${proof}`]) {
    const r = withProof(line);
    assert.equal(r.design, undefined, line);
    assert.match(r.error ?? "", /^the line "Test and proof" (does not name its unit test|names its unit test in a wrong form)/, line); // prettier-ignore
    assert.ok((r.error ?? "").includes(`"${UNIT_TEST_FORM}"`), r.error);
  }
  for (const kind of ["new", "changed", "existing"])
    assert.equal(withProof(`unit test: ${kind} ui/a.test.js. ${proof}`).error, undefined, kind);
  assert.equal(withProof(`unit test: new a.test.js, changed b.test.js. ${proof}`).error, undefined);
  assert.equal(withProof(`unit test: none, text only. ${proof}`).error, undefined);
});

test("checkDesign matches the proof words with any whitespace between them: a wrapped or double-spaced line", () => {
  for (const filled of [
    "unit test: new a.test.js. For this change, prove it\nworks with npm test",
    "unit test: new a.test.js. For  this change, prove it works with npm test",
  ]) {
    const r = withProof(filled);
    assert.equal(r.error, undefined, filled);
    assert.equal(r.design?.lines.test, filled);
  }
  const bare = withProof("For this change, prove it\nworks with ...");
  assert.equal(bare.design, undefined);
  assert.match(bare.error ?? "", /^the line "Test and proof" does not fill "For this change/);
});
