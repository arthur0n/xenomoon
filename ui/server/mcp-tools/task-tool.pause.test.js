// The owner's pause (#159 row 10) through the tasks tool: ops "pause" / "continue" write and
// remove `<project>/.xenomoon/pause.json`, and while it is there op "flow" starts and moves
// nothing (a slice tick still goes). GAME_DIR is a temp dir, so no real project is touched.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-taskpause-"));
process.env.GAME_DIR = scratch;
const { makeTool, textOf, args, inBuild } = await import("./task-tool-test-support.js");
const store = await import("../features/tasks/tasks-store.js");
const { REFUSAL } = await import("../features/tasks/flow-task.js");
const { startExternalRun } = await import("../core/external-runs.js");
const { makeTaskTool } = await import("./task-tool.js");
const { trackSession, untrackSession } = await import("../core/registry.js");

const { t } = makeTool();
/** One tool call. @param {Parameters<typeof args>[0]} input */
const call = async (input) => textOf(await t.handler(args(input), {}));
const dir = path.join(scratch, ".xenomoon");
const pauseFile = path.join(dir, "pause.json");
const tasksFile = () => readFileSync(path.join(dir, "tasks.json"), "utf8");
const PAUSED_FLOW =
  /^op "flow" refused: the owner's pause is on since \S+, and only the owner's "continue" ends it\. Do not park the issue, open a card or retry/;

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("pause writes pause.json with since and by owner, and answers one plain line", async () => {
  const out = await call({ op: "pause" });
  const file = /** @type {{ since: string, by: string }} */ (
    parseJSON(readFileSync(pauseFile, "utf8"))
  );
  assert.equal(file.by, "owner");
  assert.ok(!Number.isNaN(Date.parse(file.since)), file.since);
  assert.equal(
    out.split("\n")[0],
    `Idle since ${file.since}, safe to install. Running agents finish their piece; start nothing new; write nothing on the board. Only the owner's "continue" ends it.`,
  );
  assert.equal((out.match(/idle since/gi) ?? []).length, 1, out);
});

test("pause while 2 agents run besides the caller's turn answers 'Pausing since <time>: 2 agents still running'", async () => {
  // The caller's own turn is one of the running pieces: 3 live runs leave 2 others (#168).
  const ends = [startExternalRun("kimi"), startExternalRun("hermes"), startExternalRun("kimi")];
  try {
    const out = await call({ op: "pause" });
    assert.match(out, /^Pausing since \S+: 2 agents still running\./);
    assert.doesNotMatch(out, /paused/i);
  } finally {
    for (const end of ends) end();
  }
});

test("a board read under the pause while 1 agent runs says 'Pausing since <time>: 1 agent still running' once, never 'paused'", async () => {
  await call({ op: "pause" });
  const ends = [startExternalRun("kimi"), startExternalRun("hermes")];
  try {
    const out = await call({ op: "add", title: "own work" });
    assert.equal((out.match(/^Pausing since \S+: 1 agent still running\./gm) ?? []).length, 1, out);
    assert.doesNotMatch(out, /paused/i);
  } finally {
    for (const end of ends) end();
  }
});

test("pause twice keeps the first since", async () => {
  await call({ op: "pause" });
  const first = readFileSync(pauseFile, "utf8");
  await new Promise((r) => setTimeout(r, 5));
  await call({ op: "pause" });
  assert.equal(readFileSync(pauseFile, "utf8"), first);
});

test("continue removes the file and says the pause ended", async () => {
  await call({ op: "pause" });
  const out = await call({ op: "continue" });
  assert.equal(existsSync(pauseFile), false);
  assert.match(out, /^Pause ended\./);
  assert.doesNotMatch(out, /pausing since|idle since/i);
});

test("pause and continue create no card or task and leave the board file byte-identical", async () => {
  await call({ op: "add", title: "own work" });
  await call({ op: "flow", issue: 84 });
  const before = tasksFile();
  await call({ op: "pause" });
  assert.equal(tasksFile(), before);
  await call({ op: "continue" });
  assert.equal(tasksFile(), before);
  assert.equal(store.readTasks().length, 2);
});

