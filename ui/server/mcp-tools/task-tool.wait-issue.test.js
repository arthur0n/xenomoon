// #153 through the tasks tool: op "flow" to waiting-issue takes `waitsFor`, opens no card, and the
// write that lands the other issue names the issues that go on. GAME_DIR is a temp dir.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-tasktool-wait-issue-"));
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { title } = await import("../features/tasks/flow-machine.js");
const { makeTool, textOf, args } = await import("./task-tool-test-support.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** An open flow task of a flow from before FLOW_VERSION. @param {string} id @param {object} f */
function flowTask(id, f) {
  const state = /** @type {import("../../lib/types.js").FlowState} */ ({ triage: 0, fix: 0, ...f });
  return { id, title: title(state), owner: "agent", status: "in_progress", kind: "flow", flow: state, created: "" }; // prettier-ignore
}
/** @param {object[]} list */
function seedBoard(list) {
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify(list));
}

test("wait-issue tool: the schema takes waiting-issue in `to` and a `waitsFor`", () => {
  const shape = makeTool().t.inputSchema;
  assert.ok(shape.to.safeParse("waiting-issue").success);
  assert.ok(shape.waitsFor.safeParse(84).success);
  assert.ok(shape.waitsFor.safeParse("84").success);
});

test("wait-issue tool: the move opens no card and nobody is asked", async () => {
  seedBoard([flowTask("t1", { issue: "85", at: "build" }), flowTask("t2", { issue: "84", at: "build" })]); // prettier-ignore
  const { t } = makeTool();
  const out = textOf(await t.handler(args({ op: "flow", issue: 84, to: "waiting-issue", waitsFor: 85, _by: "main" }), {})); // prettier-ignore
  assert.match(out, /^#84 is at Waiting issue #85 \(from Build\)/);
  assert.doesNotMatch(out, /Card t\d+ is open/);
  const board = store.readTasks();
  assert.equal(board.length, 2, "no card task");
  assert.equal(board.filter((x) => x.kind === "question").length, 0);
  assert.equal(store.openWaitCard(board, "84"), undefined);
});

test("wait-issue tool: the answer of the move that lands the other issue names who goes on; one write", async () => {
  seedBoard([
    flowTask("t1", { issue: "85", at: "proof" }),
    flowTask("t2", { issue: "84", at: "waiting-issue", from: "review", waitsFor: "85" }),
  ]);
  const { t, lastTasks } = makeTool();
  const out = textOf(await t.handler(args({ op: "flow", issue: 85, to: "done", _by: "main" }), {}));
  assert.match(out, /#85 is Done; its flow task is closed\.\n#84 goes on at Review\./);
  const s84 = store.readTasks().find((x) => x.flow?.issue === "84")?.flow;
  assert.equal(s84?.at, "review");
  assert.deepEqual(lastTasks(), store.readTasks(), "the board sent is the board written");
});

test("wait-issue store: removing the awaited issue's flow task releases its waiter to `from`, counters, Design and attack untouched", () => {
  const design = { approved: true };
  const attack = { done: true };
  const waiter = { issue: "84", at: "waiting-issue", from: "review", waitsFor: "85", triage: 1, fix: 2, prFix: 0, v: 2, design, attack }; // prettier-ignore
  seedBoard([flowTask("t1", { issue: "85", at: "build" }), flowTask("t2", waiter)]);
  const r = store.applyTaskOp({ op: "remove", id: "t1" }, "2026-12-11T00:00:00.000Z", { by: "owner" }); // prettier-ignore
  assert.equal(r.error, undefined);
  assert.match(r.info ?? "", /#84 goes on at Review\./);
  const board = store.readTasks();
  assert.equal(board.length, 1);
  const s84 = board.find((x) => x.flow?.issue === "84")?.flow;
  const { waitsFor: _w, from: _f, ...kept } = waiter;
  assert.deepEqual(s84, { ...kept, at: "review" });
});
