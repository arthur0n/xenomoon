// Op "next" through the tasks tool (its own file: task-tool.flow.test.js is near the file-size
// limit): where an issue is, whether the orchestrator may stop, the moves; it writes nothing.
// Also the op "flow" reply, which carries the same line. GAME_DIR is a temp dir.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-tasktool-next-"));
process.env.GAME_DIR = scratch;
const { FLOW_VERSION, REFUSAL } = await import("../features/tasks/flow-task.js");
const store = await import("../features/tasks/tasks-store.js");
const { makeTool, textOf, args } = await import("./task-tool-test-support.js");

const file = path.join(scratch, ".xenomoon", "tasks.json");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** First line of a tool result. @param {unknown} r */
const head = (r) => textOf(r).split("\n")[0] ?? "";

/** Op "next" for `issue` through the tool. @param {ReturnType<typeof makeTool>["t"]} t @param {number | string} issue */
const next = (t, issue) =>
  t.handler({ ...args({ op: "flow", issue, _by: "main" }), op: /** @type {const} */ ("next") }, {});

/** Write the board compactly by hand (writeTasks indents, so any write changes these bytes).
 * @param {string} at @param {string} [status] */
function seedAt(at, status = "in_progress") {
  mkdirSync(path.dirname(file), { recursive: true });
  const flow = { issue: "84", at, triage: 0, fix: 0, placed: at, v: FLOW_VERSION };
  const task = { id: "t1", title: `#84 · ${at}`, owner: "agent", status, kind: "flow", flow };
  writeFileSync(file, JSON.stringify([task]));
  return readFileSync(file);
}

test("next: at Plan says may stop no and names Build, no stop", async () => {
  seedAt("plan");
  const { t } = makeTool();
  assert.match(
    head(await next(t, 84)),
    /^#84 is at Plan .*May stop: no\. Next: build → Build, no stop; design → Design, stop, drops: the approved Design, its Codex attack and its slices\. .*Doc: plugin\/docs\/flow\/plan\.md\.$/,
  );
});

test("next: writes nothing — the tasks file bytes are unchanged", async () => {
  const before = seedAt("plan");
  const { t } = makeTool();
  await next(t, 84);
  assert.deepEqual(readFileSync(file), before);
});

