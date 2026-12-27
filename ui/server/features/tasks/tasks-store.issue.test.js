// #265 slice 4: a repo key (`x#12`) is kept as text on the flow, the objective tag, the wait card and
// a question card, and printed in quotes in a hint; a bare number stays as today. #283: in a
// project whose repos keep their own lists, the repo the orchestrator gives (op "flow" `repo`) names
// the key; no list is searched. Keys are on (MULTI_REPO_KEYS); the project's repos are injected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvedFlowOp, tagIssue } from "./tasks-store.issue.js";
import { start } from "./flow-machine.js";
import { makeTask, markObjective, setFlow, startRules } from "./flow-task.js";
import { issueArg } from "../../../lib/issue-ref.js";
import { withWaitCard } from "./tasks-store.wait.js";
import { presetFields } from "../../../lib/question-preset.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./tasks-store.issue.js").ListRepo} ListRepo */

/** The test repos x, y, z of owner acme, each with its own list. @type {ListRepo[]} */
const XYZ = ["x", "y", "z"].map((name) => ({ name, slug: `acme/${name}` }));

/** An open flow task of key `issue` at `at`. @param {string} id @param {string} issue
 * @param {string} at @param {string} [from] @returns {Task} */
const flowTask = (id, issue, at, from) =>
  /** @type {Task} */ ({
    id,
    title: issue,
    owner: "agent",
    status: "in_progress",
    kind: "flow",
    created: "now",
    flow: { issue, at, ...(from ? { from } : {}), triage: 0, fix: 0, prFix: 0, v: 2 },
  });

/** A context whose project has `repos`, each with its own list; no list is ever read (#283).
 * @param {ListRepo[]} repos */
const ctxOf = (repos) => ({ ctx: { repos: () => repos } });

/** @param {{ op: unknown } | { error: string }} r */
const issueOf = (r) => ("op" in r ? /** @type {{ issue?: unknown }} */ (r.op).issue : undefined);
/** @param {{ op: unknown } | { error: string }} r */
const errorOf = (r) => ("error" in r ? r.error : "");
/** @param {{ op: unknown, rename?: unknown } | { error: string }} r */
const renameOf = (r) => ("rename" in r ? r.rename : undefined);

test("#283 the repo given names the key: repo#N, also for another repo's open flow of N (F2)", () => {
  const { ctx } = ctxOf(XYZ);
  assert.equal(issueOf(resolvedFlowOp([], { op: "flow", issue: 12, repo: "x" }, ctx)), "x#12");
  assert.equal(issueOf(resolvedFlowOp([], { op: "flow", issue: "#12", repo: " X " }, ctx)), "x#12"); // prettier-ignore
  assert.equal(issueOf(resolvedFlowOp([], { op: "flow", issue: "x#12", repo: "x" }, ctx)), "x#12"); // prettier-ignore
  const board = [flowTask("t1", "y#12", "design")];
  assert.equal(issueOf(resolvedFlowOp(board, { op: "flow", issue: 12 }, ctx)), "y#12", "no repo: the one open flow of #12"); // prettier-ignore
  const r = resolvedFlowOp(board, { op: "flow", issue: 12, repo: "x", to: "triage" }, ctx);
  assert.equal(issueOf(r), "x#12", "never y#12");
  assert.equal(renameOf(r), undefined);
});

test("#283 refused: repo in a project of one repo or one shared list", () => {
  for (const repos of [[], [{ name: "x", slug: "acme/x" }]]) {
    const { ctx } = ctxOf(repos);
    assert.equal(
      errorOf(resolvedFlowOp([], { op: "flow", issue: 12, repo: "x" }, ctx)),
      'op "flow" refused: "repo" is given, and this project has one repo or one shared issue list. Send the issue without "repo".',
    );
  }
});

test("#283 refused: a repo the project does not have", () => {
  assert.equal(
    errorOf(resolvedFlowOp([], { op: "flow", issue: 12, repo: "w" }, ctxOf(XYZ).ctx)),
    'op "flow" refused: "repo" "w" is not one of this project\'s repos (x, y, z).',
  );
});

