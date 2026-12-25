// The slices a slice can be built together with (#111): checked, stored two-way and sorted,
// kept by every copy of a slice, and read as "nothing together" on a record saved before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDesign, approve, markSlice } from "./design-record.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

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

/** Slices of the given `together` lists, one slice per entry. @param {unknown[]} lists */
const slices = (lists) =>
  lists.map((together, i) => ({ title: `S${i + 1}`, text: `do ${i + 1}`, together }));

/** @param {unknown[]} lists */
const check = (lists) => checkDesign({ lines: LINES, slices: slices(lists) });

/** @param {Partial<FlowState>} over @returns {FlowState} */
const flowAt = (over) => ({ issue: "111", at: "design", triage: 0, fix: 0, ...over });

/** Asserts a refusal that names slice `n`, the field and `why`.
 * @param {unknown[]} lists @param {number} n @param {string} why */
function refused(lists, n, why) {
  const r = check(lists);
  assert.equal(r.design, undefined);
  assert.match(String(r.error), new RegExp(`^slice ${n} has a wrong "together": .*${why}`));
  assert.match(String(r.error), /can be built together with/);
}

void test("together: a number that is not a slice of this Design is refused", () => {
  refused([[3], undefined], 1, "3 is not the number of a slice of this Design");
  refused([undefined, [0]], 2, "0 is not the number of a slice");
});

void test("together: the slice's own number is refused", () => {
  refused([undefined, [2]], 2, "2 is the slice's own number");
});

void test("together: a value that is not a whole number is refused", () => {
  refused([[1.5], undefined], 1, "1.5 is not a whole number");
  refused([["2"], undefined], 1, '"2" is not a whole number');
  const r = check([7, undefined]);
  assert.match(String(r.error), /^slice 1 has a "together" that is not a list/);
});

void test("together: a number listed twice is refused", () => {
  refused([[2, 3, 2], undefined, undefined], 1, "2 is listed twice");
});

void test("together: a Design with one slice and a non-empty list is refused", () => {
  refused([[1]], 1, "own number");
  refused([[2]], 1, "not the number of a slice");
});

void test("together: stored two-way and sorted; a slice without it carries no field", () => {
  const r = check([[3, 2], undefined, undefined, []]);
  assert.ok(r.design, r.error);
  assert.deepEqual(
    r.design.slices.map((s) => s.together),
    [[2, 3], [1], [1], undefined],
  );
  assert.equal(Object.hasOwn(/** @type {object} */ (r.design.slices[3]), "together"), false);
});

void test("together: approve and markSlice keep the lists", () => {
  const d = check([[2], undefined]).design;
  assert.ok(d);
  const a = approve(
    flowAt({}),
    d,
    { slices: { 1: "approve", 2: "approve" } },
    "2026-12-03T10:00:00Z",
  );
  assert.ok(a.state?.design, a.error);
  assert.deepEqual(
    a.state.design.slices.map((s) => s.together),
    [[2], [1]],
  );
  const m = markSlice({ ...a.state, at: "build" }, 1);
  assert.ok(m.state?.design, m.error);
  assert.deepEqual(
    m.state.design.slices.map((s) => [s.together, s.done]),
    [
      [[2], true],
      [[1], false],
    ],
  );
});

void test("together: a record saved before the field reads as nothing together through approve and markSlice", () => {
  const old = [
    { n: 1, title: "S1", text: "do 1", done: false },
    { n: 2, title: "S2", text: "do 2", done: false },
  ];
  const a = approve(
    flowAt({}),
    { lines: LINES, slices: old },
    { slices: { 1: "approve", 2: "approve" } },
    "2026-12-03T10:00:00Z",
  );
  assert.ok(a.state?.design, a.error);
  assert.deepEqual(a.state.design.slices, [
    { ...old[0], done: false },
    { ...old[1], done: false },
  ]);
  const flow = flowAt({
    at: "build",
    design: { lines: LINES, slices: old, approvedAt: "2026-11-01T10:00:00Z" },
  });
  const m = markSlice(flow, 2);
  assert.ok(m.state?.design, m.error);
  assert.deepEqual(
    m.state.design.slices.map((s) => [s.together, s.done]),
    [
      [undefined, false],
      [undefined, true],
    ],
  );
});

void test("together: a negative number is refused as not a slice of this Design", () => {
  refused([[-1], undefined], 1, "-1 is not the number of a slice");
});

void test("together: null reads as absent; 1 with 2 and 2 with 3 does not make 1 with 3 (no transitive closure)", () => {
  const r = check([[2], [3], null]);
  assert.ok(r.design, r.error);
  assert.deepEqual(
    r.design.slices.map((s) => s.together),
    [[2], [1, 3], [2]],
  );
  const n = check([null, undefined]);
  assert.ok(n.design, n.error);
  assert.equal(Object.hasOwn(/** @type {object} */ (n.design.slices[0]), "together"), false);
});
