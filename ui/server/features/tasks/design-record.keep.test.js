// design-record.keep (#76): the "decisions to keep" of a Design, their checks and the records they
// become. Pure: no file, no gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { approve, checkDesign } from "./design-record.js";
import { KEEP_LIMITS, checkKeep, keepRecords, slugPart } from "./design-record.keep.js";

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
const SLICES = [{ title: "t", text: "y" }];
const ONE = {
  sentence: "Records are written at Build.",
  why: "They travel with the code.",
  audience: "client",
};

test("checkDesign: no keep gives a design without the field; a keep list is stored and approve copies it", () => {
  const none = checkDesign({ lines: LINES, slices: SLICES });
  assert.equal(none.design && "keep" in none.design, false);
  const d = checkDesign({
    lines: LINES,
    slices: SLICES,
    keep: [{ ...ONE, title: "  Write at Build " }],
  });
  assert.deepEqual(d.design?.keep, [{ ...ONE, title: "Write at Build" }]);
  const flow = { issue: "76", at: "design", triage: 0, fix: 0 };
  const r = approve(
    flow,
    /** @type {any} */ (d.design),
    { slices: { 1: "approve" } },
    "2026-12-10T00:00:00Z",
  );
  assert.deepEqual(r.state?.design?.keep, d.design?.keep);
});

test("checkDesign measures the whole Design with its keep block, after checking the keep entries", () => {
  const slices = Array.from({ length: 28 }, (_, i) => ({ title: `s${i}`, text: "x" }));
  assert.ok(checkDesign({ lines: LINES, slices }).design, "fits without keep");
  assert.match(
    checkDesign({ lines: LINES, slices, keep: [ONE] }).error ?? "",
    /^the rendered Design is 41 lines long.*decisions to keep/,
  );
  const tooBig = [...slices, ...slices];
  assert.match(String(checkDesign({ lines: LINES, slices: tooBig }).error), /^the rendered Design/);
  assert.match(
    checkDesign({ lines: LINES, slices: tooBig, keep: [{ ...ONE, why: " " }] }).error ?? "",
    /^decision to keep 1 has no why/,
    "a wrong entry is named before the size",
  );
});

test("checkKeep refuses a missing sentence, a missing why and an audience other than client or internal", () => {
  assert.match(
    checkKeep([{ ...ONE, sentence: " " }]).error ?? "",
    /^decision to keep 1 has no sentence/,
  );
  assert.match(checkKeep([ONE, { ...ONE, why: "" }]).error ?? "", /^decision to keep 2 has no why/);
  assert.match(
    checkKeep([{ ...ONE, audience: "team" }]).error ?? "",
    /audience "team": give "client"/,
  );
  assert.match(checkKeep([{ sentence: "a", why: "b" }]).error ?? "", /audience null/);
});

test("checkDesign refuses more than KEEP_LIMITS.entries decisions and a keep that is not a list", () => {
  const many = Array.from({ length: KEEP_LIMITS.entries + 1 }, (_, i) => ({
    ...ONE,
    title: `t${i}`,
  }));
  assert.match(
    checkDesign({ lines: LINES, slices: SLICES, keep: many }).error ?? "",
    /decisions to keep are 6, over the limit of 5/,
  );
  assert.ok(checkKeep(many.slice(1)).keep);
  assert.match(checkKeep("x").error ?? "", /not a list/);
});

test("checkKeep refuses a sentence over its limit, a why over its limit and a comment mark", () => {
  const long = "a".repeat(KEEP_LIMITS.sentence.chars + 1);
  assert.match(
    checkKeep([{ ...ONE, sentence: long }]).error ?? "",
    /sentence is 301 characters long/,
  );
  assert.match(checkKeep([{ ...ONE, sentence: "a\nb" }]).error ?? "", /sentence is 2 lines long/);
  const why = "w".repeat(KEEP_LIMITS.why.chars + 1);
  assert.match(checkKeep([{ ...ONE, why }]).error ?? "", /why is 401 characters long/);
  assert.match(checkKeep([{ ...ONE, title: "a <!-- b" }]).error ?? "", /title contains "<!--"/);
});

test("two entries giving the same record id are refused, naming both", () => {
  const r = checkKeep([
    ONE,
    { ...ONE, why: "another" },
    { ...ONE, sentence: "Records are written at build!" },
  ]);
  assert.match(
    r.error ?? "",
    /^decisions to keep 1 and 2 give the same record id "<issue>-records-are-written-at-build"/,
  );
  const t = checkKeep([
    { ...ONE, title: "Same" },
    { ...ONE, sentence: "Other.", title: "same" },
  ]);
  assert.match(t.error ?? "", /^decisions to keep 1 and 2 give the same record id "<issue>-same"/);
});

test("an entry whose name has no letter or digit is refused", () => {
  assert.match(
    checkKeep([{ ...ONE, sentence: "→ …" }]).error ?? "",
    /gives no name for its record/,
  );
});

test("slugPart: accents dropped, runs joined by one hyphen, cut at a hyphen within the limit", () => {
  assert.equal(slugPart("  Ação: use the API, v2! "), "acao-use-the-api-v2");
  const long = slugPart("abcdefg ".repeat(10));
  assert.equal(
    long,
    Array(7).fill("abcdefg").join("-"),
    "cut at the last hyphen, never inside a word",
  );
  assert.equal(slugPart("x".repeat(70)), "x".repeat(KEEP_LIMITS.slug));
});

test("keepRecords: fixed id from issue and title or sentence, stable across approvals", () => {
  const keep = /** @type {import("../../../lib/types.js").DesignKeep[]} */ (
    checkKeep([ONE, { ...ONE, sentence: "B.", title: "Own title", audience: "internal" }]).keep
  );
  const recs = keepRecords(keep, 76);
  assert.deepEqual(recs, [
    {
      id: "decisions/76-records-are-written-at-build",
      kind: "decisions",
      slug: "76-records-are-written-at-build",
      title: ONE.sentence,
      description: ONE.sentence,
      why: ONE.why,
      audience: "client",
    },
    {
      id: "decisions/76-own-title",
      kind: "decisions",
      slug: "76-own-title",
      title: "Own title",
      description: "B.",
      why: ONE.why,
      audience: "internal",
    },
  ]);
  assert.deepEqual(keepRecords(keep, "76"), recs, "the same entries give the same ids again");
  assert.throws(() => keepRecords(keep, "076"), /not a positive integer/);
});

test("a repo key with an underscore (api_v2#12) keeps a decision the library accepts; x#12 as before", () => {
  const keep = checkKeep([ONE], "api_v2#12").keep;
  assert.ok(keep, "checked with the real key, the record is written");
  assert.equal(keepRecords(keep, "api_v2#12")[0]?.slug, "api-v2-12-records-are-written-at-build");
  assert.equal(keepRecords(keep, "x#12")[0]?.slug, "x-12-records-are-written-at-build");
});

test("checkKeep refuses an entry its record could not be written from (a heading as the decision)", () => {
  const r = checkKeep([{ ...ONE, sentence: "# Records are written at Build" }]);
  assert.match(String(r.error), /^decision to keep 1 cannot be written as a record: new decisions\/1-records-are-written-at-build — nothing written; fix these first:\n {2}decisions\/1-records-are-written-at-build: the first non-blank line must be the decision line, not a heading/); // prettier-ignore
  assert.equal(r.keep, undefined);
});
