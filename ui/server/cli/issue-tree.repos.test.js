// #198: the issue's trees at a workspace of 2+ repos, over fake reads (no git): a child takes part
// with its REGISTERED linked worktree or, building in its main checkout, with that checkout on the
// issue's branch; a folder of the worktree's name alone, another issue's branch or a base do not.
// A one-repo project gives locateIssueTree's own result.
import { test } from "node:test";
import assert from "node:assert/strict";
import { locateIssueTree, locateIssueTrees, treeFor } from "./issue-tree.js";

const HEAD = "B".repeat(40);
const APP = "/ws/alpha-app";
const SITE = "/ws/alpha-site";
const WT = { model: "pr-into-main", prod: "main", dev: "main", worktrees: true };
const INMAIN = { ...WT, worktrees: false };
const WS = /** @type {import("../../lib/workspace.js").Workspace} */ (/** @type {unknown} */ ({ repos: [{ name: "alpha-app", dir: APP }, { name: "alpha-site", dir: SITE }] })); // prettier-ignore

/** Fake reads: the way per child, its registered linked worktrees, the branch in each folder.
 * @param {{ ways?: Record<string, typeof WT>, linked?: Record<string, string[]>,
 *   branches: Record<string, string>, ws?: typeof WS | null }} o */
const io = (o) => ({
  workspace: () => (o.ws === undefined ? WS : o.ws),
  mainOf: (/** @type {string} */ dir) => dir,
  doctrine: (/** @type {string} */ dir) =>
    /** @type {ReturnType<typeof import("./issuekit-push.js").branchDoctrine>} */ (o.ways?.[dir] ?? WT), // prettier-ignore
  linked: (/** @type {string} */ main) => o.linked?.[main] ?? [],
  exists: () => true, // every folder "exists": only the registration may decide
  git: (/** @type {string[]} */ args, /** @type {string} */ cwd) =>
    args.includes("--abbrev-ref") ? (o.branches[cwd] ?? "") : HEAD,
});

test("two repos: a registered worktree and a main checkout on the issue's branch, in manifest order", () => {
  const r = io({ ways: { [SITE]: INMAIN }, linked: { [APP]: [`${APP}-159`] }, branches: { [`${APP}-159`]: "fix/159-a", [SITE]: "fix/159-b" } }); // prettier-ignore
  assert.deepEqual(locateIssueTrees("159", "/ws", r), [
    { repo: "alpha-app", worktree: `${APP}-159`, branch: "fix/159-a", head: HEAD.toLowerCase(), main: APP }, // prettier-ignore
    { repo: "alpha-site", worktree: SITE, branch: "fix/159-b", head: HEAD.toLowerCase(), main: SITE }, // prettier-ignore
  ]);
});

test("a folder named <child>-<N> that is not a registered worktree is not a participant", () => {
  const r = io({ linked: { [APP]: [`${APP}-160`] }, branches: { [`${APP}-159`]: "fix/159-a", [SITE]: "main" } }); // prettier-ignore
  assert.deepEqual(locateIssueTrees("159", "/ws", r), { error: "no repo of the workspace has the work of #159 (looked at alpha-app, alpha-site)" }); // prettier-ignore
});

test("a main checkout on another issue's branch, or on its base, is not a participant", () => {
  const ways = { [APP]: INMAIN, [SITE]: INMAIN };
  const other = io({ ways, branches: { [APP]: "fix/160-x", [SITE]: "fix/159-b" } });
  assert.deepEqual(locateIssueTrees("159", "/ws", other), [{ repo: "alpha-site", worktree: SITE, branch: "fix/159-b", head: HEAD.toLowerCase(), main: SITE }]); // prettier-ignore
  const base = io({ ways, branches: { [APP]: "main", [SITE]: "main" } });
  assert.ok("error" in locateIssueTrees("159", "/ws", base));
});

test("a registered worktree switched to another issue's branch is an error naming the repo, folder and branch", () => {
  const r = io({ linked: { [APP]: [`${APP}-159`] }, branches: { [`${APP}-159`]: "fix/160-x", [SITE]: "fix/159-b" } }); // prettier-ignore
  assert.deepEqual(locateIssueTrees("159", "/ws", r), { error: `alpha-app: the worktree ${APP}-159 is on fix/160-x, not on the branch of #159` }); // prettier-ignore
});

test("with worktrees on, a child with no worktree whose main checkout is on the issue's branch takes part", () => {
  const r = io({ linked: { [APP]: [`${APP}-159`] }, branches: { [`${APP}-159`]: "fix/159-a", [SITE]: "fix/159-b" } }); // prettier-ignore
  const got = locateIssueTrees("159", "/ws", r);
  assert.ok(Array.isArray(got), JSON.stringify(got));
  assert.deepEqual(got.map((t) => [t.repo, t.worktree]), [["alpha-app", `${APP}-159`], ["alpha-site", SITE]]); // prettier-ignore
});

