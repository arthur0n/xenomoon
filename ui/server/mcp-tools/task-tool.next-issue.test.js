// #331 slice 1: a change to CLAUDE.md, .gitignore or library entries waits on the board as one row
// and joins the next issue. The tool is called through its handler; the board is a temp folder.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-nextissue-");
process.env.GAME_DIR = scratch;
const { makeTool, textOf, args } = await import("./task-tool-test-support.js");
const { recordDefaultStop } = await import("./design-tool-test-support.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  recordDefaultStop(); // a move into Contract needs the issue's stop (#278)
});

const CHANGE = "CLAUDE.md — add the test command";

/** The tool and a caller of it that gives the answer's text. */
function setup() {
  const tool = makeTool();
  /** @param {Parameters<typeof args>[0]} input */
  const call = async (input) => textOf(await tool.t.handler(args(input), {}));
  return { ...tool, call };
}

test("add with nextIssue files one row owned by no agent or chat; complete_open leaves it", async () => {
  const { call, lastTasks } = setup();
  const out = await call({ op: "add", nextIssue: { change: CHANGE }, _by: "main" });
  assert.match(out, /OPEN: t1 For the next issue: CLAUDE\.md — add the test command \[pending\]/);
  const row = lastTasks()[0];
  assert.deepEqual(row?.nextIssue, { change: CHANGE, state: "to do" });
  assert.equal(row?.agent, undefined);
  assert.equal(row?.owner, "agent");
  await call({ op: "add", title: "main work", _by: "main" });
  await call({ op: "complete_open", _by: "main" });
  await call({ op: "complete_open" });
  const byId = new Map(lastTasks().map((t) => [t.id, t.status]));
  assert.equal(byId.get("t1"), "pending", "close-all leaves the waiting row");
  assert.equal(byId.get("t2"), "done");
  // The store's close of every agent's open tasks (no label: the blunt fallback) leaves it too.
  const { closeOpenAgentTasks } = await import("../features/tasks/tasks-store.js");
  assert.equal(closeOpenAgentTasks().find((t) => t.id === "t1")?.status, "pending");
});

test("a row names its repo; a helper, another file and a bad state are refused, nothing written", async () => {
  const { call, lastTasks } = setup();
  await call({ op: "add", nextIssue: { change: CHANGE, repo: "web" }, _by: "main" });
  assert.equal(lastTasks()[0]?.title, `For the next issue in web: ${CHANGE}`);
  const helper = await call({ op: "add", nextIssue: { change: CHANGE }, _by: "background" });
  assert.match(helper, /only the main agent files a change for the next issue/);
  const other = await call({ op: "add", nextIssue: { change: "src/app.js — fix" }, _by: "main" });
  assert.match(other, /only those wait for the next issue/);
  assert.equal(lastTasks().length, 1);
});

test("a move to Direction and to Contract names each waiting row and how to close it", async () => {
  const { call } = setup();
  await call({ op: "add", nextIssue: { change: CHANGE }, _by: "main" });
  await call({ op: "flow", issue: 84, _by: "main" });
  const triage = await call({ op: "flow", issue: 84, to: "triage", _by: "main" });
  assert.doesNotMatch(triage, /Waiting for the next issue/, "Triage names no row");
  const direction = await call({ op: "flow", issue: 84, to: "direction", _by: "main" });
  assert.match(direction, /Waiting for the next issue, to go into this issue's contract:\n- t1 CLAUDE\.md — add the test command \(to do\)/); // prettier-ignore
  assert.match(direction, /close its row: \{op:"update", id:"t1", status:"done"\}/);
  const contract = await call({ op: "flow", issue: 84, to: "contract", _by: "main" });
  assert.match(contract, /- t1 CLAUDE\.md — add the test command/);
  await call({ op: "update", id: "t1", status: "done", _by: "main" });
  const after = await call({
    op: "flow",
    issue: 84,
    to: "direction",
    _by: "main",
    confirmed: true,
  });
  assert.doesNotMatch(after, /Waiting for the next issue/, "a closed row is named no more");
});

test("another repo's issue does not name a row of another repo", async () => {
  const { call } = setup();
  await call({ op: "add", nextIssue: { change: CHANGE, repo: "web" }, _by: "main" });
  const { waitingFor } = await import("../features/tasks/next-issue.js");
  const { readTasks } = await import("../features/tasks/tasks-store.js");
  const list = readTasks();
  assert.equal(waitingFor(list, "api#84").length, 0);
  assert.equal(waitingFor(list, "web#84").length, 1);
  assert.equal(waitingFor(list, 84).length, 1, "an issue of the shared list takes it");
});
