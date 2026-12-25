// publishDesign (#111): a mark on a slice goes from the approved record into both comments.
// No gh and no network: upsertComment is a fake that records the bodies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDesign, approve } from "./design-record.js";
import { publishDesign } from "./design-publish.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../cli/issuekit-record.js").UpsertInput} UpsertInput */

const LINES = {
  ui: "no change",
  api: "no change",
  server: "one function",
  db: "no change",
  external: "no change",
  deploy: "no change",
  test: "unit test: existing a.test.js. For this change, prove it works with npm test",
  notDelivered: "none",
};

/** Approves a Design of three slices with the given `together` lists; returns the flow.
 * @param {unknown[]} lists @returns {FlowState} */
function approved(lists) {
  const { design, error } = checkDesign({
    lines: LINES,
    slices: lists.map((together, i) => ({ title: `S${i + 1}`, text: `do ${i + 1}`, together })),
  });
  assert.ok(design, error);
  const approve3 = /** @type {const} */ ("approve");
  const answers = { slices: { 1: approve3, 2: approve3, 3: approve3 } };
  const a = approve(
    { issue: "111", at: "design", triage: 0, fix: 0 },
    design,
    answers,
    "2026-12-03T10:00:00Z",
  );
  assert.ok(a.state, a.error);
  return a.state;
}

/** Publishes `flow`; returns the bodies by kind. @param {FlowState} flow */
function publish(flow) {
  /** @type {Record<string, string>} */
  const bodies = {};
  publishDesign(
    { issue: "111", flow, projectDir: "/x" },
    {
      target: () => ({ repo: "proj/app" }),
      upsertComment: (/** @type {UpsertInput} */ i) => {
        bodies[i.kind] = i.body;
        return { id: i.kind, created: true };
      },
    },
  );
  return bodies;
}

const MARK_1 = "Can be built together with slice 2.";
const MARK_2 = "Can be built together with slice 1.";

void test("approved marks reach both comments, on the marked slices only; an unmarked Design's comments carry no mark and equal the unmarked record's", () => {
  const b = publish(approved([[2], undefined, undefined]));
  assert.ok(
    b.design?.includes(
      `1. **S1**: do 1\n   ${MARK_1}\n2. **S2**: do 2\n   ${MARK_2}\n3. **S3**: do 3`,
    ),
  );
  assert.ok(b.plan?.includes(`1. S1 — ${MARK_1}\n2. S2 — ${MARK_2}\n3. S3`));
  const unmarked = approved([undefined, undefined, undefined]);
  const legacy = {
    ...unmarked,
    design: {
      ...unmarked.design,
      slices: [1, 2, 3].map((n) => ({ n, title: `S${n}`, text: `do ${n}`, done: false })),
    },
  };
  assert.deepEqual(publish(unmarked), publish(/** @type {FlowState} */ (legacy)));
  assert.doesNotMatch(Object.values(publish(unmarked)).join(), /together/);
});

void test("a new approval that removes a mark removes it from both comments, and the texts are one mark shorter", () => {
  const before = publish(approved([[3], undefined, undefined]));
  assert.match(`${before.design}${before.plan}`, /together with slice 3/);
  const again = {
    ...approved([undefined, undefined, undefined]),
    published: { design: "5", plan: "6" },
  };
  const after = publish(again);
  assert.doesNotMatch(`${after.design}${after.plan}`, /together/);
  assert.equal(
    after.design?.split("\n").length,
    before.design ? before.design.split("\n").length - 2 : -1,
  );
});
