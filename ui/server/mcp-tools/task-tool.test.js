// node:test pattern for mcp-tools: build the tool with a captured `send`, invoke its
// handler directly (the SDK `tool()` wrapper exposes it as `.handler`), and assert on
// both the returned text and the board broadcast — no live SDK session anywhere.
// GAME_DIR is a temp dir so the board file (.xenomoon/tasks.json) never touches a real game.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-tasktool-"));
process.env.GAME_DIR = scratch;
const { makeTool, textOf, args } = await import("./task-tool-test-support.js");
const store = await import("../features/tasks/tasks-store.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

test("add: persists the task, broadcasts the board, and summarizes open items", async () => {
  const { t, sent, lastTasks } = makeTool();
  const out = await t.handler(args({ op: "add", title: "build level", _by: "main" }), {});
  assert.match(textOf(out), /1 task \(0 done\)\. OPEN: t1 build level \[pending\]/);
  assert.equal(sent.length, 1);
  const task = lastTasks()[0];
  assert.equal(task?.agent, "main");
  assert.equal(task?.owner, "agent"); // owner defaults to agent
});

test("add without _by: attributed to 'background' (the bridge's own label)", async () => {
  const { t, lastTasks } = makeTool();
  await t.handler(args({ op: "add", title: "bg job" }), {});
  assert.equal(lastTasks()[0]?.agent, "background");
});

test("update then remove: the summary tracks closing and dropping the task", async () => {
  const { t } = makeTool();
  await t.handler(args({ op: "add", title: "one", _by: "main" }), {});
  const closed = await t.handler(args({ op: "update", id: "t1", status: "done", _by: "main" }), {});
  assert.match(textOf(closed), /1 task \(1 done\)\. All closed\./);
  const removed = await t.handler(args({ op: "remove", id: "t1", _by: "main" }), {});
  assert.match(textOf(removed), /0 tasks \(0 done\)\./);
});

test("complete_open: closes only the caller's own open agent tasks", async () => {
  const { t, lastTasks } = makeTool();
  await t.handler(args({ op: "add", title: "dig tunnels", _by: "godot-dev" }), {});
  await t.handler(args({ op: "add", title: "paint sky", _by: "level-designer" }), {});
  await t.handler(
    args({ op: "add", title: "approve palette", owner: "user", _by: "godot-dev" }),
    {},
  );
  await t.handler(args({ op: "complete_open", _by: "godot-dev" }), {});
  const byTitle = new Map(lastTasks().map((task) => [task.title, task.status]));
  assert.equal(byTitle.get("dig tunnels"), "done");
  assert.equal(byTitle.get("paint sky"), "pending"); // another agent's task is untouched
  assert.equal(byTitle.get("approve palette"), "pending"); // user-owned — never auto-closed
});

test("#262 complete_open of two helpers, both background: each closes only its own id", async () => {
  const { t, lastTasks } = makeTool();
  /** @param {string} title @param {string} [id] */
  const add = (title, id) => t.handler(args({ op: "add", title, _by: "background", _agentId: id }), {}); // prettier-ignore
  await add("a1 work", "a1");
  await add("a2 work", "a2");
  await add("old work"); // a task from before #262: no id
  await t.handler(args({ op: "add", title: "main work", _by: "main", _agentId: "a1" }), {});
  const byTitle = () => new Map(lastTasks().map((task) => [task.title, task]));
  assert.equal(byTitle().get("a1 work")?.agentId, "a1");
  assert.equal(byTitle().get("main work")?.agentId, undefined); // only a helper's id is kept
  await t.handler(args({ op: "complete_open", _by: "background", _agentId: "a1" }), {});
  const after = byTitle();
  assert.equal(after.get("a1 work")?.status, "done");
  assert.equal(after.get("a2 work")?.status, "pending"); // the other helper's task stays open
  assert.equal(after.get("old work")?.status, "pending"); // no id: a helper leaves it open
  assert.equal(after.get("main work")?.status, "pending");
  // The turn-end clean-up, no helper left running, closes the one with no id; a task with a helper's
  // id waits for that helper's own end or its session's close (#270).
  const swept = store.closeStragglerTasks(new Set(), false);
  const left = new Map((swept ?? []).map((task) => [task.title, task.status]));
  assert.equal(left.get("a2 work"), "pending");
  assert.equal(left.get("old work"), "done");
  assert.equal(left.get("main work"), "pending");
});

test("#270 complete_open with nothing to close still writes the board; a helper end with no row writes nothing", async () => {
  const { t } = makeTool();
  await t.handler(args({ op: "add", title: "a1 work", _by: "background", _agentId: "a1" }), {});
  await t.handler(args({ op: "complete_open", _by: "background", _agentId: "a1" }), {});
  const file = path.join(scratch, ".xenomoon", "tasks.json");
  /** The board file's inode and change time: a write (temp file + rename) changes both. */
  const stamp = () => {
    const s = statSync(file, { bigint: true });
    return `${s.ino}:${s.mtimeNs}`;
  };
  const before = stamp();
  await t.handler(args({ op: "complete_open", _by: "background", _agentId: "a1" }), {});
  assert.notEqual(stamp(), before, "complete_open always writes, as before #270");
  const after = stamp();
  assert.equal(store.closeOpenByAgent(undefined, "a1"), null);
  assert.equal(stamp(), after, "the tracker's by-id close writes nothing when no row closes");
});

test("#262 the main agent's complete_open closes its own tasks as before, whatever _agentId", async () => {
  const { t, lastTasks } = makeTool();
  await t.handler(args({ op: "add", title: "main work", _by: "main" }), {});
  await t.handler(args({ op: "add", title: "a2 work", _by: "background", _agentId: "a2" }), {});
  await t.handler(args({ op: "complete_open", _by: "main", _agentId: "zz" }), {});
  const byTitle = new Map(lastTasks().map((task) => [task.title, task.status]));
  assert.equal(byTitle.get("main work"), "done");
  assert.equal(byTitle.get("a2 work"), "pending");
});

test("objective: pinned first in every result, survives complete_open, replaced not stacked, closed by status done", async () => {
  const { t, lastTasks } = makeTool();
  const obj = /** @param {Record<string, unknown>} extra */ (extra) =>
    t.handler(/** @type {any} */ ({ ...args({ op: "add" }), ...extra, op: "objective" }), {});
  let out = await obj({ title: "close the open issues", _by: "main" });
  assert.match(textOf(out), /^OBJECTIVE: close the open issues\n0 tasks/);
  const aim = lastTasks()[0];
  assert.equal(aim?.kind, "objective");
  assert.equal(aim?.owner, "user"); // clear of the pruner and every agent task-closer
  assert.equal(aim?.status, "in_progress");

  await t.handler(args({ op: "add", title: "fix #12", _by: "main" }), {});
  out = await t.handler(args({ op: "complete_open", _by: "main" }), {});
  assert.match(textOf(out), /^OBJECTIVE: close the open issues\n1 task \(1 done\)\. All closed\./);
  assert.equal(lastTasks().filter((x) => x.kind === "objective").length, 1);

  out = await obj({ title: "close the open issues in worker/", _by: "main" });
  assert.equal(lastTasks().filter((x) => x.kind === "objective").length, 1); // replaced, same slot
  assert.match(textOf(out), /^OBJECTIVE: close the open issues in worker\//);

  out = await obj({ status: "done", _by: "main" });
  assert.doesNotMatch(textOf(out), /^OBJECTIVE/);
  assert.equal(lastTasks().find((x) => x.kind === "objective")?.status, "done");
});

/** op "objective" with extra input (a tag), through the handler. @param {ReturnType<typeof makeTool>["t"]} t @param {Record<string, unknown>} extra */
const objective = (t, extra) =>
  t.handler(
    /** @type {any} */ ({ ...args({ op: "add" }), _by: "main", ...extra, op: "objective" }),
    {},
  );
const TAG = { shape: "parallel", limit: 3, issues: [84, 85, 86] };

test("objective tag: stored on the objective, issues in the request's order with no marks", async () => {
  const { t, lastTasks } = makeTool();
  await objective(t, { title: "close #84 #85 #86", tag: TAG });
  const aim = lastTasks().find((x) => x.kind === "objective");
  assert.deepEqual(aim?.tag, {
    shape: "parallel",
    limit: 3,
    issues: [{ issue: 84 }, { issue: 85 }, { issue: 86 }],
  });
});

test("objective tag: each bad field is refused by name with an example, and nothing is written", async () => {
  const { t, lastTasks } = makeTool();
  await objective(t, { title: "close them", tag: TAG });
  const before = JSON.stringify(lastTasks());
  /** @type {Array<[Record<string, unknown>, RegExp]>} */
  const bad = [
    [{ ...TAG, shape: "both" }, /tag\.shape/],
    [{ ...TAG, limit: 0 }, /tag\.limit/],
    [{ ...TAG, limit: 1.5 }, /tag\.limit/],
    [{ ...TAG, issues: [] }, /tag\.issues/],
    [{ ...TAG, issues: [84, 84] }, /tag\.issues lists an issue twice/],
    [{ ...TAG, issues: [84, -2] }, /tag\.issues/],
  ];
  for (const [tag, field] of bad) {
    const out = textOf(await objective(t, { title: "other words", tag }));
    assert.match(out, /^op "objective" refused: /);
    assert.match(out, field);
    assert.match(
      out,
      /Example: \{op:"objective", tag:\{shape:"parallel", limit:3, issues:\[84, 85, 86\]\}\}/,
    );
    assert.equal(JSON.stringify(lastTasks()), before); // board unchanged, title included
  }
});

test("objective tag: a call without a tag keeps it; a new tag replaces it (marks reset); done closes", async () => {
  const { t, lastTasks } = makeTool();
  await objective(t, { title: "close them", tag: TAG });
  await objective(t, { title: "close them, worker/ first" });
  const aim = () => lastTasks().find((x) => x.kind === "objective");
  assert.equal(aim()?.tag?.shape, "parallel");
  assert.equal(aim()?.title, "close them, worker/ first");
  await objective(t, { tag: { shape: "serial", limit: 1, issues: [86, 84] } });
  assert.deepEqual(aim()?.tag, {
    shape: "serial",
    limit: 1,
    issues: [{ issue: 86 }, { issue: 84 }],
  });
  await objective(t, { status: "done" });
  assert.equal(aim()?.status, "done");
  assert.equal(lastTasks().filter((x) => x.kind === "objective").length, 1);
});

test("objective tag: a tag with no title and no open objective is refused, nothing written", async () => {
  const { t, lastTasks } = makeTool();
  const out = textOf(await objective(t, { tag: TAG }));
  assert.match(out, /^op "objective" refused: a tag needs a title, and there is no open objective/);
  assert.match(out, /Nothing was written/);
  assert.deepEqual(lastTasks(), []); // the board stays empty
  assert.equal(existsSync(path.join(scratch, ".xenomoon", "tasks.json")), false); // no write
});

test("objective without a tag: no tag field, exactly as before", async () => {
  const { t, lastTasks } = makeTool();
  await objective(t, { title: "close the open issues" });
  assert.equal("tag" in (lastTasks()[0] ?? {}), false);
});
