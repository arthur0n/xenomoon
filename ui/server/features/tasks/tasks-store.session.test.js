// #271 slice 1, one issue, one session: an agent's move keeps its session as `flow.session`; while
// that session is live, another session's move, slice mark, op next and publish on the issue are
// refused naming it. A gone session frees the issue; an old flow (no session) goes to the first
// mover; the owner's card answer passes from any session and sets nothing. The real store over a
// temp project dir (GAME_DIR set before the dynamic import); live sessions are the real registry's.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";
import { dropLive, registerLive, trackSession, untrackSession } from "../../core/registry.js";

after(asProjectServer(undefined));

const scratch = realpathSync(testTempDir("xeno-session-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { publishTool } = await import("../../mcp-tools/publish-run-test-support.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../core/connection.js").LiveSession} LiveSession */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-26T00:00:00.000Z";
const W = "waiting-owner";
const WHY = "The owner must choose.";

/** A live session in the registry with SDK id `id` (#327: the board names it by its id) and its
 * last line. @param {string} id */
const live = (id) => /** @type {LiveSession} */ (/** @type {unknown} */ ({ key: `key-${id}`, id, lastLine: `session ${id} at work` })); // prettier-ignore
const A = live("A");
const B = live("B");
/** Session `ls` ends: out of the registry. @param {LiveSession} ls */
const end = (ls) => {
  untrackSession(ls);
  dropLive(/** @type {string} */ (ls.id));
};

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
  for (const ls of [A, B]) {
    trackSession(ls);
    registerLive(/** @type {string} */ (ls.id), ls);
  }
});

/** One open flow task per entry, at Build unless `at` says otherwise.
 * @param {{ issue: string, session?: string, at?: string }[]} flows */
function seed(flows) {
  mkdirSync(dir, { recursive: true });
  const tasks = flows.map((f, i) => ({
    id: `t${i + 1}`,
    title: `#${f.issue}`,
    owner: "agent",
    status: "in_progress",
    kind: "flow",
    created: NOW,
    flow: { issue: f.issue, at: f.at ?? "build", triage: 0, fix: 0, prFix: 0, ...(f.session ? { session: f.session } : {}) }, // prettier-ignore
  }));
  writeFileSync(tasksFile, JSON.stringify(tasks));
}
const raw = () => readFileSync(tasksFile, "utf8");
/** The flow state of `issue` on the board file. @param {string} issue */
const flowOf = (issue) => {
  const parsed = /** @type {unknown} */ (JSON.parse(raw()));
  return /** @type {Task[]} */ (parsed).find((t) => t.flow?.issue === issue)?.flow;
};
/** Session `key`'s op on the board. @param {string} key
 * @param {Parameters<typeof store.applyTaskOp>[0]} op */
const by = (key, op) => store.applyTaskOp({ _by: "main", ...op }, NOW, { session: key });
const HELD = /^op "(flow|next)" refused: #1 is held by session A \("session A at work"\), which works on it now\. .*the owner stops or closes that session/; // prettier-ignore

test("an old flow with no session goes to the first session that moves it", () => {
  seed([{ issue: "1" }]);
  const r = by("A", { op: "flow", issue: 1, to: W, why: WHY });
  assert.equal(r.error, undefined);
  assert.equal(flowOf("1")?.session, "A");
});

test("A holds #1: B's move, slice mark and op next are refused naming A, nothing written; B moves #2 at the same time", () => {
  seed([{ issue: "1", session: "A" }, { issue: "2" }]);
  const before = raw();
  assert.match(by("B", { op: "flow", issue: 1, to: W, why: WHY }).error ?? "", HELD);
  assert.match(by("B", { op: "flow", issue: 1, slice: 1 }).error ?? "", HELD);
  assert.match(by("B", { op: "next", issue: 1 }).error ?? "", HELD);
  assert.equal(raw(), before);
  const two = by("B", { op: "flow", issue: 2, to: W, why: WHY });
  assert.equal(two.error, undefined);
  assert.equal(flowOf("2")?.session, "B");
  assert.equal(by("A", { op: "next", issue: 1 }).error, undefined, "A's own issue stays A's");
  assert.equal(flowOf("1")?.session, "A");
});

test("A gone: B takes #1 with its next move", () => {
  seed([{ issue: "1", session: "A" }]);
  end(A);
  const r = by("B", { op: "flow", issue: 1, to: W, why: WHY });
  assert.equal(r.error, undefined);
  assert.equal(flowOf("1")?.session, "B");
});

