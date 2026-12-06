// The objective tag's marks (issue #129 R1b): op "flow" reaching Done marks the issue "done",
// the owner removing its open flow task marks it "dropped", both in the same write, and the
// marks survive the pruner. GAME_DIR is a temp dir, so the board file never touches a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-tasktool-objective-"));
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { makeTool, textOf, args } = await import("./task-tool-test-support.js");

/** @typedef {import("../../lib/types.js").Task} Task */

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const TAG = { shape: "parallel", limit: 3, issues: [{ issue: 84 }, { issue: 85 }] };

/** An open objective with `tag` (none when undefined). @param {object | undefined} tag @param {string} [status] */
const aimTask = (tag, status = "in_progress") => ({
  id: "t1",
  kind: "objective",
  owner: "user",
  status,
  title: "close #84 #85",
  created: "now",
  ...(tag ? { tag } : {}),
});

/** An open flow task of `issue` at Proof (no version mark, so Done needs no Design record).
 * @param {string} id @param {number} issue */
const proofFlow = (id, issue) => ({
  id,
  kind: "flow",
  owner: "agent",
  status: "in_progress",
  title: `#${issue} · Proof · triage 0/2 · fix 0/3`,
  flow: { issue: String(issue), at: "proof", triage: 0, fix: 0 },
  created: "now",
});

/** Write a board by hand. @param {object[]} list */
function seedBoard(list) {
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify(list));
}

/** The objective task on the board. @param {Task[]} list */
const aimOf = (list) => list.find((t) => t.kind === "objective");

test("mark done: op flow reaching Done on a listed issue marks it on the objective, in the same write", async () => {
  seedBoard([aimTask(TAG), proofFlow("t2", 84)]);
  const { t, lastTasks } = makeTool();
  const out = await t.handler(args({ op: "flow", issue: 84, to: "done", _by: "main" }), {});
  assert.match(textOf(out), /#84 is Done; its flow task is closed\./);
  assert.deepEqual(aimOf(lastTasks())?.tag?.issues, [{ issue: 84, mark: "done" }, { issue: 85 }]);
  assert.deepEqual(store.readTasks(), lastTasks()); // one write carries the close and the mark
});

test("mark done: an issue not in the tag, an objective with no tag, or no open objective changes nothing else", () => {
  /** @type {Array<[object[], number]>} */
  const boards = [
    [[aimTask(TAG), proofFlow("t2", 9)], 9],
    [[aimTask(undefined), proofFlow("t2", 9)], 9],
    [[aimTask(TAG, "done"), proofFlow("t2", 84)], 84],
    [[proofFlow("t2", 84)], 84],
  ];
  for (const [board, issue] of boards) {
    seedBoard(board);
    const res = store.applyTaskOp({ op: "flow", issue, to: "done", _by: "main" }, "now");
    assert.equal(res.error, undefined);
    const after = store.readTasks();
    assert.equal(after.find((x) => x.id === "t2")?.status, "done");
    assert.deepEqual(aimOf(after), aimOf(/** @type {Task[]} */ (board)));
  }
});

test("mark dropped: the owner removing an open listed flow task marks it, in the same write", () => {
  seedBoard([aimTask(TAG), proofFlow("t2", 85)]);
  const list = store.applyOp({ op: "remove", id: "t2" }, "now", { by: "owner" });
  assert.deepEqual(aimOf(list)?.tag?.issues, [{ issue: 84 }, { issue: 85, mark: "dropped" }]);
  assert.deepEqual(store.readTasks(), list);
  assert.equal(list.length, 1);
});

test("mark dropped: a refused remove and the removal of a DONE flow task leave the tag as it was", () => {
  seedBoard([aimTask(TAG), proofFlow("t2", 85)]);
  const before = JSON.stringify(store.readTasks());
  const res = store.applyTaskOp({ op: "remove", id: "t2" }, "now"); // not the owner
  assert.match(res.error ?? "", /op "remove" refused: t2 is an open flow task/);
  assert.equal(JSON.stringify(store.readTasks()), before);
  store.applyTaskOp({ op: "flow", issue: 85, to: "done", _by: "main" }, "now");
  store.applyOp({ op: "remove", id: "t2" }, "now", { by: "owner" });
  assert.deepEqual(aimOf(store.readTasks())?.tag?.issues, [
    { issue: 84 },
    { issue: 85, mark: "done" },
  ]);
});

test("marks survive pruneDoneTasks: the done flow task goes, the objective keeps its marks", () => {
  seedBoard([aimTask(TAG), proofFlow("t2", 84), proofFlow("t3", 85)]);
  store.applyTaskOp({ op: "flow", issue: 84, to: "done", _by: "main" }, "now");
  store.applyOp({ op: "remove", id: "t3" }, "now", { by: "owner" });
  const pruned = store.pruneDoneTasks();
  assert.deepEqual(
    pruned?.map((x) => x.id),
    ["t1"],
  );
  assert.deepEqual(aimOf(store.readTasks())?.tag?.issues, [
    { issue: 84, mark: "done" },
    { issue: 85, mark: "dropped" },
  ]);
});

test("tag: an issue number canonicalIssue cannot read back (1e21) is refused, nothing written", () => {
  const tag = { shape: "parallel", limit: 3, issues: [1e21] };
  const res = store.applyTaskOp({ op: "objective", title: "close it", tag, _by: "main" }, "now");
  assert.match(res.error ?? "", /^op "objective" refused: tag\.issues must hold issue numbers/);
  assert.equal(existsSync(path.join(scratch, ".xenomoon", "tasks.json")), false);
});
