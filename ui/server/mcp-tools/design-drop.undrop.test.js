// The design tool's drop repeats the finding's title and op "undrop" brings a dropped finding back
// until the owner answers (#214 slice 2). A fake poster stands in for gh; GAME_DIR is a temp dir,
// never a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-designundrop-"));
process.env.GAME_DIR = scratch;
const { makeDesignTool } = await import("./design-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const { DESIGN_TOOL } = await import("../core/config.js");
const store = await import("../features/tasks/tasks-store.js");
const { answerFindings } = await import("../features/tasks/design-record.js");
const { textOf, isError, attacked, dispatched } = await import("./design-tool-test-support.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const tasksFile = () => readFileSync(path.join(scratch, ".xenomoon", "tasks.json"), "utf8");
const attack = () => store.readTasks().find((x) => x.kind === "flow")?.flow?.attack;

const KINDED = [
  {
    id: "F1",
    severity: /** @type {const} */ ("P1"),
    kind: "business",
    title: "Biz one",
    text: "a",
  },
  { id: "F2", severity: /** @type {const} */ ("P1"), kind: "tech", title: "Tech two", text: "b" },
  { id: "F3", severity: /** @type {const} */ ("P2"), kind: "tech", title: "Tech three", text: "c" },
];

/** The design tool with a fake poster; `call(agent, input)` runs one call as `agent`. */
function rig() {
  const callers = makeCallerQueue();
  /** @type {{ issue: string, body: string }[]} */
  const posts = [];
  const tool = makeDesignTool(
    /** @type {any} */ (async () => ({ cancelled: true })),
    /** @type {any} */ (() => {}),
    callers,
    () => ({ ids: {}, failed: [] }),
    (input) => {
      posts.push(input);
      return { ok: true };
    },
  );
  let n = 0;
  /** @param {string} agent @param {Record<string, unknown>} input */
  const call = (agent, input) =>
    tool.handler(
      /** @type {any} */ ({ issue: 84, ...input }),
      dispatched(callers, DESIGN_TOOL, agent, `u-${++n}`),
    );
  return { call, posts };
}

const DROP_F2 = { op: "drop", id: "F2", findingTitle: "Tech two", why: "Covered elsewhere." };

void test("drop: a title that belongs to another finding is refused; nothing saved, nothing posted", async () => {
  await attacked(84, KINDED);
  const before = tasksFile();
  const d = rig();
  const r = await d.call("senior-analyst", { ...DROP_F2, findingTitle: "Tech three" });
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /The title of F2 is "Tech two"; "Tech three" is the title of F3/);
  assert.equal(tasksFile(), before);
  assert.equal(d.posts.length, 0);
});

void test("undrop: before the owner answers, the finding is kept again and the undrop is posted", async () => {
  await attacked(84, KINDED);
  const d = rig();
  assert.ok(!isError(await d.call("senior-analyst", DROP_F2)));
  const r = await d.call("xenomoon:senior-analyst", {
    op: "undrop",
    id: "F2",
    why: "The wrong finding was dropped.",
  });
  assert.ok(!isError(r), textOf(r));
  assert.match(textOf(r), /F2 \(tech\) of #84 is kept again by the senior-analyst/);
  assert.match(textOf(r), /2 tech findings are still undecided/);
  assert.equal(Object.hasOwn(attack()?.drops ?? {}, "F2"), false);
  assert.deepEqual(d.posts[1], {
    issue: "84",
    body: "Undropped F2 (tech) by the senior-analyst: The wrong finding was dropped.",
  });
});

void test("undrop: refused once the owner answered; a main-session undrop is refused", async () => {
  await attacked(84, KINDED);
  const d = rig();
  assert.ok(!isError(await d.call("senior-analyst", DROP_F2)));
  const main = await d.call("main", { op: "undrop", id: "F2", why: "x" });
  assert.match(textOf(main), /^undrop refused: the caller "main" may not undrop a finding/);
  const a = store.writeFlowRecord(84, (f) =>
    answerFindings(f, { F1: "leave", F3: "leave" }, "2026-12-01T10:00:00Z"),
  );
  assert.ok("state" in a);
  const before = tasksFile();
  const r = await d.call("senior-analyst", { op: "undrop", id: "F2", why: "x" });
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /undrop refused: the owner already answered the findings of #84/);
  assert.equal(tasksFile(), before);
  assert.equal(d.posts.length, 1, "only the drop was posted");
});
