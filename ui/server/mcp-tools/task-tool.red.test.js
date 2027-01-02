// Op "flow" with `slice` and `red: true` (#83 R13): a slice whose Build failed its checks is
// marked red, the reds counted per slice apart from the fix rounds, and the second red of the
// same slice moves the issue to Waiting for the owner with its wait card. Each test reads the
// tasks file back. GAME_DIR is a temp dir, so the board file never touches a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-taskred-");
process.env.GAME_DIR = scratch;
const { makeTaskTool } = await import("./task-tool.js");
const store = await import("../features/tasks/tasks-store.js");
const { RED_LIMIT, approve, checkDesign, saveAttack } =
  await import("../features/tasks/design-record.js");
const { REFUSAL } = await import("../features/tasks/flow-task.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** First text block of a tool result. @param {unknown} r @returns {string} */
function textOf(r) {
  return /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
}

/** Fill the optional keys the SDK's InferShape keeps required (as `| undefined`).
 * @param {{ op: "flow", issue?: number, to?: (typeof import("../features/tasks/flow-machine.js").FLOW_IDS)[number],
 *   slice?: number, red?: boolean, _by?: string, why?: string }} input */
function args(input) {
  return {
    title: undefined,
    owner: undefined,
    note: undefined,
    tasks: undefined,
    id: undefined,
    status: undefined,
    _by: undefined,
    _agentId: undefined,
    issue: undefined,
    to: undefined,
    slice: undefined,
    red: undefined,
    tag: undefined,
    waitsFor: undefined,
    confirmed: undefined,
    package: undefined,
    adopt: undefined,
    accept: undefined,
    records: undefined,
    repo: undefined,
    why: undefined,
    route: undefined,
    request: undefined,
    nextIssue: undefined,
    persistent: undefined,
    ...input,
  };
}

const t = makeTaskTool(() => undefined);
/** One tool call. @param {Parameters<typeof args>[0]} input */
const call = async (input) => textOf(await t.handler(args(input), {}));
const tasksFile = () => readFileSync(path.join(scratch, ".xenomoon", "tasks.json"), "utf8");

const LINES = {
  ui: "no change",
  api: "no change",
  server: "one function",
  db: "no change",
  external: "no change",
  deploy: "no change",
  test: "unit test: existing a.test.js. For this change, prove it works with npm test",
  notDelivered: "none",
};
const SLICES = [
  { title: "First", text: "do one" },
  { title: "Second", text: "do two" },
];

/** Move an issue with op flow, asserting no refusal. @param {number} issue @param {"design" | "plan" | "build" | "review" | "fix"} to */
async function moveTo(issue, to) {
  const out = await call({ op: "flow", issue, to, _by: "main" });
  assert.doesNotMatch(out, REFUSAL, out);
}

/** An issue in Build with an approved, attacked two-slice Design. @param {number} issue */
async function inBuild(issue) {
  await moveTo(issue, "design");
  const checked = checkDesign({ lines: LINES, slices: SLICES });
  assert.ok(checked.design, checked.error);
  const design = checked.design;
  const ok = store.writeFlowRecord(issue, (f) =>
    approve(f, design, { slices: { 1: "approve", 2: "approve" } }, "2026-12-09T10:00:00Z"),
  );
  assert.ok("state" in ok, "error" in ok ? ok.error : "");
  const attacked = store.writeFlowRecord(issue, (f) => saveAttack(f, [], "2026-12-09T10:05:00Z"));
  assert.ok("state" in attacked, "error" in attacked ? attacked.error : "");
  await moveTo(issue, "plan");
  await moveTo(issue, "build");
}

/** The issue's flow state, as read from the tasks file. */
const flowOnDisk = () => store.readTasks().find((x) => x.kind === "flow")?.flow;
/** [n, reds, done] of every slice on disk (reds 0 when absent). */
const redsOnDisk = () =>
  (flowOnDisk()?.design?.slices ?? []).map((s) => [s.n, s.reds ?? 0, s.done]);
/** @param {number} n */
const red = (n) => call({ op: "flow", issue: 84, slice: n, red: true, _by: "tester" });

test("red: the first red of a slice is counted on it and does not move the issue", async () => {
  await inBuild(84);
  const out = await red(1);
  assert.doesNotMatch(out, REFUSAL, out);
  assert.match(out, /#84: slice 1 "First" is red \(its checks failed in Build\): red 1 of 2\./);
  assert.deepEqual(redsOnDisk(), [
    [1, 1, false],
    [2, 0, false],
  ]);
  assert.equal(flowOnDisk()?.at, "build");
  assert.equal(store.openWaitCard(store.readTasks(), 84), undefined);
});

test("red: reds are counted per slice; one red on each of two slices moves nothing", async () => {
  await inBuild(84);
  await red(1);
  await red(2);
  assert.deepEqual(redsOnDisk(), [
    [1, 1, false],
    [2, 1, false],
  ]);
  assert.equal(flowOnDisk()?.at, "build");
  assert.equal(store.openWaitCard(store.readTasks(), 84), undefined);
});

test("red: the second red of the same slice moves the issue to waiting-owner with its wait card naming the slice", async () => {
  assert.equal(RED_LIMIT, 2);
  await inBuild(84);
  await red(2);
  const out = await red(2);
  assert.doesNotMatch(out, REFUSAL, out);
  const flow = flowOnDisk();
  assert.equal(flow?.at, "waiting-owner");
  assert.equal(flow?.from, "build");
  assert.equal(flow?.fix, 0); // a red spends no fix round
  assert.deepEqual(redsOnDisk(), [
    [1, 0, false],
    [2, 2, false],
  ]);
  const card = store.openWaitCard(store.readTasks(), 84);
  assert.ok(card, "a wait card is open");
  assert.equal(card.owner, "user");
  // The red is the card's why now (#230), kept on the flow so a lost card is rebuilt with it.
  assert.equal(card.why, 'Slice 2 "Second" failed its checks twice in Build.');
  assert.equal(flow?.waitWhy, card.why);
  assert.match(out, new RegExp(`Card ${card.id} is open for the owner: Slice 2 "Second" failed its checks twice`)); // prettier-ignore
});

/** The card of a used red limit refused (#350): no stored data makes it fail, so the opener is one
 * that refuses. @param {{ issue: number, slice?: number }} op @param {[string, number]} want the
 * line of the red and its count on disk @param {() => number | undefined} reds */
async function refusedCard(op, [line, count], reds) {
  const { sliceOp } = await import("../features/tasks/tasks-store.slice.js");
  const refusal = 'card refused: it has no "upside" for "Go on at Build".';
  const now = "2026-12-09T11:00:00Z";
  const refused = (/** @type {import("../../lib/types.js").Task[]} */ list) => ({ list, refusal });
  const res = sliceOp(store.readTasks(), { op: "flow", red: true, _by: "tester", ...op }, {}, now, refused); // prettier-ignore
  assert.match(res.error ?? "", REFUSAL);
  for (const said of [line, refusal, "the issue stays at Build; the next red tries the card again"])
    assert.ok(res.error?.includes(said), `${said}\n${res.error}`);
  assert.equal(flowOnDisk()?.at, "build");
  assert.deepEqual(res.list, store.readTasks(), "the answer shows the board as saved");
  assert.equal(store.readTasks().filter((x) => x.kind === "question").length, 0, "no wait card");
  assert.equal(reds(), count, "the red is kept");
}

test("red: a refused card keeps the issue at Build with its reds; the next red opens the card (#350)", async () => {
  await inBuild(84);
  await red(2);
  await refusedCard({ issue: 84, slice: 2 }, ["red 2 of 2", 2], () => flowOnDisk()?.design?.slices[1]?.reds); // prettier-ignore
  assert.doesNotMatch(await red(2), REFUSAL);
  assert.equal(flowOnDisk()?.at, "waiting-owner");
  assert.match(store.openWaitCard(store.readTasks(), 84)?.why ?? "", /failed its checks 3 times/);
});

test("red small: a refused card keeps the issue at Build with its reds; the next red opens the card (#350)", async () => {
  smallAt("build");
  await smallRed();
  await refusedCard({ issue: 84 }, ["red 2 of 2", 2], () => flowOnDisk()?.reds);
  assert.doesNotMatch(await smallRed(), REFUSAL);
  assert.equal(flowOnDisk()?.at, "waiting-owner");
  assert.ok(store.openWaitCard(store.readTasks(), 84));
});

test("red: a later finished mark keeps the slice's red count", async () => {
  await inBuild(84);
  await red(1);
  const out = await call({ op: "flow", issue: 84, slice: 1, _by: "tester" });
  assert.doesNotMatch(out, REFUSAL, out);
  assert.deepEqual(redsOnDisk(), [
    [1, 1, true],
    [2, 0, false],
  ]);
});

test("red: the red count is apart from the fix rounds (a fix round keeps it, a red spends none)", async () => {
  await inBuild(84);
  await red(1);
  assert.equal(flowOnDisk()?.fix, 0);
  await call({ op: "flow", issue: 84, slice: 1, _by: "tester" });
  await call({ op: "flow", issue: 84, slice: 2, _by: "tester" });
  await moveTo(84, "review");
  await moveTo(84, "fix");
  const flow = flowOnDisk();
  assert.equal(flow?.fix, 1);
  assert.deepEqual(redsOnDisk(), [
    [1, 1, true],
    [2, 0, true],
  ]);
});

test("red: red:false and red without a slice are refused in Build; the tasks file is unchanged", async () => {
  await inBuild(84);
  const before = tasksFile();
  for (const input of [
    { op: /** @type {const} */ ("flow"), issue: 84, slice: 1, red: false },
    { op: /** @type {const} */ ("flow"), issue: 84, red: true },
  ]) {
    const out = await call({ ...input, _by: "tester" });
    assert.match(out, REFUSAL, out);
    assert.equal(tasksFile(), before);
  }
});

/** An issue on the small route (#324) at `at`, with no Design, written to the board. @param {string} at */
function smallAt(at) {
  const flow = { issue: "84", at, triage: 0, fix: 0, prFix: 0, v: 2, route: "small", request: "a small fix" }; // prettier-ignore
  const task = { id: "t1", title: `#84 · ${at}`, owner: "agent", status: "in_progress", kind: "flow", flow, created: "2026-12-29T10:00:00Z" }; // prettier-ignore
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([task]));
}
const smallRed = () => call({ op: "flow", issue: 84, red: true, _by: "tester" });

test("red small: a red with no slice counts the build; the first moves nothing, the second opens the owner's card", async () => {
  smallAt("build");
  const first = await smallRed();
  assert.doesNotMatch(first, REFUSAL, first);
  assert.match(first, /#84: the build is red \(its checks failed\): red 1 of 2\. Fix it once\./);
  assert.deepEqual([flowOnDisk()?.at, flowOnDisk()?.reds], ["build", 1]);
  assert.equal(store.openWaitCard(store.readTasks(), 84), undefined);
  const second = await smallRed();
  assert.doesNotMatch(second, REFUSAL, second);
  const flow = flowOnDisk();
  assert.deepEqual([flow?.at, flow?.from, flow?.reds, flow?.fix], ["waiting-owner", "build", 2, 0]);
  const card = store.openWaitCard(store.readTasks(), 84);
  assert.equal(card?.why, "The build failed its checks twice.");
  assert.match(second, new RegExp(`Card ${card?.id} is open for the owner`));
});

test("red small: a slice number is refused and names the call with no slice; outside Build a red is refused; nothing is written", async () => {
  smallAt("build");
  const before = tasksFile();
  const sliced = await call({ op: "flow", issue: 84, slice: 1, red: true, _by: "tester" });
  assert.match(sliced, REFUSAL, sliced);
  assert.match(sliced, /#84 is on the small route and has no slices\. A failed build is sent with no slice: \{op:"flow", issue:84, red:true\}/); // prettier-ignore
  const done = await call({ op: "flow", issue: 84, slice: 1, _by: "tester" });
  assert.match(done, /has no slices/);
  assert.equal(tasksFile(), before);
  smallAt("review");
  const late = await smallRed();
  assert.match(late, /#84 is at "review", not "build": a red is sent only at Build/);
  assert.equal(flowOnDisk()?.reds, undefined);
});

test("red small: today's path still needs the slice; the refusal names it", async () => {
  await inBuild(84);
  const out = await call({ op: "flow", issue: 84, red: true, _by: "tester" });
  assert.match(out, /"red" goes with "slice" on an issue with a Design/);
});

test("red: refused outside Build (an approved Design kept in waiting-owner); the tasks file is unchanged", async () => {
  await inBuild(84);
  await call({ op: "flow", issue: 84, to: "waiting-owner", why: "The owner must choose.", _by: "main" }); // prettier-ignore
  assert.equal(flowOnDisk()?.at, "waiting-owner");
  const before = tasksFile();
  const out = await red(1);
  assert.match(out, /slice refused: #84 is at "waiting-owner", not "build"/);
  assert.match(out, REFUSAL, out);
  assert.equal(tasksFile(), before);
});
