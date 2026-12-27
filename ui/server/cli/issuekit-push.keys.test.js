// #265 slice 4: a repo key cited `(x#12)` is read everywhere a citation is read: the push check's
// citedIssues (and through it the contract check and the Publish check), the base-repo lookup
// (markBaseSteps), the outside landing check; a cited key's issue is read at its home (issueAt).
// Test repos x, y, z of owner acme.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { citedIssues } from "./issuekit-push.js";
import { issueAt } from "./issuekit-issue-ref.js";
import { markBaseSteps, runGitSteps } from "./base-repo.js";
import { ownListRepoNames, ownListRepos } from "../../lib/github-context.js";
import { issueOfBranch } from "../../lib/branch-issue.js";
import { validateManifest } from "../../lib/workspace.js";
import { branchSlug } from "./issuekit-worktree.js";
import { makeLandingCheck } from "../features/tasks/outside-landing.js";

const WS = realpathSync(testTempDir("ik-push-keys-"));
mkdirSync(path.join(WS, ".xenomoon"));
const XYZ = ["x", "y", "z"].map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })); // prettier-ignore
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: XYZ })); // prettier-ignore
for (const r of XYZ) mkdirSync(path.join(WS, r.name));

test("citedIssues reads a repo key (x#12) beside the numbers, each once, in order", () => {
  const commits = [{ subject: "fix: a (x#12)" }, { subject: "b (#7, x#12)" }, { subject: "c (y#3)" }]; // prettier-ignore
  assert.deepEqual(citedIssues(commits), ["x#12", "7", "y#3"]);
  assert.deepEqual(citedIssues([{ subject: "a (x#12)", base: true }]), []);
});

test("issueAt: a cited number at the issues repo; a repo key at its home; an unknown repo: none", () => {
  assert.deepEqual(issueAt("acme/z", "7", WS), { at: "acme/z", n: "7" });
  assert.deepEqual(issueAt("acme/z", "x#12", WS), { at: "acme/x", n: "12" });
  assert.equal(issueAt("acme/z", "w#12", WS).at, null);
});

/** A workspace of `repos` in a new temp folder, with `settings` when given. @param {object[]} repos
 * @param {object} [settings] @returns {string} */
function workspaceOf(repos, settings) {
  const dir = realpathSync(testTempDir("ik-push-ws-"));
  mkdirSync(path.join(dir, ".xenomoon"));
  writeFileSync(path.join(dir, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  if (settings) writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify(settings)); // prettier-ignore
  return dir;
}
const SHARED = { github: { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: "acme/issues" } }; // prettier-ignore

test("ownListRepos: the workspace's repos; none when the settings name one shared list", () => {
  assert.deepEqual(ownListRepos(path.join(WS, "y")).map((r) => r.slug), ["acme/x", "acme/y", "acme/z"]); // prettier-ignore
  assert.deepEqual(ownListRepos(workspaceOf(XYZ, SHARED)), []);
});

test("a keyed branch fix/x-3-… is read only with the own-list repos: a shared-list workspace reads it as before", () => {
  assert.equal(branchSlug("fix/x-3-errors", WS), "errors");
  assert.equal(issueOfBranch("fix/x-3-errors", ownListRepoNames(WS)), "x#3");
  const shared = workspaceOf(XYZ, SHARED);
  assert.equal(branchSlug("fix/x-3-errors", shared), "x-3-errors");
  assert.equal(issueOfBranch("fix/x-3-errors", ownListRepoNames(shared)), null);
  assert.equal(
    issueOfBranch("fix/3-errors", ownListRepoNames(shared)),
    "3",
    "a bare number as before",
  );
});

test("a repo named with digits only is refused for own-list keys, so fix/12-3-… reads as issue 12", () => {
  const digits = workspaceOf([...XYZ, { name: "12", path: "12", remote: "git@github.com:acme/12.git" }]); // prettier-ignore
  assert.throws(() => ownListRepos(digits), /repo "12" is named with digits only/);
  assert.equal(issueOfBranch("fix/12-3-errors", ownListRepoNames(digits)), "12");
});

test("a workspace of one repo keeps no own-list keys: a digits-only name passes, fix/x-3-… reads as before", () => {
  const twelve = workspaceOf([{ name: "12", path: "12", remote: "git@github.com:acme/12.git" }]);
  assert.deepEqual(ownListRepos(twelve), []);
  const x = workspaceOf([{ name: "x", path: "x", remote: "git@github.com:acme/x.git" }]);
  assert.deepEqual(ownListRepos(x), []);
  assert.equal(branchSlug("fix/x-3-errors", x), "x-3-errors");
});

test("the manifest refuses repo names that differ only in letter case (API, api), naming both", () => {
  const two = [{ name: "API", path: "a", remote: "r" }, { name: "api", path: "b", remote: "r" }]; // prettier-ignore
  assert.deepEqual(validateManifest({ version: 1, repos: two }), [
    'repos[1].name "api" and "API" differ only in letter case, and an issue key reads repo names case-blind: rename one of them',
  ]);
});

test("markBaseSteps looks up a commit that cites only a repo key (git is read)", () => {
  /** @type {string[][]} */ const asked = [];
  const git = (/** @type {string[]} */ args) => (asked.push(args), { status: 0, out: "" });
  const commits = [{ sha: "a".repeat(40), subject: "fix (x#1)" }];
  assert.deepEqual(runGitSteps(markBaseSteps("", commits, ["main"]), git), commits);
  assert.equal(asked.length > 0, true);
});

test("the outside landing check finds a commit citing (x#1) in its home x: it searches #1, which finds the key too, not #NaN", () => {
  /** @type {string[]} */ const greps = [];
  /** @param {string} _repo @param {string[]} args */
  const git = (_repo, args) => {
    if (args[0] === "log" && args[1] === "-F") {
      greps.push(args[2] ?? "");
      return { status: 0, out: `${"b".repeat(40)}\t2026-12-01T00:00:00Z\tfix: thing (x#1)\n` };
    }
    return { status: args[0] === "remote" ? 1 : 0, out: "" };
  };
  // #283: x#1 is read in its home x alone; gh answers no pull request (no network).
  const gh = () => ({ status: 0, out: "[]" });
  const check = makeLandingCheck({ projectDir: WS, repos: () => ["/r"], formOf: () => "hash", codeOf: () => "acme/x", git, gh }); // prettier-ignore
  const r = check("x#1", /** @type {import("../../lib/types.js").FlowState} */ ({ issue: "x#1", at: "build", triage: 0, fix: 0 })); // prettier-ignore
  assert.deepEqual(greps, ["--grep=#1"]);
  assert.equal(r.ready, true);
});
