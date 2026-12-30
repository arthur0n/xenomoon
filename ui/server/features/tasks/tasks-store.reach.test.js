// #327: a session holds its own tasks. Two open sessions A and B (by SDK id, the real registry) on
// one board: each list holds only its own tasks and goal, the persistent ones, the shared rows and
// the issues no other open session works on; close-all, change, remove, the clean-up and the
// straggler sweep stay inside the session; the owner's pin shares a task; the server start drops
// marks of unknown sessions; a deleted chat's tasks go. The real store over a temp project dir.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";
import { dropLive, registerLive, trackSession, untrackSession } from "../../core/registry.js";

after(asProjectServer(undefined));

const scratch = realpathSync(testTempDir("xeno-reach-"));
process.env.GAME_DIR = scratch;
const store = { ...(await import("./tasks-store.js")), ...(await import("./tasks-store.chats.js")) }; // prettier-ignore
const { chatIds } = await import("../../core/chat-folder.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../core/connection.js").LiveSession} LiveSession */
const dir = path.join(scratch, ".xenomoon");
const NOW = "2026-12-30T00:00:00.000Z";
/** An open session with SDK id `id`. @param {string} id */
const live = (id) => /** @type {LiveSession} */ (/** @type {unknown} */ ({ key: `key-${id}`, id, lastLine: "" })); // prettier-ignore
const A = live("A");
const B = live("B");

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
  for (const ls of [A, B]) {
    trackSession(ls);
    registerLive(/** @type {string} */ (ls.id), ls);
  }
});

/** @param {Partial<Task> & { id: string }} t @returns {Task} */
const task = (t) => ({ title: t.id, owner: "agent", status: "pending", agent: "main", created: NOW, ...t }); // prettier-ignore
/** A flow of `issue` held by `session`. @param {string} id @param {string} issue @param {string} [session] */
const flow = (id, issue, session) => task({ id, title: `#${issue}`, kind: "flow", status: "in_progress", flow: { issue, at: "build", triage: 0, fix: 0, prFix: 0, ...(session ? { session } : {}) } }); // prettier-ignore

/** The board both sessions share. */
function seed() {
  mkdirSync(dir, { recursive: true });
  const tasks = [
    task({ id: "a1", session: "A" }),
    task({ id: "b1", session: "B" }),
    task({ id: "old" }), // a board from before #327: shared
    task({ id: "pin", session: "B", persistent: true }),
    task({ id: "row", agent: undefined, nextIssue: { change: "CLAUDE.md — x", state: "to do" } }),
    task({ id: "ga", title: "goal A", owner: "user", status: "in_progress", kind: "objective", session: "A" }), // prettier-ignore
    task({ id: "gb", title: "goal B", owner: "user", status: "in_progress", kind: "objective", session: "B" }), // prettier-ignore
    flow("f1", "1", "B"),
    flow("f2", "2"),
    task({ id: "qb", title: "Which?", owner: "user", kind: "question", askedBy: "B" }),
  ];
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify(tasks));
}
/** The ids `summarize` lists for `session`, and its OBJECTIVE line. @param {string} session */
const listOf = (session) => store.summarize(store.readTasks(), session);
/** @param {string} id */
const statusOf = (id) => store.readTasks().find((t) => t.id === id)?.status;

test("A's list: its own task and goal, the persistent, the old and the waiting rows, the free issue; none of B's task, goal, card or held issue", () => {
  seed();
  const a = listOf("A");
  assert.match(a, /^OBJECTIVE: goal A\n/);
  for (const id of ["a1", "old", "pin", "row", "f2"])
    assert.match(a, new RegExp(`\\b${id}\\b`), id);
  for (const id of ["b1", "gb", "f1", "qb"]) assert.doesNotMatch(a, new RegExp(`\\b${id}\\b`), id);
  const b = listOf("B");
  assert.match(b, /^OBJECTIVE: goal B\n/);
  for (const id of ["b1", "pin", "f1", "qb"]) assert.match(b, new RegExp(`\\b${id}\\b`), id);
  assert.doesNotMatch(b, /\ba1\b/);
});

test("B's chat closes: its issue is free for A again; its own task stays out of A's list", () => {
  seed();
  untrackSession(B);
  dropLive("B");
  const a = listOf("A");
  assert.match(a, /\bf1\b/);
  assert.doesNotMatch(a, /\bb1\b/);
});

test("A's close-all closes A's tasks and the old shared one; B's task and the persistent one stay open", () => {
  seed();
  store.closeOpenAgentTasks("main", undefined, "A");
  assert.equal(statusOf("a1"), "done");
  assert.equal(statusOf("old"), "done");
  assert.equal(statusOf("b1"), "pending");
  assert.equal(statusOf("pin"), "pending");
});

