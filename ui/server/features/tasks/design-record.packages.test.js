import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDesign } from "./design-record.js";
import { PACKAGE_FORM } from "../../../lib/design-packages.js";

/** A whole Design with the given External line. @param {string} external */
const input = (external) => ({
  lines: {
    ui: "no change",
    api: "no change",
    server: "one new function",
    db: "no change",
    external,
    deploy: "no change",
    test: "unit test: existing a.test.js. For this change, prove it works with npm test",
    notDelivered: "none",
  },
  slices: [{ title: "First", text: "do one" }],
});

test("checkDesign refuses a package word with a range and names it and the right form", () => {
  const r = checkDesign(input("package: add dev x@^1 for the tests"));
  assert.equal(r.design, undefined);
  assert.match(r.error ?? "", /External/);
  assert.ok(r.error?.includes('"package: add dev x@^1"'), r.error);
  assert.ok(r.error?.includes(PACKAGE_FORM), r.error);
});

test("checkDesign accepts a well-formed package word", () => {
  const r = checkDesign(input("package: add dev x@1.2.3"));
  assert.equal(r.error, undefined);
  assert.equal(r.design?.lines.external, "package: add dev x@1.2.3");
});

test("checkDesign accepts an External line with no package word", () => {
  const r = checkDesign(input("no change: node:fs and git, as today"));
  assert.equal(r.error, undefined);
  assert.ok(r.design);
});
