// refuseQuestion (#165): one effective issue for both gates; the review-comments gate after
// questionGate; questionGate again after the GitHub read. Board and gate are injected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

process.env.GAME_DIR = testTempDir("xeno-qgate-");
const { refuseQuestion } = await import("./question-gate.js");
const { commentsGate } = await import("./pr-comments.gate.js");
const { FLOW_VERSION } = await import("../features/tasks/flow-task.js");

/** @typedef {import("../../lib/types.js").Task} Task */

/** A flow task of `issue` at `at`. @param {string} issue @param {string} at @returns {Task} */
const flow = (issue, at) => ({
  id: `f${issue}`,
  title: `#${issue} · ${at}`,
  owner: "agent",
  status: "pending",
  kind: "flow",
  created: "2026-12-13T00:00:00.000Z",
  flow: { issue, at, triage: 0, fix: 0, placed: at, v: FLOW_VERSION },
});

/** A question with a log that keeps its lines. @param {Partial<Parameters<typeof refuseQuestion>[0]>} [over] */
function ask(over = {}) {
  /** @type {unknown[][]} */ const logged = [];
  /** @type {import("../core/connection.js").LiveSession["log"]} */
  const log = (...a) => void logged.push(a);
  const q = { issue: undefined, toolName: /** @type {const} */ ("mcp__ui__ask"), agent: "a", question: "Q?", log, ...over }; // prettier-ignore
  return { q, logged };
}

/** A comments gate that counts its calls and answers `r`. @param {Awaited<ReturnType<typeof commentsGate>>} r */
function fakeGate(r) {
  /** @type {string[]} */ const issues = [];
  /** @type {typeof commentsGate} */
  const gate = async (a) => (issues.push(a.issue), r);
  return { gate, issues };
}

/** @param {unknown} r */
const textOf = (r) => /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";

test("an inferred issue at an owner stop with an unresolved comment and no table: refused, logged as pr-comments", async () => {
  const { q, logged } = ask();
  /** @type {string[]} */ const read = [];
  /** @type {typeof commentsGate} */
  const real = (a) =>
    commentsGate({
      ...a,
      read: async ({ issue }) => (read.push(String(issue)), { ok: true, codeDir: "/c", prs: [{ pr: 7, head: "abc", comments: [{ pr: 7, commentId: "C1", threadId: "T1", author: "bot", path: "a.js", line: 1, outdated: false, body: "b", bodySha: "s" }] }] }), // prettier-ignore
    });
  const r = await refuseQuestion(q, { readTasks: () => [flow("165", "design")], readComments: () => null, commentsGate: real }); // prettier-ignore
  assert.equal(r?.isError, true);
  assert.match(textOf(r), /mcp__ui__pr_comments/);
  assert.deepEqual(read, ["165"]);
  assert.equal(logged.length, 1);
  assert.deepEqual(logged[0]?.[1], { type: "question-refused", toolName: "mcp__ui__ask", agent: "a", issue: "165", why: "pr-comments", question: "Q?" }); // prettier-ignore
});