test("next: at Design says may stop yes", async () => {
  const { t } = makeTool();
  await t.handler(args({ op: "flow", issue: 84, to: "design", _by: "main" }), {});
  assert.match(head(await next(t, "84")), /^#84 is at Design .*May stop: yes\./);
});

test("next: an issue that is not a number is an error naming the shape, nothing written", async () => {
  const before = seedAt("plan");
  const { t } = makeTool();
  // "#84" is the issue 84 (#265, resolveIssue); a text with no number is refused.
  const out = await next(t, "x84");
  assert.match(
    head(out),
    /^op "next" refused: issue "x84" is not a number\. Send \{op:"next", issue:84\}\./,
  );
  assert.match(textOf(out), REFUSAL);
  assert.deepEqual(readFileSync(file), before);
});

test("next: an open flow task it cannot read is a refusal, nothing written", async () => {
  mkdirSync(path.dirname(file), { recursive: true });
  const task = {
    id: "t1",
    title: "#84 · nowhere",
    owner: "agent",
    status: "in_progress",
    kind: "flow",
  };
  writeFileSync(file, JSON.stringify([task]));
  const before = readFileSync(file);
  const { t } = makeTool();
  const out = textOf(await next(t, 84));
  assert.match(out, /^op "next" refused: the open flow task t1 "#84 · nowhere" cannot be read/);
  assert.match(out, REFUSAL);
  assert.deepEqual(readFileSync(file), before);
});

test("next: no open flow is a plain line, no error, no file created; a Done issue says Done", async () => {
  const { t } = makeTool();
  assert.equal(head(await next(t, 9)), "#9 has no open flow; nothing was moved.");
  assert.equal(store.applyTaskOp({ op: "next", issue: 9 }, "now").error, undefined); // info, not error
  assert.equal(existsSync(file), false);
  const before = seedAt("done", "done");
  assert.equal(head(await next(t, 84)), "#84 is Done; its flow task is closed.");
  assert.deepEqual(readFileSync(file), before);
});

test("flow: an op flow reply carries the same line as next", async () => {
  const { t } = makeTool();
  const moved = head(
    await t.handler(args({ op: "flow", issue: 84, to: "design", _by: "main" }), {}),
  );
  assert.match(
    moved,
    /^#84 placed at Design .*May stop: yes\. Next: plan blocked \(the owner has not approved .*Way out: waiting-owner/,
  );
  assert.doesNotMatch(moved, REFUSAL); // a move that worked never reads as a refusal
  // The first call says "placed at"; after it the line is the same.
  assert.equal(head(await next(t, 84)), moved.replace("placed at", "is at"));
});

test("next: a title-only legacy flow task answers the line and writes nothing", async () => {
  mkdirSync(path.dirname(file), { recursive: true });
  const legacy = {
    id: "t1",
    title: "#84 · Design · triage 1/2 · fix 0/3",
    owner: "agent",
    status: "in_progress",
    kind: "flow",
  };
  writeFileSync(file, JSON.stringify([legacy]));
  const before = readFileSync(file);
  const { t } = makeTool();
  assert.match(
    head(await next(t, 84)),
    /^#84 is at Design \(triage 1\/2, fix 0\/3, PR fix 0\/3\)\. May stop: yes\./,
  );
  assert.deepEqual(readFileSync(file), before);
});

test("next: extra fields (to, title, status) change nothing: no move, the file bytes are unchanged", async () => {
  const before = seedAt("plan");
  const { t } = makeTool();
  const out = await t.handler(
    {
      ...args({ op: "flow", issue: 84, to: "build", title: "x", status: "done", _by: "main" }),
      op: /** @type {const} */ ("next"),
    },
    {},
  );
  assert.match(head(out), /^#84 is at Plan .*May stop: no\./);
  assert.deepEqual(readFileSync(file), before);
});

test("flow: a slice title holding the word refused does not make a move read as a refusal; a real refusal still does", async () => {
  mkdirSync(path.dirname(file), { recursive: true });
  const slices = [{ n: 1, title: "Handle connection refused", text: "x", done: false }];
  const flow = { issue: "84", at: "plan", triage: 0, fix: 0, v: FLOW_VERSION };
  const design = { lines: {}, slices, approvedAt: "2026-11-28T10:00:00Z" };
  const task = {
    id: "t1",
    title: "#84 · plan",
    owner: "agent",
    status: "in_progress",
    kind: "flow",
  };
  writeFileSync(file, JSON.stringify([{ ...task, flow: { ...flow, design } }]));
  const { t } = makeTool();
  const moved = textOf(
    await t.handler(args({ op: "flow", issue: 84, to: "build", _by: "main" }), {}),
  );
  assert.match(moved, /review blocked \(.*Open: 1 "Handle connection refused"/);
  assert.match(moved, /refused/); // the bare word is there, from the slice title
  assert.doesNotMatch(moved, REFUSAL); // but the reply is no refusal
  const before = readFileSync(file);
  const refused = textOf(
    await t.handler(args({ op: "flow", issue: 84, to: "review", _by: "main" }), {}),
  );
  assert.match(refused, REFUSAL);
  assert.deepEqual(readFileSync(file), before);
});

test("flow: a refused move carries the status line of the current state after the refusal, nothing written", async () => {
  const before = seedAt("screening");
  const { t } = makeTool();
  const out = textOf(
    await t.handler(args({ op: "flow", issue: 84, to: "build", _by: "main" }), {}),
  );
  const [error, info] = out.split("\n");
  assert.match(error ?? "", /^move to "build" refused: #84 is at Screening/);
  assert.match(
    info ?? "",
    /^#84 is at Screening \(triage 0\/2, fix 0\/3, PR fix 0\/3\)\. May stop: no\. Next: /,
  );
  assert.deepEqual(readFileSync(file), before);
});
