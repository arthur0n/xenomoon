// #159: the blocked record of a Publish failure is saved on and cleared from the open flow task
// through the store (writeBlocked), dropped by a move, and out of the tasks tool's reach. GAME_DIR
// is a temp dir set before the dynamic import, so the board file never touches a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-store-blocked-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { writeBlocked } = await import("./tasks-store.blocked.js");
const { blockedKey, blockedLine, sameRefusal } = await import("./flow-blocked.js");
const { makeTaskTool } = await import("../../mcp-tools/task-tool.js");

const NOW = "2026-12-10T10:00:00.000Z";
const board = path.join(scratch, ".xenomoon", "tasks.json");
const TEXT = "merge refused: the base branch policy prohibits the merge";
const record = (head = "a".repeat(40)) => ({
  key: blockedKey({ head, code: "merge-refused" }),
  code: "merge-refused",
  text: TEXT,
  part: "merge",
  at: NOW,
});
/** The flow of the one task, read again from the board file (the store's reader).
 * @returns {import("../../../lib/types.js").FlowState} */
const fileFlow = () => /** @type {import("../../../lib/types.js").FlowState} */ (store.readTasks()[0]?.flow); // prettier-ignore

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  const flow = { issue: "159", at: "publish", triage: 0, fix: 0, v: 1 };
  const task = { id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(board, JSON.stringify([task]));
});

test("blocked: saved on the open flow task and read back from the board file", () => {
  const r = writeBlocked(159, record());
  assert.ok(!("error" in r), JSON.stringify(r));
  assert.deepEqual(fileFlow().blocked, record());
  assert.equal(fileFlow().at, "publish");
  assert.equal(blockedLine(fileFlow()), `blocked: ${TEXT}`);
});

test("blocked: null clears the record, other flow fields kept", () => {
  writeBlocked(159, record());
  writeBlocked(159, null);
  assert.equal(fileFlow().blocked, undefined);
  assert.equal(fileFlow().at, "publish");
  assert.equal(blockedLine(fileFlow()), "");
});

test("blocked: an issue with no open flow task is refused, nothing written", () => {
  const before = readFileSync(board, "utf8");
  const r = writeBlocked(160, record());
  assert.match("error" in r ? r.error : "", /^#160 has no open flow task/);
  assert.equal(readFileSync(board, "utf8"), before);
});

test("blocked: sameRefusal true on the same key, false after a new head commit", () => {
  writeBlocked(159, record());
  const same = blockedKey({ head: "a".repeat(40), code: "merge-refused" });
  const moved = blockedKey({ head: "b".repeat(40), code: "merge-refused" });
  assert.equal(sameRefusal(fileFlow(), same), true);
  assert.equal(sameRefusal(fileFlow(), moved), false);
  assert.equal(sameRefusal(fileFlow(), blockedKey({ head: "a".repeat(40), code: "other" })), false);
});

test("blocked: not blocked → sameRefusal false for any key", () => {
  assert.equal(sameRefusal(fileFlow(), record().key), false);
  assert.equal(sameRefusal(undefined, record().key), false);
});

test("blocked: a move of the issue to another step drops the record", () => {
  writeBlocked(159, record());
  const r = store.applyTaskOp({ op: "flow", issue: 159, to: "ready-not-published", _by: "main" }, NOW); // prettier-ignore
  assert.equal(r.error, undefined);
  assert.equal(fileFlow().at, "ready-not-published");
  assert.equal(fileFlow().blocked, undefined);
});

test("blocked: the model's board ops cannot write the record", () => {
  const before = fileFlow();
  const op = { op: "blocked", issue: 159, record: record(), _by: "main" };
  store.applyTaskOp(/** @type {any} */ (op), NOW);
  assert.deepEqual(fileFlow(), before);
  const upd = store.applyTaskOp(/** @type {any} */ ({ op: "update", id: "t1", flow: { blocked: record() }, _by: "main" }), NOW); // prettier-ignore
  assert.match(upd.error ?? "", /flow/);
  assert.deepEqual(fileFlow(), before);
});

test("blocked: the tasks tool's op enum has no blocked op", () => {
  const t = makeTaskTool(() => {});
  const ops = /** @type {{ options?: string[] }} */ (t.inputSchema.op).options;
  assert.ok(Array.isArray(ops) && ops.includes("flow"), `op enum read: ${JSON.stringify(ops)}`);
  assert.equal(ops.includes("blocked"), false);
});

test("blocked: the board title shows it, and clearing takes it away again", () => {
  writeBlocked(159, record());
  const shown = () => store.readTasks()[0]?.title ?? "";
  assert.match(shown(), /^#159 · Publish · blocked: merge refused/);
  writeBlocked(159, null);
  assert.equal(shown(), "#159 · Publish · triage 0/2 · fix 0/3");
});