test("#283 refused: x#N with another repo, so an issue's repo never changes (F15)", () => {
  const board = [flowTask("t1", "x#12", "design")];
  assert.equal(
    errorOf(resolvedFlowOp(board, { op: "flow", issue: "x#12", repo: "y" }, ctxOf(XYZ).ctx)),
    'op "flow" refused: issue "x#12" names repo "x", and "repo" is "y": an issue\'s repo never changes. Send the issue\'s own repo.',
  );
});

test("#283 refused: N and repo#N both on the board, the owner removes one (F1)", () => {
  const done = { ...flowTask("t1", "12", "done"), status: /** @type {const} */ ("done") };
  const board = [done, flowTask("t2", "x#12", "design")];
  for (const issue of [12, "x#12"])
    assert.equal(
      errorOf(resolvedFlowOp(board, { op: "flow", issue, repo: "x", to: "plan" }, ctxOf(XYZ).ctx)),
      'op "flow" refused: #12 and x#12 are both on the board. The owner removes the one that is not meant from the board; then send it again.',
    );
});

test("#283 refused: a new bare number with no repo in a project of own lists; nothing is searched", () => {
  assert.equal(
    errorOf(resolvedFlowOp([], { op: "flow", issue: "#12" }, ctxOf(XYZ).ctx)),
    'op "flow" refused: issue #12 names no repo, and this project\'s repos keep their own issue lists (x, y, z). Send its repo with it, e.g. {op:"flow", issue:12, repo:"x"}; ask the owner once if you do not know it.',
  );
});

test("#283 a number-only flow keeps its key until the repo is given; then op flow renames it", () => {
  const { ctx } = ctxOf(XYZ);
  const board = [flowTask("t1", "12", "design")];
  const plain = resolvedFlowOp(board, { op: "flow", issue: 12, to: "plan" }, ctx);
  assert.deepEqual([issueOf(plain), renameOf(plain)], ["12", undefined]);
  assert.equal(issueOf(resolvedFlowOp(board, { op: "next", issue: 12, repo: "x" }, ctx)), "12", "op next reads, never renames"); // prettier-ignore
  const given = resolvedFlowOp(board, { op: "flow", issue: 12, repo: "x", to: "plan" }, ctx);
  assert.equal(issueOf(given), "x#12");
  assert.deepEqual(renameOf(given), { from: "12", to: "x#12", home: "acme/x" });
});

test("a one-repo project, or a flow already on the board: the number stays bare", () => {
  const one = ctxOf([{ name: "x", slug: "acme/x" }]);
  assert.equal(issueOf(resolvedFlowOp([], { op: "flow", issue: 12 }, one.ctx)), "12");
  const many = ctxOf(XYZ);
  const board = [flowTask("t1", "12", "design")];
  assert.equal(issueOf(resolvedFlowOp(board, { op: "flow", issue: 12, to: "plan" }, many.ctx)), "12"); // prettier-ignore
  assert.equal(issueOf(resolvedFlowOp([], { op: "next", issue: 12 }, many.ctx)), "12");
  assert.equal(issueOf(resolvedFlowOp([], { op: "flow", issue: "y#12" }, many.ctx)), "y#12");
});

// The one-repo check with the switch on: the repos read (none, or the one repo) changes no decision.
test("switch on, one-repo project: a bare number keeps its key, a waitsFor stays bare", () => {
  for (const repos of [[], [{ name: "alpha-app", slug: "acme/alpha-app" }]]) {
    const { ctx } = ctxOf(repos);
    assert.equal(issueOf(resolvedFlowOp([], { op: "flow", issue: 12 }, ctx)), "12");
    const board = [flowTask("t1", "12", "design"), flowTask("t2", "5", "build")];
    const op = { op: "flow", issue: "#12", to: "waiting-issue", waitsFor: "#5" };
    const r = resolvedFlowOp(board, op, ctx);
    assert.deepEqual("op" in r ? [r.op.issue, r.op.waitsFor] : r, ["12", "5"]);
  }
});

