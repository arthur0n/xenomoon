// #165: the review-comments table renders as one bold line + a flat list per comment, never a
// markdown table nor a nested list; an incomplete row says why.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EXCERPT_MAX, commentExcerpt, prCommentsText } from "./pr-comments-text.js";

/** @param {Partial<import("./types.js").CommentRow>} over @returns {import("./types.js").CommentRow} */
const row = (over = {}) => ({
  pr: 7,
  commentId: "C1",
  threadId: "T1",
  bodySha: "b".repeat(64),
  author: "review-bot",
  path: "src/a.js",
  line: 12, // prettier-ignore
  excerpt: "Use a constant here",
  onPr: "unresolved",
  inCode: "present",
  fresh: "valid: the literal repeats",
  codex: "valid: same literal twice",
  fix: "Move the literal into one constant.",
  ...over,
});

test("text: a complete and an incomplete row render as bold line + flat list, no table", () => {
  const incomplete = row({ commentId: "C2", line: null, onPr: "unresolved, outdated", codex: "none", incomplete: "Codex run failed (exit 1)" }); // prettier-ignore
  const md = prCommentsText({ at: "2026-12-13T10:00:00Z", prs: [{ pr: 7, head: "a".repeat(40) }], rows: [row(), incomplete] }); // prettier-ignore
  const blocks = md.split("\n\n");
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0]?.split("\n"), [
    "**PR #7 · src/a.js:12 · review-bot** — Use a constant here",
    "- on PR: unresolved",
    "- in code: present",
    "- fresh agent: valid: the literal repeats",
    "- Codex: valid: same literal twice",
    "- fix: Move the literal into one constant.",
  ]);
  const second = blocks[1]?.split("\n") ?? [];
  assert.equal(second[0], "**PR #7 · src/a.js · review-bot** — Use a constant here");
  assert.equal(second[1], "- on PR: unresolved, outdated");
  assert.equal(second.at(-1), "- incomplete: Codex run failed (exit 1)");
  for (const l of md.split("\n")) {
    assert.doesNotMatch(l, /^\s*\|/, `a table line: ${l}`);
    assert.doesNotMatch(l, /^\s+[-*\d]/, `a nested list line: ${l}`);
  }
});

test("text: no saved table or no rows says there is nothing", () => {
  assert.match(prCommentsText(null), /^No unresolved review comments/);
  assert.match(prCommentsText({ at: "x", prs: [], rows: [] }), /^No unresolved review comments/);
});

test("text: the excerpt is one line, cut to the cap", () => {
  assert.equal(commentExcerpt("a\n\n  b\tc "), "a b c");
  const long = commentExcerpt("x".repeat(500));
  assert.equal(long.length, EXCERPT_MAX);
  assert.ok(long.endsWith("…"));
});
