// The flow title of a blocked issue (#159): "blocked: <text>" after the step, short and on one line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BLOCKED_TITLE_MAX, fromLegacyTitle, title } from "./flow-machine.js";

/** @param {Record<string, unknown>} [over] */
const state = (over = {}) => ({
  issue: "12",
  at: "publish",
  triage: 1,
  fix: 0,
  ...over,
});
const rec = (text = "merge refused: branch protection") => ({
  key: "abc:merge-refused",
  code: "merge-refused",
  text,
  part: "merge",
  at: "2026-12-10T00:00:00.000Z",
});

void test("a blocked issue's title carries 'blocked: <text>' right after the step", () => {
  assert.equal(
    title(state({ blocked: rec() })),
    "#12 · Publish · blocked: merge refused: branch protection · triage 1/2 · fix 0/3",
  );
});

void test("an issue that is not blocked keeps today's title", () => {
  assert.equal(title(state()), "#12 · Publish · triage 1/2 · fix 0/3");
});

void test("a long or multi-line text is cut to the limit, on one line, with no title separator", () => {
  const t = title(state({ blocked: rec(`a · b\n${"x".repeat(200)}`) }));
  const part = t.split(" · ")[2] ?? "";
  assert.ok(part.startsWith("blocked: a - b x"), part);
  assert.equal(part.length, "blocked: ".length + BLOCKED_TITLE_MAX);
  assert.ok(part.endsWith("…"));
  assert.equal(t.includes("\n"), false);
});

void test("a blocked title still reads back as the same step and counters", () => {
  const back = fromLegacyTitle(title(state({ fix: 2, blocked: rec("triage 9/9 · fix 9/9") })));
  assert.deepEqual(back, { issue: "12", at: "publish", triage: 1, fix: 2 });
});