test("#265: a number two open flows share is refused with the resolver's reason; the comments gate is not called", async () => {
  const { q, logged } = ask({ issue: "#42" });
  const { gate, issues } = fakeGate({ ok: true });
  const r = await refuseQuestion(q, { readTasks: () => [flow("x#42", "build"), flow("y#42", "build")], commentsGate: gate }); // prettier-ignore
  assert.match(textOf(r), /^question refused: issue #42 names 2 open flows \(x#42, y#42\)/);
  assert.deepEqual(issues, []);
  assert.equal(/** @type {{ issue?: string } | undefined} */ (logged[0]?.[1])?.issue, "42");
});

test("the board moved during the GitHub read: the second questionGate refuses with the flow message", async () => {
  const { q } = ask({ issue: 165 });
  const boards = [[flow("165", "design")], [flow("165", "build")]];
  const { gate, issues } = fakeGate({ ok: true });
  const r = await refuseQuestion(q, { readTasks: () => boards.shift() ?? [], commentsGate: gate });
  assert.deepEqual(issues, ["165"]);
  assert.match(textOf(r), /#165 is at .*not an owner stop/);
});

test("a setup preset with no issue, while one issue is mid-work: passes, the comments gate is not called", async () => {
  const { q } = ask({ preset: "develop" });
  const { gate, issues } = fakeGate({ ok: false, message: "no" });
  assert.equal(await refuseQuestion(q, { readTasks: () => [flow("84", "build")], commentsGate: gate }), undefined); // prettier-ignore
  assert.deepEqual(issues, []);
});

test("no effective issue (none named, none open): the comments gate is not called", async () => {
  const { q } = ask();
  const { gate, issues } = fakeGate({ ok: false, message: "no" });
  assert.equal(await refuseQuestion(q, { readTasks: () => [], commentsGate: gate }), undefined);
  assert.deepEqual(issues, []);
});

test("#216: two open issues, no issue named: the main session's question passes; a sub-agent's is refused and logged", async () => {
  const board = () => [flow("84", "design"), flow("85", "build")];
  const { gate, issues } = fakeGate({ ok: false, message: "no" });
  const main = ask({ agent: "main" });
  assert.equal(await refuseQuestion(main.q, { readTasks: board, commentsGate: gate }), undefined);
  assert.deepEqual(main.logged, []);
  assert.deepEqual(issues, []);
  for (const agent of ["background", "xenomoon:qa"]) {
    const sub = ask({ agent });
    const r = await refuseQuestion(sub.q, { readTasks: board, commentsGate: gate });
    assert.match(textOf(r), /names no issue and 2 issues are open/, agent);
    assert.equal(/** @type {{ agent?: string }} */ (sub.logged[0]?.[1])?.agent, agent);
  }
});

test("#327: a question of session A that names no issue counts only A's issues and the free ones, not open B's", async () => {
  const { registerLive, dropLive } = await import("../core/registry.js");
  registerLive("B", /** @type {never} */ ({ key: "key-B", id: "B" }));
  try {
    const held = flow("84", "build");
    held.flow = { ...held.flow, issue: "84", at: "build", triage: 0, fix: 0, session: "B" };
    const board = () => [held, flow("85", "design")];
    const { gate, issues } = fakeGate({ ok: true });
    const { q } = ask({ agent: "background", session: "A" });
    assert.equal(await refuseQuestion(q, { readTasks: board, commentsGate: gate }), undefined);
    assert.deepEqual(issues, ["85"], "judged as the one issue A may work on");
    const named = ask({ agent: "background", session: "A", issue: 84 });
    assert.match(textOf(await refuseQuestion(named.q, { readTasks: board, commentsGate: gate })), /#84 is at/); // prettier-ignore
  } finally {
    dropLive("B");
  }
});

test("a named issue at an owner stop with every comment judged: allowed", async () => {
  const { q, logged } = ask({ issue: "165" });
  const { gate, issues } = fakeGate({ ok: true });
  assert.equal(await refuseQuestion(q, { readTasks: () => [flow("165", "design")], commentsGate: gate }), undefined); // prettier-ignore
  assert.deepEqual(issues, ["165"]);
  assert.deepEqual(logged, []);
});

test("#191: the project's build setting reaches questionGate: outside Build says it waits for its commit; the hub's says waiting-owner", async () => {
  const dir = testTempDir("xeno-qgate-out-");
  mkdirSync(path.join(dir, ".xenomoon"));
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ build: "outside" })); // prettier-ignore
  const deps = { readTasks: () => [flow("191", "build")], commentsGate: fakeGate({ ok: true }).gate }; // prettier-ignore
  const out = await refuseQuestion(ask({ issue: 191 }).q, { ...deps, projectDir: dir });
  assert.match(textOf(out), /waits for its commit on main/);
  const hub = await refuseQuestion(ask({ issue: 191 }).q, deps);
  assert.match(textOf(hub), /waiting-owner/);
});

// #269, #333: a schema-change yes is never asked of the owner; a question for a missing fact passes.
const DB_YES = "May I apply the database migration now? I need your approval.";
const RULE = /a schema change is never asked of the owner: his yes to the Design covers it\. A change of records is asked on its own record card/; // prettier-ignore

test("#269: a schema-yes ask or form at Waiting for the owner is refused with the rule before the issue checks; logged as db-ask", async () => {
  for (const toolName of /** @type {const} */ (["mcp__ui__ask", "mcp__ui__form"])) {
    const { q, logged } = ask({ issue: 84, toolName, texts: ["Title", DB_YES] });
    const { gate, issues } = fakeGate({ ok: true });
    const r = await refuseQuestion(q, { readTasks: () => [flow("84", "waiting-owner")], commentsGate: gate }); // prettier-ignore
    assert.equal(r?.isError, true, toolName);
    assert.match(textOf(r), RULE, toolName);
    assert.match(textOf(r), /A missing fact is asked as that fact, without asking a yes/, toolName);
    assert.deepEqual(issues, [], toolName);
    assert.equal(/** @type {{ why?: string }} */ (logged[0]?.[1])?.why, "db-ask", toolName);
  }
});