test("under the pause a move is refused with the one line and the board file is byte-identical", async () => {
  await call({ op: "flow", issue: 84 });
  await call({ op: "pause" });
  const before = tasksFile();
  const out = await call({ op: "flow", issue: 84, to: "triage" });
  assert.match(out, REFUSAL);
  assert.match(out, PAUSED_FLOW);
  assert.equal((out.match(/pause is on since|pausing since|idle since/gi) ?? []).length, 1, out);
  assert.equal(tasksFile(), before);
});

test("under the pause a Screening start is refused and no flow task is made", async () => {
  await call({ op: "pause" });
  const out = await call({ op: "flow", issue: 85 });
  assert.match(out, PAUSED_FLOW);
  assert.equal(store.readTasks().length, 0);
  assert.equal(existsSync(path.join(dir, "tasks.json")), false);
});

test("under the pause a slice tick of a running build is allowed and marks the slice", async () => {
  await inBuild(call, 84);
  await call({ op: "pause" });
  const out = await call({ op: "flow", issue: 84, slice: 1 });
  assert.doesNotMatch(out, REFUSAL, out);
  assert.match(out, /slice 1 finished/);
  const slices = store.readTasks().find((x) => x.kind === "flow")?.flow?.design?.slices ?? [];
  assert.deepEqual(
    slices.map((s) => s.done),
    [true, false],
  );
  // A move of the same issue is still refused.
  assert.match(await call({ op: "flow", issue: 84, to: "review" }), PAUSED_FLOW);
});

test("next keeps working and names the pause state once", async () => {
  await call({ op: "flow", issue: 84 });
  await call({ op: "pause" });
  const out = await call({ op: "next", issue: 84 });
  assert.doesNotMatch(out, REFUSAL, out);
  assert.match(out, /^#84 is at Screening/);
  assert.equal((out.match(/idle since/gi) ?? []).length, 1, out);
});

test("after continue the same move goes", async () => {
  await call({ op: "flow", issue: 84 });
  await call({ op: "pause" });
  assert.match(await call({ op: "flow", issue: 84, to: "triage" }), PAUSED_FLOW);
  await call({ op: "continue" });
  const out = await call({ op: "flow", issue: 84, to: "triage" });
  assert.doesNotMatch(out, REFUSAL, out);
  assert.equal(store.readTasks()[0]?.flow?.at, "triage");
});

test("sync hold and pause together: the pause line wins (it also refuses Screening)", async () => {
  await call({ op: "flow", issue: 84 });
  writeFileSync(path.join(dir, "sync-hold.json"), JSON.stringify({ entries: [] }));
  await call({ op: "pause" });
  const moved = await call({ op: "flow", issue: 84, to: "triage" });
  assert.match(moved, PAUSED_FLOW);
  assert.doesNotMatch(moved, /sync hold/);
  assert.match(await call({ op: "flow", issue: 85 }), PAUSED_FLOW);
  // Pair: the pause ended, the sync hold speaks again.
  await call({ op: "continue" });
  assert.match(await call({ op: "flow", issue: 84, to: "triage" }), /sync hold/);
});

test("an unreadable pause file still pauses (fails closed)", async () => {
  await call({ op: "flow", issue: 84 });
  writeFileSync(pauseFile, "{ not json");
  assert.match(
    await call({ op: "flow", issue: 84, to: "triage" }),
    /pause is on since an unknown time/,
  );
});

test("op continue from inside a session pushes no continue turn to that session; another live one gets it", async () => {
  /** @param {string} key */
  const live = (key) => {
    /** @type {unknown[]} */
    const pushed = [];
    const idle = { busy: { value: false }, runningAgents: 0 };
    const ls = {
      ...idle,
      key,
      done: false,
      inbox: { push: (/** @type {unknown} */ m) => pushed.push(m) },
    };
    trackSession(/** @type {any} */ (ls));
    return { ls, pushed };
  };
  const own = live("own");
  const other = live("other");
  try {
    const tool = makeTaskTool(() => {}, "own");
    await tool.handler(args({ op: "pause" }), {});
    assert.match(textOf(await tool.handler(args({ op: "continue" }), {})), /^Pause ended\./);
    assert.deepEqual([own.pushed.length, other.pushed.length], [0, 1]);
    assert.equal(existsSync(path.join(dir, "continue-note.json")), false);
  } finally {
    untrackSession(/** @type {any} */ (own.ls));
    untrackSession(/** @type {any} */ (other.ls));
  }
});