test("waitsFor is read with the project's repos: x#1 kept in a multi-repo project, refused outside one", () => {
  const board = [flowTask("t1", "y#2", "build"), flowTask("t2", "x#1", "design")];
  const op = { op: "flow", issue: "y#2", to: "waiting-issue", waitsFor: "x#1" };
  const many = ctxOf(XYZ);
  const r = resolvedFlowOp(board, op, many.ctx);
  assert.equal("op" in r && r.op.waitsFor, "x#1");
  const moved = "op" in r ? setFlow(board, r.op, "2026-12-26T10:00:00.000Z") : undefined;
  assert.equal(moved?.error, undefined);
  assert.equal(moved?.list.find((t) => t.id === "t1")?.flow?.waitsFor, "x#1", "the flow machine keeps the checked key"); // prettier-ignore
  const bare = resolvedFlowOp(board, { ...op, waitsFor: 1 }, many.ctx);
  assert.equal("op" in bare && bare.op.waitsFor, "x#1", "a bare 1 finds the one open flow x#1");
  const one = ctxOf([]);
  assert.match(errorOf(resolvedFlowOp([flowTask("t1", "2", "build")], { ...op, issue: 2 }, one.ctx)), /^op "flow" refused: "waitsFor" issue "x#1" names a repo, and this project is not a multi-repo project/); // prettier-ignore
});

test("objective tag: a repo key is kept as text in a multi-repo project; a bare number stays a number", () => {
  const repos = () => ["x", "y", "z"];
  assert.equal(tagIssue("x#84", { repos }), "x#84");
  assert.equal(tagIssue("#84", { repos }), 84);
  assert.equal(tagIssue("x#84", { repos: () => [] }), undefined, "a one-repo project");
  const aim = /** @type {Task} */ ({
    ...flowTask("t9", "", "screening"),
    kind: "objective",
    flow: undefined,
    tag: { shape: "parallel", limit: 2, issues: [{ issue: "x#84" }, { issue: 84 }] },
  });
  const marked = markObjective([aim], "x#84", "done");
  assert.deepEqual(marked[0]?.tag?.issues, [{ issue: "x#84", mark: "done" }, { issue: 84 }]);
  assert.deepEqual(markObjective([aim], "84", "done")[0]?.tag?.issues, [{ issue: "x#84" }, { issue: 84, mark: "done" }]); // prettier-ignore
});

test("start keeps a resolved repo key; a bare number starts as before", () => {
  assert.equal(start("x#12").state?.issue, "x#12");
  assert.equal(start("012").state?.issue, "12");
});

test("the wait card and a question card hold a repo key as text, a bare number as a number", () => {
  const keyed = withWaitCard([flowTask("t1", "x#1", "waiting-owner", "build")], "x#1", "now", "main", "a reason"); // prettier-ignore
  assert.equal(keyed.list.find((t) => t.id === keyed.card)?.issue, "x#1");
  const bare = withWaitCard([flowTask("t1", "7", "waiting-owner", "build")], "7", "now", "main", "a reason"); // prettier-ignore
  assert.equal(bare.list.find((t) => t.id === bare.card)?.issue, 7);
  assert.equal(presetFields({ issue: "x#12" }).issue, "x#12");
  assert.equal(presetFields({ issue: "12" }).issue, 12);
});

test("an ASYNC TODO that names a repo key is titled by issueTitle: x#3, once; a number as #3", () => {
  const todo = (/** @type {string | number} */ issue, /** @type {string} */ title) =>
    makeTask([], { owner: "user", title, issue }, "now");
  assert.equal(todo("x#3", "check it").title, "x#3: check it");
  assert.equal(todo("x#3", "x#3: check it").title, "x#3: check it");
  assert.equal(todo("x#3", "x#3: check it").issue, "x#3");
  assert.equal(todo(3, "check it").title, "#3: check it");
});

test('hints print a repo key in quotes ("x#3") and a bare number as today', () => {
  assert.equal(issueArg("x#3"), '"x#3"');
  assert.equal(issueArg("3"), "3");
  assert.match(String(startRules("x#3", "build").error), /x#3 has no approved Design\. Start at Design with \{op:"flow", issue:"x#3", to:"design"\}/); // prettier-ignore
  assert.match(String(startRules("3", "build").error), /#3 has no approved Design\. Start at Design with \{op:"flow", issue:3, to:"design"\}/); // prettier-ignore
});