test("the owner's card answer on A's issue passes from B's page and sets nothing", () => {
  seed([{ issue: "1", session: "A" }]);
  assert.equal(by("A", { op: "flow", issue: 1, to: W, why: WHY }).error, undefined);
  const card = store.openWaitCard(store.readTasks(), 1);
  assert.ok(card);
  const r = store.applyTaskOp({ op: "update", id: card.id, answer: "Go on at Build" }, NOW, { by: "owner", session: "B" }); // prettier-ignore
  assert.equal(r.error, undefined);
  assert.equal(flowOf("1")?.at, "build");
  assert.equal(flowOf("1")?.session, "A");
});

test("publish: B's call on A's issue is refused naming A before any part runs", async () => {
  seed([{ issue: "1", session: "A", at: "publish" }]);
  /** @type {string[]} */ const ran = [];
  const parts = new Proxy({}, { get: (_t, name) => ({ name, run: () => (ran.push(String(name)), { ok: true }) }) }); // prettier-ignore
  const deps = /** @type {import("../../mcp-tools/publish-tool.js").PublishDeps} */ (/** @type {unknown} */ ({ parts, now: () => NOW })); // prettier-ignore
  const t = publishTool(() => {}, deps, "B");
  const res = /** @type {{ content: { text: string }[] }} */ (await t.handler({ issue: 1, retry: undefined }, {})); // prettier-ignore
  assert.match(res.content[0]?.text ?? "", /^publish refused: #1 is held by session A .*Nothing was run\./); // prettier-ignore
  assert.deepEqual(ran, []);
});

test("a repo key: x#1 held by A is refused for B naming A and x#1, free for A and once A is gone", () => {
  const list = /** @type {Task[]} */ ([{ id: "t1", title: "x#1", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: { issue: "x#1", at: "build", triage: 0, fix: 0, session: "A" } }]); // prettier-ignore
  assert.match(store.heldRefusalFor(list, "x#1", "B", `op "flow"`) ?? "", /^op "flow" refused: x#1 is held by session A /); // prettier-ignore
  assert.equal(store.heldRefusalFor(list, "x#1", "A", `op "flow"`), undefined);
  end(A);
  assert.equal(store.heldRefusalFor(list, "x#1", "B", `op "flow"`), undefined);
});

// #271 fix round 1.
const { guardHeld } = await import("../../mcp-tools/held-guard.js");
const { makeDesignTool } = await import("../../mcp-tools/design-tool.js");
const { renderRecord } = await import("../../../lib/issue-kinds.js");

test("B's update or remove of A's goal is refused naming A, also once A's chat is closed (#327); B's own goal and the owner pass", () => {
  mkdirSync(dir, { recursive: true });
  const goal = (/** @type {string} */ id, /** @type {string} */ session) => ({ id, title: id, owner: "user", status: "in_progress", kind: "objective", created: NOW, session }); // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([goal("ga", "A"), goal("gb", "B")]));
  const before = raw();
  const GOAL_HELD =
    /^op "(update|remove)" refused: ga is the goal of session A \("session A at work"\)/;
  assert.match(by("B", { op: "update", id: "ga", status: "done" }).error ?? "", GOAL_HELD);
  assert.match(by("B", { op: "update", id: "ga", title: "renamed" }).error ?? "", GOAL_HELD);
  assert.match(by("B", { op: "remove", id: "ga" }).error ?? "", GOAL_HELD);
  assert.equal(raw(), before);
  assert.equal(by("B", { op: "update", id: "gb", title: "goal B" }).error, undefined);
  assert.equal(by("A", { op: "update", id: "ga", title: "goal A" }).error, undefined);
  const owner = store.applyTaskOp({ op: "update", id: "ga", status: "done" }, NOW, { by: "owner", session: "B" }); // prettier-ignore
  assert.equal(owner.error, undefined);
  end(A);
  assert.match(by("B", { op: "remove", id: "ga" }).error ?? "", /^op "remove" refused: ga is the goal of session A, whose chat is closed\./); // prettier-ignore
});

test("a write tool on A's issue (design publish) is refused for B naming A before it runs; A's own call runs", async () => {
  seed([{ issue: "1", session: "A", at: "design" }]);
  const callers = { take: () => "main", push: () => {}, pending: () => [] };
  const design = (/** @type {string} */ key) => guardHeld([makeDesignTool(async () => ({}), () => {}, callers)], key)[0]; // prettier-ignore
  /** Session `key`'s design publish of #1, its answer. @param {string} key */
  const call = async (key) => {
    const t = design(key);
    assert.ok(t);
    const args = /** @type {Parameters<typeof t.handler>[0]} */ (/** @type {unknown} */ ({ op: "publish", issue: 1 })); // prettier-ignore
    const res = /** @type {{ content: { text: string }[] }} */ (await t.handler(args, {}));
    return res.content[0]?.text ?? "";
  };
  const before = raw();
  assert.match(await call("B"), /^design op "publish" refused: #1 is held by session A .*Nothing was written\.$/); // prettier-ignore
  assert.equal(raw(), before);
  assert.doesNotMatch(await call("A"), /held by session/);
});

test("pr_comments on A's issue is refused for B before it runs, nothing saved; A's own call saves", async () => {
  seed([{ issue: "1", session: "A", at: "fix" }]);
  const { makePrCommentsTool } = await import("../../mcp-tools/pr-comments-tool.js");
  let saved = 0;
  const deps = {
    readPause: () => null,
    readPrComments: async () => ({ ok: /** @type {const} */ (true), prs: [], codeDir: dir }),
    writeComments: () => (saved++, { list: [] }),
    send: () => {},
  };
  /** Session `key`'s pr_comments call on #1, its answer. @param {string} key */
  const call = async (key) => {
    const t = guardHeld([makePrCommentsTool(() => {}, /** @type {never} */ (deps))], key)[0];
    assert.ok(t);
    const args = /** @type {Parameters<typeof t.handler>[0]} */ (/** @type {unknown} */ ({ issue: 1 })); // prettier-ignore
    const res = /** @type {{ content: { text: string }[] }} */ (await t.handler(args, {}));
    return res.content[0]?.text ?? "";
  };
  assert.match(await call("B"), /^pr_comments refused: #1 is held by session A .*Nothing was written\.$/); // prettier-ignore
  assert.equal(saved, 0);
  assert.doesNotMatch(await call("A"), /held by session/);
  assert.equal(saved, 1);
});

const REPO = "alpha-site/issues";
/** gh readers of #1 on REPO whose newest proof comment says failed. */
const failedProof = {
  repo: () => REPO,
  now: () => 0,
  gh: (/** @type {string[]} */ args) => {
    const body = renderRecord("proof", { result: "failed", step: "s", expected: "e", shown: "x" }, { issue: 1, repo: REPO }); // prettier-ignore
    if (args[0] === "api") return JSON.stringify([[{ id: 1, body }]]);
    return args[1] === "view" ? JSON.stringify({ state: "OPEN" }) : "";
  },
};
/** The Done flow of #1, held by A. */
const doneOfA = () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(tasksFile, JSON.stringify([{ id: "t1", title: "#1 · done", owner: "agent", status: "done", kind: "flow", created: NOW, flow: { issue: "1", at: "done", triage: 0, fix: 0, prFix: 0, v: 2, session: "A" } }])); // prettier-ignore
};
const TO_FAILED = { op: "flow", issue: 1, to: "proof-failed", _by: "main" };

test("B reopens A's Done #1 for Proof failed: B holds it and moves on; a reopen with no session keeps A", () => {
  doneOfA();
  assert.equal(store.applyTaskOp(TO_FAILED, NOW, { session: "B" }, failedProof).error, undefined);
  assert.equal(flowOf("1")?.session, "B");
  assert.equal(by("B", { op: "next", issue: 1 }).error, undefined);
  doneOfA();
  assert.equal(store.applyTaskOp(TO_FAILED, NOW, {}, failedProof).error, undefined);
  assert.equal(flowOf("1")?.session, "A");
});

test("B reopens #1 whose Done task left the board: the new flow is B's", () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(tasksFile, "[]");
  assert.equal(store.applyTaskOp(TO_FAILED, NOW, { session: "B" }, failedProof).error, undefined);
  assert.equal(flowOf("1")?.session, "B");
});

// #271 slice 2, each session keeps its own goal.
const { moreWorkLine, placesTaken } = await import("./more-work.js");
const { objectiveLines } = await import("./flow-objective.js");
/** The open goals on the board file. */
const goals = () => store.readTasks().filter((t) => t.kind === "objective" && t.status !== "done");
/** A parallel tag of `issues`, `limit` at once. @param {number[]} issues @param {number} [limit] */
const tagOf = (issues, limit = 3) => ({ shape: "parallel", limit, issues });

test("A and B each set a goal: both stay open, each reads its own in summarize and op next; A closing its goal leaves B's", () => {
  seed([]);
  assert.equal(by("A", { op: "objective", title: "goal A", tag: tagOf([1]) }).error, undefined);
  assert.equal(by("B", { op: "objective", title: "goal B" }).error, undefined);
  assert.deepEqual(goals().map((t) => [t.title, t.session]), [["goal A", "A"], ["goal B", "B"]]); // prettier-ignore
  const list = store.readTasks();
  assert.match(store.summarize(list, "A"), /^OBJECTIVE: goal A\n#1 start/);
  assert.match(store.summarize(list, "B"), /^OBJECTIVE: goal B\n\d/);
  // op next with no issue: A's goal has a tag (its lines), B's has none (an issue is asked for).
  assert.match(by("A", { op: "next" }).info ?? "", /is under OBJECTIVE/);
  assert.match(by("B", { op: "next" }).error ?? "", /^op "next" refused/);
  assert.equal(by("A", { op: "objective", status: "done" }).error, undefined);
  assert.deepEqual(
    goals().map((t) => t.title),
    ["goal B"],
  );
});

test("#327: a goal whose chat is closed stays its own: B's goal is set beside it, and A reopened reads its goal again", () => {
  seed([]);
  by("A", { op: "objective", title: "goal A" });
  const id = goals()[0]?.id;
  end(A);
  by("B", { op: "objective", title: "goal B" });
  assert.deepEqual(
    goals().map((t) => [t.title, t.session]),
    [["goal A", "A"], ["goal B", "B"]], // prettier-ignore
  );
  assert.equal(goals()[0]?.id, id);
  assert.match(store.summarize(store.readTasks(), "A"), /^OBJECTIVE: goal A\n/);
});

test("an old goal with no session is replaced as today, and taken by the session that sets it", () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(tasksFile, JSON.stringify([{ id: "t1", title: "old goal", owner: "user", status: "in_progress", kind: "objective", created: NOW }])); // prettier-ignore
  assert.match(store.summarize(store.readTasks(), "A"), /^OBJECTIVE: old goal/);
  by("A", { op: "objective", title: "goal A" });
  assert.deepEqual(
    goals().map((t) => [t.id, t.title, t.session]),
    [["t1", "goal A", "A"]],
  );
});

test("B setting its own goal closes a shared goal beside it and leaves A's", () => {
  mkdirSync(dir, { recursive: true });
  const goal = (/** @type {string} */ id, /** @type {string} */ session = "") => ({ id, title: id, owner: "user", status: "in_progress", kind: "objective", created: NOW, ...(session ? { session } : {}) }); // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([goal("old"), goal("ga", "A"), goal("gb", "B")]));
  by("B", { op: "objective", title: "goal B" });
  assert.deepEqual(
    goals().map((t) => [t.id, t.title]),
    [
      ["ga", "ga"],
      ["gb", "goal B"],
    ],
  );
});

test("the at-once count for B ignores the issues A holds", () => {
  seed([{ issue: "1", session: "A" }, { issue: "2", session: "A", at: "review" }, { issue: "3", session: "B", at: "direction" }]); // prettier-ignore
  const list = store.readTasks();
  assert.equal(placesTaken(list, false), 3);
  assert.equal(placesTaken(list, false, "B"), 1);
  const more = moreWorkLine({ op: "next", issue: 3, list, key: "B", now: NOW, paused: false, buildOutside: false }); // prettier-ignore
  assert.match(more ?? "", /^MORE WORK: 2 of 3 places are free/);
  const goal = { id: "g", title: "goal B", owner: "user", status: "in_progress", kind: "objective", created: NOW, session: "B", tag: { shape: "parallel", limit: 2, issues: [{ issue: 3 }, { issue: 4 }] } }; // prettier-ignore
  const lines = objectiveLines([...list, /** @type {Task} */ (goal)], { buildOutside: false, stop: null }, "B"); // prettier-ignore
  assert.match(lines?.[1] ?? "", /^#4 start/);
});
