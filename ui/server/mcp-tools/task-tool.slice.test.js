// Op "flow" with `slice` (#113, plan row 3b): marking a slice finished through the tasks tool,
// and every refusal, each asserted as a refusal text AND the tasks file byte-for-byte unchanged.
// GAME_DIR is a temp dir, so the board file never touches a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-taskslice-");
process.env.GAME_DIR = scratch;
const { makeTaskTool } = await import("./task-tool.js");
const store = await import("../features/tasks/tasks-store.js");
const { approve, checkDesign, saveAttack } = await import("../features/tasks/design-record.js");
const { REFUSAL } = await import("../features/tasks/flow-task.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** First text block of a tool result. @param {unknown} r @returns {string} */
function textOf(r) {
  return /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
}

/** Fill the optional keys the SDK's InferShape keeps required (as `| undefined`).
 * @param {{ op: "add" | "update" | "remove" | "complete_open" | "objective" | "flow",
 *   id?: string, status?: "pending" | "in_progress" | "done", _by?: string, issue?: string | number,
 *   to?: (typeof import("../features/tasks/flow-machine.js").FLOW_IDS)[number], slice?: number }} input */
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
  { title: "Third", text: "do three" },
];

/** Move an issue with op flow, asserting no refusal. @param {number} issue @param {"design" | "plan" | "build" | "review"} to */
async function moveTo(issue, to) {
  const out = await call({ op: "flow", issue, to, _by: "main" });
  assert.doesNotMatch(out, REFUSAL, out);
}

/** An issue in Build with an approved, attacked three-slice Design. @param {number} issue */
async function inBuild(issue) {
  await moveTo(issue, "design");
  const checked = checkDesign({ lines: LINES, slices: SLICES });
  assert.ok(checked.design, checked.error);
  const design = checked.design;
  const ok = store.writeFlowRecord(issue, (f) =>
    approve(
      f,
      design,
      { slices: { 1: "approve", 2: "approve", 3: "approve" } },
      "2026-11-28T10:00:00Z",
    ),
  );
  assert.ok("state" in ok, "error" in ok ? ok.error : "");
  const attacked = store.writeFlowRecord(issue, (f) => saveAttack(f, [], "2026-11-28T10:05:00Z"));
  assert.ok("state" in attacked, "error" in attacked ? attacked.error : "");
  await moveTo(issue, "plan");
  await moveTo(issue, "build");
}

/** The slices of the issue's flow task, as read from the tasks file. */
const slicesOnDisk = () =>
  /** @type {{ n: number, title: string, done: boolean }[]} */ (
    store.readTasks().find((x) => x.kind === "flow")?.flow?.design?.slices ?? []
  );

/** A refusal: the text says so and names `re`, and the tasks file is unchanged. @param {Parameters<typeof args>[0]} input @param {RegExp} re */
async function assertRefused(input, re) {
  const before = tasksFile();
  const out = await call(input);
  assert.match(out, re);
  assert.match(out, REFUSAL, out); // read as a refusal, not as a success
  assert.equal(tasksFile(), before);
  return out;
}

test("slice: marks slice 1 finished, leaves the others, the numbers and the titles, and says open and finished", async () => {
  await inBuild(84);
  const out = await call({ op: "flow", issue: 84, slice: 1, _by: "main" });
  assert.match(out, /slice 1 finished\. Open: 2, 3\. Finished: 1\./);
  // The reply carries the status line of the new state too, as its own line.
  assert.match(
    out.split("\n")[1] ?? "",
    /^#84 is at Build .*May stop: no\. Next: review blocked \(.*Open: 2 "Second", 3 "Third"/,
  );
  assert.deepEqual(
    slicesOnDisk().map((s) => [s.n, s.title, s.done]),
    [
      [1, "First", true],
      [2, "Second", false],
      [3, "Third", false],
    ],
  );
});

test("slice: marking the last open slice says all are finished and the issue can move to Review", async () => {
  await inBuild(84);
  await call({ op: "flow", issue: 84, slice: 2, _by: "main" });
  await call({ op: "flow", issue: 84, slice: 3, _by: "main" });
  const out = await call({ op: "flow", issue: 84, slice: 1, _by: "main" });
  assert.match(out, /slice 1 finished\. All 3 slices are finished: the issue can move to Review\./);
  assert.deepEqual(
    slicesOnDisk().map((s) => s.done),
    [true, true, true],
  );
});

test("slice: refused together with `to`", async () => {
  await inBuild(84);
  await assertRefused(
    { op: "flow", issue: 84, slice: 1, to: "review", _by: "main" },
    /moves the issue OR marks a slice/,
  );
});

test("slice: refused on op update", async () => {
  await inBuild(84);
  await assertRefused(
    { op: "update", id: "t1", status: "done", slice: 1, _by: "main" },
    /"slice" belongs to op "flow" only/,
  );
});

test("slice: 0 and 1.5 are refused as not a positive integer", async () => {
  await inBuild(84);
  await assertRefused(
    { op: "flow", issue: 84, slice: 0, _by: "main" },
    /slice "0" is not a positive integer/,
  );
  await assertRefused(
    { op: "flow", issue: 84, slice: 1.5, _by: "main" },
    /slice "1.5" is not a positive integer/,
  );
});

test("slice: an unknown slice number is refused and the text lists the numbers that exist", async () => {
  await inBuild(84);
  await assertRefused(
    { op: "flow", issue: 84, slice: 9, _by: "main" },
    /no slice 9.*slice numbers: 1, 2, 3/,
  );
});

test("slice: refused when the issue is not in Build", async () => {
  await inBuild(84);
  // A v2 flow leaves Build only with every slice finished.
  for (const slice of [1, 2, 3]) await call({ op: "flow", issue: 84, slice, _by: "main" });
  await moveTo(84, "review");
  await assertRefused(
    { op: "flow", issue: 84, slice: 1, _by: "main" },
    /is at "review", not "build"/,
  );
});

test("flow: the tool refuses to start a new flow at Build or at Plan", async () => {
  await moveTo(85, "design"); // another issue, so the board file exists to compare
  await assertRefused({ op: "flow", issue: 84, to: "build", _by: "main" }, /cannot start at Build/);
  await assertRefused({ op: "flow", issue: 84, to: "plan", _by: "main" }, /cannot start at Plan/);
});

test("slice: a state the tool cannot produce (Build with no Design) is still refused", async () => {
  // Defence only: the state is seeded through the store's writer, not through the tool.
  await moveTo(84, "design");
  const placed = store.writeFlowRecord(84, (f) => ({ state: { ...f, at: "build" } }));
  assert.ok("state" in placed, "error" in placed ? placed.error : "");
  await assertRefused({ op: "flow", issue: 84, slice: 1, _by: "main" }, /no approved Design/);
});

test("slice: refused when the issue has no open flow task", async () => {
  await inBuild(84);
  await assertRefused(
    { op: "flow", issue: 85, slice: 1, _by: "main" },
    /#85 has no open flow task/,
  );
});
