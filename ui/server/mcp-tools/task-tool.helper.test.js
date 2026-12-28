// The tasks tool's answer to a helper agent (#250): one line after add, update, remove and
// complete_open; the full board for the main agent, a call with no caller label, and every other
// op. GAME_DIR is a temp dir, so the board file never touches a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-tasktool-helper-");
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { makeTool, textOf, args } = await import("./task-tool-test-support.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** The tool and a caller that returns the answer's text. */
function setup() {
  const { t } = makeTool();
  /** @param {Parameters<typeof args>[0] & { tasks?: { title: string, issue?: number, owner?: "user" }[], tag?: { shape: string, limit: number, issues: number[] } }} input */
  const call = async (input) => textOf(await t.handler(args(input), {}));
  return call;
}

/** A board like a real one: two flow issues under a tagged objective and a main task.
 * @param {ReturnType<typeof setup>} call */
async function board(call) {
  await call({ op: "flow", issue: 84, _by: "main" });
  await call({ op: "flow", issue: 85, _by: "main" });
  await call({
    op: "objective",
    title: "close the queue",
    tag: { shape: "parallel", limit: 2, issues: [84, 85] },
    _by: "main",
  });
  await call({ op: "add", title: "read the contract", _by: "main" });
}

/** @param {string} text */
const oneLine = (text) => {
  assert.doesNotMatch(text, /\n/, `not one line: ${text}`);
};

test("helper add: one line with the new numbers and titles, no board", async () => {
  const call = setup();
  await board(call);
  const out = await call({
    op: "add",
    tasks: [{ title: "Read the brief" }, { title: "Run the tests" }],
    _by: "background",
  });
  oneLine(out);
  assert.match(out, /t5 "Read the brief" \[pending\]/);
  assert.match(out, /t6 "Run the tests" \[pending\]/);
  assert.doesNotMatch(out, /OBJECTIVE|OPEN:|read the contract/);
});

test("helper update and remove: one line naming the task and its state", async () => {
  const call = setup();
  await board(call);
  await call({ op: "add", title: "Write the code", _by: "dev" });
  const upd = await call({ op: "update", id: "t5", status: "done", _by: "dev" });
  oneLine(upd);
  assert.match(upd, /t5 "Write the code" \[done\]/);
  const rem = await call({ op: "remove", id: "t5", _by: "dev" });
  oneLine(rem);
  assert.match(rem, /Removed t5 "Write the code"/);
  assert.doesNotMatch(upd + rem, /OBJECTIVE|OPEN:/);
});

test("helper complete_open: one line naming what it closed, and what is still open", async () => {
  const call = setup();
  await board(call);
  await call({ op: "add", title: "scratch", _by: "dev" });
  const closed = await call({ op: "complete_open", _by: "dev" });
  oneLine(closed);
  assert.equal(closed, 'Closed t5 "scratch" [done].');
  await call({ op: "flow", issue: 86, _by: "dev" }); // a flow task: complete_open leaves it open
  const which = await call({ op: "complete_open", _by: "dev" });
  oneLine(which);
  assert.match(which, /^You had no open task to close\. Still open: t6 "#86 · Screening[^"]*" \[in_progress\]\.$/); // prettier-ignore
  assert.doesNotMatch(which, /OBJECTIVE|t5 read/);
});

test("#262 two helpers, both background: the answer names only the caller's own tasks", async () => {
  const call = setup();
  await board(call);
  await call({ op: "add", tasks: [{ title: "a1 one" }, { title: "a1 two" }], _by: "background", _agentId: "a1" }); // prettier-ignore
  await call({ op: "add", title: "a2 one", _by: "background", _agentId: "a2" });
  await call({ op: "add", title: "old one", _by: "background" }); // no id, from before #262
  const a1 = await call({ op: "complete_open", _by: "background", _agentId: "a1" });
  oneLine(a1);
  assert.equal(a1, 'Closed t5 "a1 one" [done], t6 "a1 two" [done].');
  const again = await call({ op: "complete_open", _by: "background", _agentId: "a1" });
  assert.equal(again, "You had no open task to close.");
  const open = store
    .readTasks()
    .filter((t) => t.status !== "done")
    .map((t) => t.title);
  assert.ok(open.includes("a2 one") && open.includes("old one"), open.join(", "));
});

test("#305 agent tasks keep their issue; a batch item with none takes the top-level one; no #N: on agent titles", async () => {
  const call = setup();
  await board(call);
  await call({ op: "add", title: "solo", issue: 84, _by: "background", _agentId: "a1" });
  await call({
    op: "add",
    issue: "#85",
    tasks: [{ title: "own", issue: 84 }, { title: "from top" }, { title: "todo", owner: "user" }],
    _by: "background",
    _agentId: "a1",
  });
  await call({ op: "add", title: "loose", _by: "background" });
  const added = store.readTasks().slice(4);
  assert.deepEqual(
    added.map((t) => [t.title, t.issue]),
    [
      ["solo", 84],
      ["own", 84],
      ["from top", 85],
      ["#85: todo", 85],
      ["loose", undefined],
    ],
  );
});

test("helper: a wrong number says so and how to get the numbers back", async () => {
  const call = setup();
  await board(call);
  for (const op of /** @type {const} */ (["update", "remove"])) {
    const out = await call({ op, id: "t99", status: "done", _by: "background" });
    oneLine(out);
    assert.match(out, /No task t99 on the board; nothing changed/);
    assert.match(out, /\{op:"next", issue:<your issue>\}/);
  }
});

test("helper: a refusal is its text alone, no board", async () => {
  const call = setup();
  await board(call);
  const out = await call({ op: "update", id: "t1", status: "done", _by: "dev" });
  oneLine(out);
  assert.match(out, /^op "update" refused: t1 is an open flow task/);
});

test("main, no label, and every other op keep the full board, as before", async () => {
  const call = setup();
  await board(call);
  /** @type {Parameters<typeof args>[0][]} */
  const inputs = [
    { op: "add", title: "one", _by: "main" },
    { op: "update", id: "t5", status: "in_progress", _by: "main" },
    { op: "add", title: "two" },
    { op: "update", id: "t6", status: "done" },
    { op: "remove", id: "t6", _by: "main" },
    { op: "complete_open", _by: "main" },
    { op: "complete_open" },
  ];
  // The old answer of these calls is the board summary alone, letter for letter.
  for (const input of inputs)
    assert.equal(await call(input), store.summarize(store.readTasks()), input.op);
  const flow = await call({ op: "flow", issue: 84, to: "triage", _by: "dev" });
  assert.match(flow, /OBJECTIVE: close the queue/);
  const next = await call({ op: "next", issue: 84, _by: "dev" });
  assert.match(next, /OBJECTIVE: close the queue[\s\S]*OPEN: t1/);
  const obj = await call({ op: "objective", title: "close the queue now", _by: "dev" });
  assert.match(obj, /OPEN: t1/);
});

test("next with no issue and no tagged objective: the board is under the refusal line", async () => {
  const call = setup();
  await call({ op: "add", title: "Read the brief", _by: "dev" });
  const out = await call({ op: "next", _by: "dev" });
  assert.match(out, /^op "next" refused: [^\n]*\n1 task \(0 done\)\. OPEN: t1 Read the brief/);
});

test("pause and continue keep the board; while paused the pause line is added to a short answer", async () => {
  const call = setup();
  await board(call);
  const paused = await call({ op: "pause", _by: "main" });
  assert.match(paused, /OPEN: t1/);
  const out = await call({ op: "add", title: "Read the brief", _by: "background" });
  const lines = out.split("\n");
  assert.equal(lines.length, 2, out);
  assert.match(lines[0] ?? "", /Only the owner's "continue" ends it/); // the pause line
  assert.match(out, /t5 "Read the brief" \[pending\]/);
  assert.doesNotMatch(out, /OBJECTIVE|OPEN:/);
  const cont = await call({ op: "continue", _by: "main" });
  assert.match(cont, /OPEN: t1/);
});
