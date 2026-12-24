// #244 through the board tool: the more-work line after a move into Direction, none while the
// owner paused the work, and the new tag of op "objective" leaves out issues marked done or dropped.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-tasktool-morework-"));
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { forgetAsked } = await import("../features/tasks/more-work.js");
const { makeTool, textOf, args } = await import("./task-tool-test-support.js");

const dir = path.join(scratch, ".xenomoon");

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  forgetAsked();
});

/** Op "flow" of issue 84 to Direction through the tool: its whole reply. */
const toDirection = async () =>
  textOf(await makeTool().t.handler(args({ op: "flow", issue: 84, to: "direction" }), {}));

test("a move into Direction with room gives the more-work line", async () => {
  assert.match(await toDirection(), /\nMORE WORK: 2 of 3 places are free/);
});

test("no more-work line while the owner paused the work", async () => {
  const at = { id: "f84", kind: "flow", owner: "agent", status: "in_progress", title: "#84 · direction", flow: { issue: "84", at: "direction", triage: 0, fix: 0 }, created: "now" }; // prettier-ignore
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([at]));
  writeFileSync(path.join(dir, "pause.json"), JSON.stringify({ since: "2026-12-24T10:00:00Z" }));
  const next = async () => textOf(await makeTool().t.handler(args({ op: "next", issue: 84 }), {}));
  assert.doesNotMatch(await next(), /MORE WORK/);
  // Pair: the same read with the pause gone.
  rmSync(path.join(dir, "pause.json"));
  assert.match(await next(), /MORE WORK/);
});

test("op objective: a new tag leaves out the issues the open tag marked done or dropped", () => {
  const issues = [{ issue: 1, mark: "done" }, { issue: 2, mark: "dropped" }, { issue: 3 }];
  mkdirSync(dir, { recursive: true });
  const aim = { id: "t1", kind: "objective", owner: "user", status: "in_progress", title: "set", created: "now", tag: { shape: "parallel", limit: 3, issues } }; // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([aim]));
  const tag = { shape: "parallel", limit: 3, issues: [1, 2, 3, 4] };
  const { error } = store.applyTaskOp({ op: "objective", tag }, "now");
  assert.equal(error, undefined);
  const saved = store.readTasks().find((t) => t.kind === "objective")?.tag;
  assert.deepEqual(saved?.issues, [{ issue: 3 }, { issue: 4 }]);
});