test("one repo: the result equals locateIssueTree's, as a list of one, or its error", () => {
  const found = io({ ws: null, branches: { "/p-159": "fix/159-a" } });
  const one = { ...found, mainOf: () => "/p" };
  assert.deepEqual(locateIssueTrees("159", "/p", one), [locateIssueTree("159", "/p", one)]);
  const gone = { ...io({ ws: null, branches: {} }), mainOf: () => "/p", exists: () => false };
  assert.deepEqual(locateIssueTrees("159", "/p", gone), locateIssueTree("159", "/p", gone));
  assert.ok("error" in locateIssueTree("159", "/p", gone));
});

// ── #283: repos x, y, z with their own issue lists: only the issue's home child is read ─────────
const X = "/w/x";
const Y = "/w/y";
const XYZ = /** @type {typeof WS} */ (/** @type {unknown} */ ({ repos: ["x", "y", "z"].map((n) => ({ name: n, dir: `/w/${n}` })) })); // prettier-ignore
/** io over x, y, z whose home (github-context homeChild) is x. @param {Parameters<typeof io>[0]} o */
const inX = (o) => ({ ...io({ ...o, ws: XYZ }), home: () => ({ name: "x", dir: X }) });

test("x#243 in its home x: the number's worktree <x>-243 on fix/243-… is its tree; y is not read", () => {
  const r = inX({ linked: { [X]: [`${X}-243`] }, branches: { [`${X}-243`]: "fix/243-thing", [Y]: "fix/x-243-other" } }); // prettier-ignore
  assert.deepEqual(locateIssueTrees("x#243", "/w", r), [{ repo: "x", worktree: `${X}-243`, branch: "fix/243-thing", head: HEAD.toLowerCase(), main: X }]); // prettier-ignore
  const main = inX({ ways: { [X]: INMAIN }, branches: { [X]: "fix/243-thing" } });
  assert.deepEqual(locateIssueTrees("x#243", "/w", main), [{ repo: "x", worktree: X, branch: "fix/243-thing", head: HEAD.toLowerCase(), main: X }]); // prettier-ignore
});

test("x#243: its key's worktree counts; both <x>-x-243 and <x>-243 registered are refused with paths and heads", () => {
  const key = inX({ linked: { [X]: [`${X}-x-243`] }, branches: { [`${X}-x-243`]: "fix/x-243-a" } });
  assert.deepEqual(locateIssueTrees("x#243", "/w", key), [{ repo: "x", worktree: `${X}-x-243`, branch: "fix/x-243-a", head: HEAD.toLowerCase(), main: X }]); // prettier-ignore
  const both = inX({ linked: { [X]: [`${X}-x-243`, `${X}-243`] }, branches: { [`${X}-x-243`]: "fix/x-243-a", [`${X}-243`]: "fix/243-b" } }); // prettier-ignore
  assert.deepEqual(locateIssueTrees("x#243", "/w", both), { error: `x: two worktrees hold the work of x#243: ${X}-x-243 (head ${HEAD}) and ${X}-243 (head ${HEAD}); keep one`, stop: true }); // prettier-ignore
});

test("outside its home the number's worktree and branch do not name x#243; a bare number with no home is refused", () => {
  const shared = { ...io({ ws: XYZ, linked: { [X]: [`${X}-243`] }, branches: { [`${X}-243`]: "fix/243-thing" } }), home: () => null }; // prettier-ignore
  assert.deepEqual(locateIssueTrees("x#243", "/w", shared), { error: "no repo of the workspace has the work of #x#243 (looked at x, y, z)" }); // prettier-ignore
  const none = { ...inX({ branches: {} }), home: () => { throw new Error("the home repo of #243 is not known; give it with repo on op flow"); } }; // prettier-ignore
  // A refusal Publish stops on (`stop`, #283); "no repo has the work" above is no refusal.
  assert.deepEqual(locateIssueTrees("243", "/w", none), { error: "the home repo of #243 is not known; give it with repo on op flow", stop: true }); // prettier-ignore
});

test("treeFor: the tree of the named repo; another repo's absence is refused, naming it", () => {
  const trees = [{ repo: "alpha-app", worktree: "/a", branch: "b", head: "h", main: "/a" }];
  assert.equal(treeFor(trees, "alpha-app", "159"), trees[0]);
  assert.deepEqual(treeFor(trees, "alpha-site", "159"), { error: "alpha-site has no tree of #159 (trees in: alpha-app)" }); // prettier-ignore
  const single = { worktree: "/w", branch: "b", head: "h", main: "/m" };
  assert.equal(treeFor(single, undefined, "159"), single);
});
