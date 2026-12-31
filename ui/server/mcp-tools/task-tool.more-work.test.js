// #244 through the board tool: the more-work line after a move into Direction, none while the
// owner paused the work, and the new tag of op "objective" leaves out issues marked done or dropped.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-tasktool-morework-");
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { forgetAsked } = await import("../features/tasks/more-work.js");
const { makeTool, textOf, args } = await import("./task-tool-test-support.js");

const dir = path.join(scratch, ".xenomoon");

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  forgetAsked();
});

/** Op "flow" of issue 84 to Direction through the tool, by the main agent: its whole reply. */
const toDirection = async () =>
  textOf(
    await makeTool().t.handler(args({ op: "flow", issue: 84, to: "direction", _by: "main" }), {}),
  );

/** Op "next" of issue 84 through the tool by `by`: its whole reply. @param {string} [by] */
const next = async (by = "main") =>
  textOf(await makeTool().t.handler(args({ op: "next", issue: 84, _by: by }), {}));

test("a move into Direction with room gives the more-work line", async () => {
  assert.match(await toDirection(), /\nMORE WORK: 2 of 3 places are free/);
});

test("a helper's call gets no more-work line and does not use up the day's question", async () => {
  await toDirection();
  forgetAsked();
  assert.doesNotMatch(await next("background"), /MORE WORK/);
  // Pair: the main agent's call after it is still asked.
  assert.match(await next(), /\nMORE WORK:/);
});

test("no more-work line while the owner paused the work", async () => {
  const at = { id: "f84", kind: "flow", owner: "agent", status: "in_progress", title: "#84 · direction", flow: { issue: "84", at: "direction", triage: 0, fix: 0 }, created: "now" }; // prettier-ignore
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([at]));
  writeFileSync(path.join(dir, "pause.json"), JSON.stringify({ since: "2026-12-24T10:00:00Z" }));
  assert.doesNotMatch(await next(), /MORE WORK/);
  // Pair: the same read with the pause gone.
  rmSync(path.join(dir, "pause.json"));
  assert.match(await next(), /MORE WORK/);
});

test("#319: a bug's move into Direction gives no more-work line while a bug waits for its form", async () => {
  /** @param {number} issue @param {string} at @param {boolean} bug */
  const at = (issue, at, bug) => ({ id: `f${issue}`, kind: "flow", owner: "agent", status: "in_progress", title: `#${issue} · ${at}`, flow: { issue: String(issue), at, triage: 0, fix: 0, ...(bug ? { route: "bug", request: "two bugs" } : {}) }, created: "now" }); // prettier-ignore
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([at(84, "direction", true), at(85, "triage", true)])); // prettier-ignore
  assert.doesNotMatch(await next(), /MORE WORK/);
  // Pair: the same board with no bug route gives the line.
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([at(84, "direction", false), at(85, "triage", false)])); // prettier-ignore
  assert.match(await next(), /\nMORE WORK:/);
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
