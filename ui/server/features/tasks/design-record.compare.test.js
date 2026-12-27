// The rewrite compared with the approved Design (#292): unchanged only word for word at its place;
// a slice approved one by one counts; changed lines, changed keep and removed slices are named.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareDesign, sliceContent } from "./design-record.compare.js";

const LINES = { ui: "a", api: "b", server: "c", db: "d", external: "e", deploy: "f", test: "g", notDelivered: "none" }; // prettier-ignore
const S1 = { n: 1, title: "One", text: "do one" };
const S2 = { n: 2, title: "Two", text: "do two" };
const K = { sentence: "S", why: "W", audience: /** @type {const} */ ("internal") };
const OLD = { lines: LINES, slices: [S1, S2], keep: [K] };

test("an equal rewrite is the same: every slice approved, nothing changed", () => {
  const d = compareDesign(OLD, undefined, { lines: { ...LINES }, slices: [{ ...S1 }, { ...S2 }], keep: [{ ...K }] }); // prettier-ignore
  assert.deepEqual(d, { approved: [true, true], lines: [], keep: [], removed: [], removedKeep: [], same: true }); // prettier-ignore
});

test("one changed slice is the only one not approved; a moved slice is changed at its new place", () => {
  const one = compareDesign(OLD, undefined, { ...OLD, slices: [S1, { ...S2, text: "do two!" }] });
  assert.deepEqual([one.approved, one.same], [[true, false], false]);
  const swapped = compareDesign(OLD, undefined, { ...OLD, slices: [{ ...S2, n: 1 }, { ...S1, n: 2 }] }); // prettier-ignore
  assert.deepEqual(swapped.approved, [false, false]);
  const together = compareDesign(OLD, undefined, { ...OLD, slices: [{ ...S1, together: [2] }, { ...S2, together: [1] }] }); // prettier-ignore
  assert.deepEqual(together.approved, [false, false]);
});

test("a change only to lines or keep names them and approves every slice", () => {
  const d = compareDesign(OLD, undefined, { ...OLD, lines: { ...LINES, test: "g2" }, keep: [K, { ...K, sentence: "T" }] }); // prettier-ignore
  assert.deepEqual([d.approved, d.lines, d.keep, d.same], [[true, true], ["test"], [1], false]);
  const gone = compareDesign(OLD, undefined, { ...OLD, keep: [] });
  assert.equal(gone.same, false, "a removed decision is a change");
});

test("fix 4: a removed decision to keep is named by title, else sentence; a rewritten one is not removed", () => {
  const titled = { ...OLD, keep: [K, { ...K, sentence: "U", title: "Local key" }] };
  const gone = compareDesign(titled, undefined, { ...OLD, keep: [] });
  assert.deepEqual(gone.removedKeep, ["S", "Local key"]);
  const rewritten = compareDesign(titled, undefined, { ...OLD, keep: [K, { ...K, sentence: "V", title: "Local key" }] }); // prettier-ignore
  assert.deepEqual([rewritten.removedKeep, rewritten.keep, rewritten.same], [[], [1], false]);
});

test("fix 2: two equal approved slices, one deleted: counted by occurrence, never the same", () => {
  const twins = { ...OLD, slices: [S1, { ...S1, n: 2 }] };
  const d = compareDesign(twins, undefined, { ...OLD, slices: [S1] });
  assert.deepEqual([d.approved, d.removed, d.same], [[true], [{ n: 2, title: "One" }], false]);
  const moved = compareDesign({ ...OLD, slices: [S1, S2, { n: 3, title: "Three", text: "t" }] }, undefined, { ...OLD, slices: [S1, { n: 2, title: "Three", text: "t" }] }); // prettier-ignore
  assert.deepEqual(
    moved.removed,
    [],
    "a middle deletion shows as slot 2 changed and asked, slice 3 moved up",
  );
  assert.equal(moved.same, false);
});

test("a removed slice is listed; a slice approved one by one counts at its place only", () => {
  const d = compareDesign(OLD, undefined, { ...OLD, slices: [S1] });
  assert.deepEqual([d.removed, d.same], [[{ n: 2, title: "Two" }], false]);
  const S2b = { ...S2, text: "do two!" };
  const part = compareDesign(OLD, [sliceContent(S2b)], { ...OLD, slices: [S1, S2b] });
  assert.deepEqual([part.approved, part.same], [[true, true], true]);
  const elsewhere = compareDesign(OLD, [{ ...S2b, n: 3 }], { ...OLD, slices: [S1, S2b] });
  assert.deepEqual(elsewhere.approved, [true, false]);
});