test("A's change or removal of B's task is refused; a persistent task may be finished, never removed by an agent", () => {
  seed();
  /** @param {{ op: string, id?: string, status?: string }} op */
  const byA = (op) => store.applyTaskOp({ _by: "main", ...op }, NOW, { session: "A" });
  assert.match(byA({ op: "update", id: "b1", status: "done" }).error ?? "", /^op "update" refused: b1 is a task of another session/); // prettier-ignore
  assert.match(byA({ op: "remove", id: "b1" }).error ?? "", /^op "remove" refused: b1 is a task of another session/); // prettier-ignore
  assert.match(byA({ op: "remove", id: "pin" }).error ?? "", /^op "remove" refused: pin is persistent/); // prettier-ignore
  assert.equal(byA({ op: "update", id: "pin", status: "done" }).error, undefined);
  assert.equal(statusOf("pin"), "done");
  assert.equal(statusOf("b1"), "pending");
  const owner = store.applyTaskOp({ op: "remove", id: "b1" }, NOW, { by: "owner", session: "A" });
  assert.equal(owner.error, undefined, "the owner reaches every task");
});

test("an add stamps the calling session; the clean-up and the straggler sweep of A leave B's tasks", () => {
  seed();
  store.applyTaskOp({ op: "add", title: "new", _by: "dev" }, NOW, { session: "A" });
  const added = store.readTasks().find((t) => t.title === "new");
  assert.equal(added?.session, "A");
  const doneBoard = store.readTasks().map((t) => (t.id === "a1" || t.id === "b1" ? { ...t, status: /** @type {const} */ ("done") } : t)); // prettier-ignore
  store.writeTasks(doneBoard);
  store.pruneDoneTasks("A");
  assert.equal(statusOf("a1"), undefined, "A's done task pruned");
  assert.equal(statusOf("b1"), "done", "B's stays");
  store.writeTasks(store.readTasks().map((t) => (t.id === "b1" ? { ...t, status: /** @type {const} */ ("pending"), agent: "dev" } : t))); // prettier-ignore
  store.closeStragglerTasks(new Set(), false, "A");
  assert.equal(statusOf("b1"), "pending", "B's sub-agent task is not A's straggler");
  assert.equal(added && statusOf(added.id), "done", "A's own straggler closes");
});

test("the owner's pin shares a task with both sessions; close-all in either keeps it; unpin gives it back to its session, or to the page's session when it has none", () => {
  seed();
  /** @param {string} id @param {boolean} persistent @param {string} session */
  const pin = (id, persistent, session) => store.applyTaskOp({ op: "update", id, persistent }, NOW, { by: "owner", session }); // prettier-ignore
  pin("a1", true, "B");
  assert.match(listOf("B"), /\ba1\b/);
  store.closeOpenAgentTasks("main", undefined, "B");
  store.closeOpenAgentTasks("main", undefined, "A");
  assert.equal(statusOf("a1"), "pending");
  pin("a1", false, "B");
  const back = store.readTasks().find((t) => t.id === "a1");
  assert.equal(back?.persistent, undefined);
  assert.equal(back?.session, "A", "back to its own session");
  pin("old", true, "A");
  pin("old", false, "B");
  assert.equal(
    store.readTasks().find((t) => t.id === "old")?.session,
    "B",
    "no session: the page's",
  );
});

test("the server start: a mark of a session with no chat on disk is dropped, so its task and goal are shared", () => {
  seed();
  const board = store.forgetUnknownSessions((id) => id === "A");
  assert.ok(board);
  const t = (/** @type {string} */ id) => store.readTasks().find((x) => x.id === id);
  assert.equal(t("a1")?.session, "A");
  assert.equal(t("b1")?.session, undefined);
  assert.equal(t("gb")?.session, undefined);
  assert.equal(t("f1")?.flow?.session, undefined);
  assert.equal(t("qb")?.askedBy, undefined);
  assert.equal(
    store.forgetUnknownSessions(() => true),
    null,
    "nothing to drop: nothing written",
  );
});

/** The start's clean-up, the function project-server.js calls (#339), over `folders`.
 * @param {string[]} folders */
const startCleanUp = (folders) => store.forgetGoneChats(() => chatIds(folders));

