// #265 slice 4: a repo key (`x#12`) is kept as text on the flow, the objective tag, the wait card and
// a question card, and printed in quotes in a hint; a bare number stays as today. A NEW flow with a
// bare number in a project whose repos keep their own lists gets its repo from the lists (read once,
// one deadline). Keys are on (MULTI_REPO_KEYS); repos and list reads are injected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvedFlowOp, tagIssue } from "./tasks-store.issue.js";
import { findIssueHome, ghIssueIn } from "./issue-lists.js";
import { start } from "./flow-machine.js";
import { makeTask, markObjective, setFlow, startRules } from "./flow-task.js";
import { issueArg } from "../../../lib/issue-ref.js";
import { withWaitCard } from "./tasks-store.wait.js";
import { presetFields } from "../../../lib/question-preset.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./issue-lists.js").ListRepo} ListRepo */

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

/** A context with `repos` and lists holding `lists[slug]` (a state, or "fail" to throw);
 * `reads` counts the list reads. @param {ListRepo[]} repos @param {Record<string, string>} lists */
function ctxOf(repos, lists) {
  const reads = /** @type {string[]} */ ([]);
  /** @type {import("./issue-lists.js").IssueIn} */
  const issueIn = (slug) => {
    reads.push(slug);
    if (lists[slug] === "fail") throw new Error("HTTP 502");
    return lists[slug] ?? null;
  };
  const ctx = {
    repos: () => repos,
    home: (/** @type {string} */ n, /** @type {ListRepo[]} */ r) => findIssueHome(n, r, { issueIn }), // prettier-ignore
  };
  return { ctx, reads };
}

/** @param {{ op: unknown } | { error: string }} r */
const issueOf = (r) => ("op" in r ? /** @type {{ issue?: unknown }} */ (r.op).issue : undefined);
/** @param {{ op: unknown } | { error: string }} r */
const errorOf = (r) => ("error" in r ? r.error : "");

test("new flow, bare N in one list only: the flow is created as x#N, each list read once", () => {
  const { ctx, reads } = ctxOf(XYZ, { "acme/x": "OPEN" });
  assert.equal(issueOf(resolvedFlowOp([], { op: "flow", issue: 12 }, ctx)), "x#12");
  assert.deepEqual(reads, ["acme/x", "acme/y", "acme/z"]);
});

test("new flow, bare N in two lists: refused naming both, so the agent asks once", () => {
  const { ctx } = ctxOf(XYZ, { "acme/x": "OPEN", "acme/y": "OPEN" });
  assert.equal(
    errorOf(resolvedFlowOp([], { op: "flow", issue: "#12" }, ctx)),
    'op "flow" refused: issue #12 is in 2 issue lists: x#12 (open), y#12 (open). Ask the owner once which repo is meant, then send that key, e.g. {op:"flow", issue:"x#12"}.',
  );
});

test("new flow, bare N open in one list and closed in another: refused, naming the closed one", () => {
  const { ctx } = ctxOf(XYZ, { "acme/x": "OPEN", "acme/z": "CLOSED" });
  assert.match(
    errorOf(resolvedFlowOp([], { op: "flow", issue: 12 }, ctx)),
    /^op "flow" refused: issue #12 is in 2 issue lists: x#12 \(open\), z#12 \(closed\)\./,
  );
});

test("new flow, a list that cannot be read: refused, naming the repo; nothing is guessed", () => {
  const { ctx } = ctxOf(XYZ, { "acme/x": "OPEN", "acme/y": "fail" });
  assert.match(
    errorOf(resolvedFlowOp([], { op: "flow", issue: 12 }, ctx)),
    /^op "flow" refused: issue #12: the issue list of repo y \(acme\/y\) could not be read \(HTTP 502\)/,
  );
});

