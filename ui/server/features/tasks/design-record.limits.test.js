// design-record (#114 fix round 1): the issue number sizes the whole-text limit, and one
// comment id is never saved for both kinds. Pure: no file, no gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDesign, setPublished } from "./design-record.js";
import { renderDesign } from "../../../lib/issue-texts.js";

const LINES = {
  ui: "x",
  api: "no change",
  server: "no change",
  db: "no change",
  external: "no change",
  deploy: "no change",
  test: "unit test: existing a.test.js. For this change, prove it works with npm test",
  notDelivered: "none",
};

/** A Design whose rendered text at issue 1 is exactly 8000 characters. */
function exact8000() {
  /** @param {number} extra */
  const build = (extra) => ({
    lines: { ...LINES, ui: "x".repeat(1 + extra) },
    slices: Array.from({ length: 18 }, () => ({ title: "t", text: "y".repeat(400) })),
  });
  /** @param {{ lines: any, slices: any[] }} d */
  const size = (d) => [...renderDesign({ ...d, approvedAt: "" }, { issue: 1 })].length;
  const fit = build(8000 - size(build(0)));
  assert.equal(size(fit), 8000);
  return fit;
}

test("checkDesign measures the heading of the given issue: 8000 characters at #1 pass, the same at #114 is refused", () => {
  const d = exact8000();
  assert.ok(checkDesign({ ...d, issue: 1 }).design);
  assert.ok(checkDesign(d).design, "no issue sizes the heading as #1");
  const r = checkDesign({ ...d, issue: "114" });
  assert.equal(r.design, undefined);
  assert.match(r.error ?? "", /rendered Design is 8002 characters long, over the limit of 8000/);
});

/** @type {import("../../../lib/types.js").FlowState} */
const FLOW = {
  issue: "84",
  at: "design",
  triage: 0,
  fix: 0,
  design: {
    lines: LINES,
    slices: [{ n: 1, title: "a", text: "b", done: false }],
    approvedAt: "2026-11-28T10:00:00Z",
  },
};

test("setPublished refuses one id for both kinds (given together, or against the saved one); the flow stays", () => {
  const both = setPublished(FLOW, { design: "5", plan: "5" });
  assert.equal(both.state, undefined);
  assert.match(both.error ?? "", /cannot both be comment 5.*\{op:"publish", issue:84\}/);
  const against = setPublished({ ...FLOW, published: { design: "5" } }, { plan: "5" });
  assert.equal(against.state, undefined);
  assert.match(against.error ?? "", /cannot both be comment 5/);
  assert.deepEqual(setPublished(FLOW, { design: "5", plan: "6" }).state?.published, {
    design: "5",
    plan: "6",
  });
});