test("project-server.js runs the start's clean-up when it listens (#339)", () => {
  const server = readFileSync(new URL("../../start/project-server.js", import.meta.url), "utf8");
  assert.match(server, /import \{[^}]*\bforgetGoneChats\b[^}]*\} from "\.\.\/features\/tasks\/tasks-store\.chats\.js";/); // prettier-ignore
  assert.match(server, /restoreOtherAtStart\(\);[^}]*\bforgetGoneChats\(\);/s); // prettier-ignore
});

/** The session marks on the board. */
const marks = () => store.readTasks().map((t) => [t.id, t.session, t.askedBy, t.flow?.session]);

/** Run `fn` with console.log caught; the lines it logged. @param {() => void} fn */
function logged(fn) {
  /** @type {string[]} */
  const lines = [];
  const orig = console.log;
  console.log = (...a) => void lines.push(a.join(" "));
  try {
    fn();
  } finally {
    console.log = orig;
  }
  return lines;
}

test("the start with no chat folder found removes no mark and logs one line (#339)", () => {
  seed();
  const before = marks();
  const lines = logged(() => {
    assert.equal(startCleanUp([path.join(scratch, "no-such")]), null);
  });
  assert.deepEqual(marks(), before);
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? "", /no session mark removed/);
});

test("the start with an unreadable chat folder removes no mark and logs one line (#339)", () => {
  seed();
  const shut = path.join(scratch, "shut");
  const open = path.join(scratch, "open");
  mkdirSync(shut, { recursive: true });
  mkdirSync(open, { recursive: true });
  writeFileSync(path.join(shut, "B.jsonl"), "");
  writeFileSync(path.join(open, "A.jsonl"), "");
  const before = marks();
  chmodSync(shut, 0o000);
  try {
    const lines = logged(() => {
      assert.equal(startCleanUp([shut, open]), null);
    });
    assert.equal(lines.length, 1);
  } finally {
    chmodSync(shut, 0o755);
  }
  assert.deepEqual(marks(), before);
});

test("the start with a readable folder removes exactly the marks of chats that are gone (#339)", () => {
  seed();
  const custom = path.join(scratch, "custom");
  const plain = path.join(scratch, "plain");
  mkdirSync(custom, { recursive: true });
  mkdirSync(plain, { recursive: true });
  writeFileSync(path.join(plain, "A.jsonl"), "");
  assert.ok(startCleanUp([custom, plain]));
  const t = (/** @type {string} */ id) => store.readTasks().find((x) => x.id === id);
  assert.equal(t("a1")?.session, "A");
  assert.equal(t("ga")?.session, "A");
  assert.equal(t("b1")?.session, undefined);
  assert.equal(t("qb")?.askedBy, undefined);
});

test("a deleted chat: its tasks and goal go; its issue, card and the persistent task stay, shared", () => {
  seed();
  store.dropChat("B");
  const ids = store.readTasks().map((t) => t.id);
  assert.equal(ids.includes("b1"), false);
  assert.equal(ids.includes("gb"), false);
  for (const id of ["pin", "f1", "qb", "a1", "ga"]) assert.ok(ids.includes(id), id);
  const t = (/** @type {string} */ id) => store.readTasks().find((x) => x.id === id);
  assert.equal(t("pin")?.session, undefined);
  assert.equal(t("qb")?.askedBy, undefined);
  assert.equal(t("a1")?.session, "A");
});

/** The flow's holder, Other answer's session and proof run's session, with what stays beside them.
 * @param {Task[]} list */
const flowMarks = (list) => {
  const f = list[0]?.flow;
  return [f?.session, f?.wait?.other?.session, f?.wait?.other?.words, f?.proofRun?.session, f?.proofRun?.tries]; // prettier-ignore
};

test("the session ids inside a flow (the Other answer's session, the proof run's) move with a renamed chat and go with an unknown one", async () => {
  const { moveSessionMarks, forgetSessions } = await import("./tasks-store.reach.js");
  const deep = flow("f9", "9", "B");
  const f = /** @type {NonNullable<Task["flow"]>} */ (deep.flow);
  const inner = { ...deep, flow: { ...f, at: "waiting-owner", wait: { card: "c", answered: true, other: { words: "go", session: "B" } }, proofRun: { tries: 1, session: "B" } } }; // prettier-ignore
  const moved = moveSessionMarks([inner], "B", "B2");
  assert.ok(moved.changed);
  assert.deepEqual(flowMarks(moved.list), ["B2", "B2", "go", "B2", 1]);
  const gone = forgetSessions([inner], (s) => s === "B").list;
  assert.deepEqual(flowMarks(gone), [undefined, undefined, "go", undefined, 1]);
  assert.equal(moveSessionMarks([inner], "Z", "Y").changed, false);
});
