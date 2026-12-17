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

test("treeFor: the tree of the named repo; another repo's absence is refused, naming it", () => {
  const trees = [{ repo: "alpha-app", worktree: "/a", branch: "b", head: "h", main: "/a" }];
  assert.equal(treeFor(trees, "alpha-app", "159"), trees[0]);
  assert.deepEqual(treeFor(trees, "alpha-site", "159"), { error: "alpha-site has no tree of #159 (trees in: alpha-app)" }); // prettier-ignore
  const single = { worktree: "/w", branch: "b", head: "h", main: "/m" };
  assert.equal(treeFor(single, undefined, "159"), single);
});
