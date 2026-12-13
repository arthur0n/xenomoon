// #165: the review-comments table is saved on the open flow task, read back, kept through a move,
// and an older task reads as no table. GAME_DIR is a temp dir set before the dynamic import, so the
// board file never touches a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-store-comments-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { readComments, writeComments } = await import("./tasks-store.comments.js");

const NOW = "2026-12-13T10:00:00.000Z";
const board = path.join(scratch, ".xenomoon", "tasks.json");
/** @param {string} fix @returns {import("../../../lib/types.js").CommentsRecord} */
const table = (fix = "rename it") => ({
  at: NOW,
  prs: [{ pr: 7, head: "a".repeat(40) }],
  rows: [
    { pr: 7, commentId: "C1", threadId: "T1", bodySha: "b".repeat(64), author: "bot", path: "a.js", line: 3, excerpt: "name", onPr: "unresolved", inCode: "present", fresh: "valid", codex: "valid", fix }, // prettier-ignore
  ],
});

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  const flow = { issue: "165", at: "publish", triage: 0, fix: 0, v: 1 };
  const task = { id: "t1", title: "#165 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(board, JSON.stringify([task]));
});

test("comments: an older task without the table reads as null", () => {
  assert.equal(readComments(165), null);
  assert.equal(readComments(999), null);
});

test("comments: saved on the open flow task and read back from the board file", () => {
  const r = writeComments(165, table());
  assert.ok(!("error" in r), JSON.stringify(r));
  assert.deepEqual(readComments("165"), table());
  assert.equal(store.readTasks()[0]?.flow?.at, "publish");
});

test("comments: a second run replaces the table", () => {
  writeComments(165, table("one"));
  writeComments(165, table("two"));
  assert.equal(readComments(165)?.rows[0]?.fix, "two");
});

test("comments: kept through a move of the flow", () => {
  writeComments(165, table());
  const r = store.applyTaskOp({ op: "flow", issue: 165, to: "ready-not-published", _by: "main" }, NOW); // prettier-ignore
  assert.equal(r.error, undefined);
  assert.equal(store.readTasks()[0]?.flow?.at, "ready-not-published");
  assert.deepEqual(readComments(165), table());
});

test("comments: an issue with no open flow task is refused, nothing written", () => {
  const before = readFileSync(board, "utf8");
  const r = writeComments(166, table());
  assert.match("error" in r ? r.error : "", /^#166 has no open flow task/);
  assert.equal(readFileSync(board, "utf8"), before);
});