test("#269: a schema-yes ask with no issue and no open flow is refused too", async () => {
  const { q } = ask({ texts: [DB_YES] });
  const r = await refuseQuestion(q, { readTasks: () => [], commentsGate: fakeGate({ ok: true }).gate }); // prettier-ignore
  assert.match(textOf(r), RULE);
  assert.doesNotMatch(textOf(r), /\bCI\b|by hand/, "the refusal does not say who applies it");
});

test("#269: a question for a missing fact passes; a preset ask and an issue at Direction or Design pass", async () => {
  const deps = (/** @type {string} */ at) => ({ readTasks: () => [flow("84", at)], commentsGate: fakeGate({ ok: true }).gate }); // prettier-ignore
  const fact = ask({ issue: 84, texts: ["Which database host holds the staging data?"] }).q;
  assert.equal(await refuseQuestion(fact, deps("waiting-owner")), undefined);
  const preset = ask({ issue: 84, preset: "how-far", texts: [DB_YES] }).q;
  assert.equal(await refuseQuestion(preset, deps("waiting-owner")), undefined);
  for (const at of ["direction", "design"]) {
    assert.equal(await refuseQuestion(ask({ issue: 84, texts: [DB_YES] }).q, deps(at)), undefined, at); // prettier-ignore
  }
});

test("#333: the schema word and the yes word count only inside one question; the joined owner text is not read", async () => {
  const deps = { readTasks: () => [], commentsGate: fakeGate({ ok: true }).gate };
  const split = ask({ text: `The database schema text\n${DB_YES}`, texts: ["Approve the CLAUDE.md text?\nApprove", "Which schema file?"] }).q; // prettier-ignore
  assert.equal(await refuseQuestion(split, deps), undefined);
  const one = ask({ texts: ["Which file?", "May I apply the migration?\nYes"] }).q;
  assert.match(textOf(await refuseQuestion(one, deps)), RULE);
});

test("#269: a title-only flow task (no flow property) at Direction or Design passes a database-yes question", async () => {
  for (const [name, at] of /** @type {const} */ ([
    ["Direction", "direction"],
    ["Design", "design"],
  ])) {
    const { flow: _, ...rest } = flow("84", at);
    const task = { ...rest, title: `#84 · ${name} · triage 0/2 · fix 0/3` };
    const deps = { readTasks: () => [task], commentsGate: fakeGate({ ok: true }).gate };
    assert.equal(await refuseQuestion(ask({ issue: 84, texts: [DB_YES] }).q, deps), undefined, name); // prettier-ignore
  }
});

// #331: no card offers an issue only for CLAUDE.md, .gitignore or library entries.
const T7 = "The rules file must change. Open an issue to add the worktree rule to CLAUDE.md?";
const T8 = "Yes: open issue #12 and a pull request for the CLAUDE.md and library entries";

test("#331: both reported cards are refused, with or without an issue number, logged as setup-issue", async () => {
  const deps = { readTasks: () => [flow("12", "design")], commentsGate: fakeGate({ ok: true }).gate }; // prettier-ignore
  for (const over of [
    { question: T7 },
    { question: "Go on?", text: T8 },
    { issue: 12, question: T7 },
    { issue: 12, question: "Q?", text: T8 },
  ]) {
    // prettier-ignore
    const { q, logged } = ask(over);
    const r = await refuseQuestion(q, deps);
    assert.match(textOf(r), /^question refused: A change only to CLAUDE\.md, \.gitignore or library entries gets no issue of its own/); // prettier-ignore
    assert.equal(/** @type {{ why?: string }} */ (logged[0]?.[1])?.why, "setup-issue");
  }
});

test("#331: asking to add the change to the current issue passes", async () => {
  const deps = { readTasks: () => [flow("12", "design")], commentsGate: fakeGate({ ok: true }).gate }; // prettier-ignore
  const q = ask({ issue: 12, question: "Add the CLAUDE.md change to issue #12, in its contract?" }).q; // prettier-ignore
  assert.equal(await refuseQuestion(q, deps), undefined);
});

test("an inferred issue that changes during the GitHub read (A closes, B is the sole open one): refused, ask again", async () => {
  const { q, logged } = ask();
  const boards = [[flow("165", "design")], [flow("166", "design")]];
  const { gate, issues } = fakeGate({ ok: true });
  const r = await refuseQuestion(q, { readTasks: () => boards.shift() ?? [], commentsGate: gate });
  assert.deepEqual(issues, ["165"]);
  assert.equal(r?.isError, true);
  assert.equal(textOf(r), "question refused: the board changed during the check; ask again.");
  assert.equal(/** @type {{ why?: string }} */ (logged[0]?.[1])?.why, "board-moved");
});