test("a one-repo project, or a flow already on the board: no list is read, the number stays bare", () => {
  const one = ctxOf([{ name: "x", slug: "acme/x" }], { "acme/x": "OPEN" });
  assert.equal(issueOf(resolvedFlowOp([], { op: "flow", issue: 12 }, one.ctx)), "12");
  assert.deepEqual(one.reads, []);
  const many = ctxOf(XYZ, { "acme/x": "OPEN" });
  const board = [flowTask("t1", "12", "design")];
  assert.equal(issueOf(resolvedFlowOp(board, { op: "flow", issue: 12, to: "plan" }, many.ctx)), "12"); // prettier-ignore
  assert.equal(issueOf(resolvedFlowOp([], { op: "next", issue: 12 }, many.ctx)), "12");
  assert.equal(issueOf(resolvedFlowOp([], { op: "flow", issue: "y#12" }, many.ctx)), "y#12");
  assert.deepEqual(many.reads, []);
});

// The one-repo check with the switch on: the repos read (none, or the one repo) changes no decision.
test("switch on, one-repo project: a bare number keeps its key, no list is read, a waitsFor stays bare", () => {
  for (const repos of [[], [{ name: "alpha-app", slug: "acme/alpha-app" }]]) {
    const { ctx, reads } = ctxOf(repos, { "acme/alpha-app": "OPEN" });
    assert.equal(issueOf(resolvedFlowOp([], { op: "flow", issue: 12 }, ctx)), "12");
    const board = [flowTask("t1", "12", "design"), flowTask("t2", "5", "build")];
    const op = { op: "flow", issue: "#12", to: "waiting-issue", waitsFor: "#5" };
    const r = resolvedFlowOp(board, op, ctx);
    assert.deepEqual("op" in r ? [r.op.issue, r.op.waitsFor] : r, ["12", "5"]);
    assert.deepEqual(reads, []);
  }
});

test("waitsFor is read with the project's repos: x#1 kept in a multi-repo project, refused outside one", () => {
  const board = [flowTask("t1", "y#2", "build"), flowTask("t2", "x#1", "design")];
  const op = { op: "flow", issue: "y#2", to: "waiting-issue", waitsFor: "x#1" };
  const many = ctxOf(XYZ, {});
  const r = resolvedFlowOp(board, op, many.ctx);
  assert.equal("op" in r && r.op.waitsFor, "x#1");
  const moved = "op" in r ? setFlow(board, r.op, "2026-12-26T10:00:00.000Z") : undefined;
  assert.equal(moved?.error, undefined);
  assert.equal(moved?.list.find((t) => t.id === "t1")?.flow?.waitsFor, "x#1", "the flow machine keeps the checked key"); // prettier-ignore
  const bare = resolvedFlowOp(board, { ...op, waitsFor: 1 }, many.ctx);
  assert.equal("op" in bare && bare.op.waitsFor, "x#1", "a bare 1 finds the one open flow x#1");
  const one = ctxOf([], {});
  assert.match(errorOf(resolvedFlowOp([flowTask("t1", "2", "build")], { ...op, issue: 2 }, one.ctx)), /^op "flow" refused: "waitsFor" issue "x#1" names a repo, and this project is not a multi-repo project/); // prettier-ignore
});

test("the gh read: no such issue or a pull request reads as absent; any other failure throws", () => {
  /** @param {number} status @param {string} out @param {string} err */
  const exec = (status, out, err) => ghIssueIn(() => ({ status, out, err }));
  const slice = () => 1000;
  assert.equal(exec(0, '{"state":"OPEN","url":"https://github.com/acme/x/issues/12"}', "")("acme/x", "12", slice), "OPEN"); // prettier-ignore
  assert.equal(exec(0, '{"state":"OPEN","url":"https://github.com/acme/x/pull/12"}', "")("acme/x", "12", slice), null); // prettier-ignore
  assert.equal(exec(1, "", "GraphQL: Could not resolve to an issue or pull request with the number of 12. (repository.issue)")("acme/x", "12", slice), null); // prettier-ignore
  assert.throws(() => exec(1, "", "HTTP 401: Bad credentials")("acme/x", "12", slice), /Bad credentials/); // prettier-ignore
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
