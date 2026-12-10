// The "Decisions to keep" block of the Design comment (#76): rendered only when the record has
// some, measured toward the whole Design limit, and invisible to the comment's kind reader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDesignText, kindOf, renderDesign } from "./issue-texts.js";

/** @typedef {import("./types.js").DesignRecord} DesignRecord */
/** @typedef {import("./types.js").DesignKeep} DesignKeep */

/** @returns {DesignRecord} */
const record = () => ({
  lines: {
    ui: "no change",
    api: "no change",
    server: "a renderer",
    db: "no change",
    external: "no change",
    deploy: "no change",
    test: "unit tests",
    notDelivered: "none",
  },
  slices: [{ n: 1, title: "Render", text: "write the texts", done: false }],
  approvedAt: "2026-12-10T00:00:00.000Z",
});

/** @type {DesignKeep[]} */
const KEEP = [
  { sentence: "Records are one file each", why: "a diff names the record", audience: "client" },
  { sentence: "The key stays local", why: "it is a secret\nof the install", audience: "internal" },
];

test("renderDesign adds the Decisions to keep block after the slices: client entries, then only the internal count", () => {
  const plain = renderDesign(record(), { issue: 76 });
  const text = renderDesign({ ...record(), keep: KEEP }, { issue: 76 });
  assert.equal(
    text,
    `${plain}\n\n**Decisions to keep**\n\n` +
      "- Records are one file each — a diff names the record (client)\n" +
      "- and 1 internal, kept in the project's internal library",
  );
});

test("renderDesign never publishes an internal entry's sentence or why", () => {
  const secret = /** @type {DesignKeep} */ (KEEP[1]);
  const text = renderDesign({ ...record(), keep: [secret, secret] }, { issue: 76 });
  assert.ok(!text.includes("The key stays local") && !text.includes("it is a secret"));
  assert.ok(
    text.endsWith(
      "**Decisions to keep**\n\n- and 2 internal, kept in the project's internal library",
    ),
  );
});

test("checkDesignText measures the published form: a long internal entry does not count", () => {
  const r = record();
  const slices = Array.from({ length: 28 }, () => ({ title: "t", text: "x" }));
  /** @type {DesignKeep} */
  const one = { sentence: "s", why: "w\nw\nw", audience: "internal" };
  assert.deepEqual(checkDesignText(r.lines, slices.slice(0, 27), { keep: [one] }), {});
  const big = [{ ...one, why: "w".repeat(8000) }];
  assert.deepEqual(checkDesignText(r.lines, slices.slice(0, 1), { keep: big }), {});
});

test("renderDesign without keep, or with an empty keep, is byte for byte the text without the part", () => {
  const plain = renderDesign(record(), { issue: 76 });
  assert.ok(plain.endsWith("1. **Render**: write the texts"));
  assert.equal(renderDesign({ ...record(), keep: [] }, { issue: 76 }), plain);
});

test("checkDesignText counts the keep block toward the whole Design limit: 40 lines pass, 41 are refused", () => {
  const r = record();
  const slices = (/** @type {number} */ n) =>
    Array.from({ length: n }, () => ({ title: "t", text: "x" }));
  const keep = KEEP.slice(0, 1);
  assert.deepEqual(checkDesignText(r.lines, slices(27), { keep }), {});
  assert.deepEqual(checkDesignText(r.lines, slices(28)), {}, "the same Design without keep fits");
  assert.equal(
    checkDesignText(r.lines, slices(28), { keep }).error,
    "the rendered Design is 41 lines long, over the limit of 40: shorten the lines, the slices or the decisions to keep; nothing is cut.",
  );
});

test("the comment with the block is still read as the Design record: its kind comes from the first line only", () => {
  assert.equal(kindOf(renderDesign({ ...record(), keep: KEEP }, { issue: 76 })), "design");
});
