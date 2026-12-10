// What the flow line tells the orchestrator at Publish (#159): call the publish tool; a blocked
// issue is told once and left alone. Other steps keep their line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { flowLine } from "./flow-task.js";
import { PUBLISH_CALL } from "./flow-task.publish.js";

/** @param {Record<string, unknown>} [over] */
const state = (over = {}) => ({ issue: "12", at: "publish", triage: 1, fix: 0, ...over });
const blocked = {
  key: "abc:merge-refused",
  code: "merge-refused",
  text: "merge refused: branch protection.",
  part: "merge",
  at: "2026-12-10T00:00:00.000Z",
};
const BLOCKED_LINE =
  "Blocked at merge: merge refused: branch protection. Tell the owner once. Do not retry, do not move it, do not open a card. It is tried again when a new commit lands or the owner says retry.";

void test("at Publish, not blocked: the line names the publish tool and forbids typing its parts", () => {
  const line = flowLine(state(), false, false);
  assert.ok(line.includes(PUBLISH_CALL), line);
  assert.equal(
    PUBLISH_CALL,
    "Call the publish tool (mcp__ui__publish) with this issue; do not type the push, the pull request, the review or the merge.",
  );
});

void test("a blocked issue: the line says where and why, once, and no longer says call the tool", () => {
  const line = flowLine(state({ blocked }), false, false);
  assert.ok(line.includes(BLOCKED_LINE), line);
  assert.equal(line.includes(PUBLISH_CALL), false);
});

void test("another step keeps its line: no publish or blocked sentence", () => {
  const line = flowLine(state({ at: "review" }), false, false);
  assert.equal(line.includes("mcp__ui__publish"), false);
  assert.equal(line.includes("Blocked at"), false);
});
