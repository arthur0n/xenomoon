// The git branch reads: branchNames parses the ref list; a folder that is no repo reads as
// "unknown" (null, no branches), never a guessed "main"; a programming error is not swallowed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  branchNames,
  childDefaultBranch,
  projectBranchFacts,
  projectBranches,
  projectDefaultBranch,
} from "./git-branches.js";

test("branchNames: local and remote-tracking names, remote HEAD dropped, each once", () => {
  const out = [
    "refs/heads/main",
    "refs/heads/feat/x",
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/main",
    "refs/remotes/origin/development",
    "refs/remotes/upstream/release/1.0",
    "refs/tags/v1",
    "",
  ].join("\n");
  assert.deepEqual(branchNames(out), ["main", "feat/x", "development", "release/1.0"]);
  assert.deepEqual(branchNames(""), []);
});

// The two git reads the installer and the task store share: a folder that is no repo reads as
// "unknown" (null, no branches), never a guessed "main".
test("projectDefaultBranch / projectBranches: not a repo → null and []", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-norepo-"));
  try {
    assert.equal(projectDefaultBranch(dir), null);
    assert.deepEqual(projectBranches(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A Symbol dir makes execFileSync throw a TypeError before git runs: a bug, not "not a repo".
test("projectDefaultBranch / projectBranches: a programming error is thrown, not read as no repo", () => {
  const bad = /** @type {string} */ (/** @type {unknown} */ (Symbol("dir")));
  assert.throws(() => projectDefaultBranch(bad), TypeError);
  assert.throws(() => projectBranches(bad), TypeError);
});

/** A temp repo checked out on `feat/x` with the given other branches and no origin/HEAD.
 * @param {string[]} others @returns {string} */
function featureRepo(others) {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-feat-"));
  /** @param {string[]} args */
  const git = (args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], {
      stdio: "ignore",
    });
  git(["init", "-q", "-b", "feat/x"]);
  git(["commit", "-q", "--allow-empty", "-m", "root"]);
  for (const b of others) git(["branch", b]);
  return dir;
}

// #124: the checked-out branch is never the default; without origin/HEAD, main or master decides.
test("projectDefaultBranch: no origin/HEAD on a feature branch → the one of main / master, else null", () => {
  const withMain = featureRepo(["main"]);
  const neither = featureRepo(["dev"]);
  const both = featureRepo(["main", "master"]);
  try {
    assert.equal(projectDefaultBranch(withMain), "main");
    assert.equal(projectDefaultBranch(neither), null);
    assert.equal(projectDefaultBranch(both), null);
    const facts = projectBranchFacts(neither);
    assert.equal(facts.branch, null);
    assert.match(facts.why, /no origin\/HEAD .*git remote set-head origin --auto/);
  } finally {
    for (const d of [withMain, neither, both]) rmSync(d, { recursive: true, force: true });
  }
});

test("childDefaultBranch: one branch only when every child is readable and all agree", () => {
  assert.deepEqual(
    childDefaultBranch([
      { name: "a", branch: "trunk" },
      { name: "b", branch: "trunk" },
    ]),
    { branch: "trunk", guess: "trunk", warnings: [] },
  );
  const split = childDefaultBranch([
    { name: "a", branch: "master" },
    { name: "b", branch: "main" },
  ]);
  assert.equal(split.branch, null);
  assert.equal(split.guess, "main");
  assert.deepEqual(split.warnings, ["children disagree on the default branch (a=master, b=main)"]);
  const lost = childDefaultBranch([
    { name: "a", branch: "trunk" },
    { name: "b", branch: null },
  ]);
  assert.equal(lost.branch, null);
  assert.equal(lost.guess, "trunk");
  assert.match(lost.warnings.join("|"), /^b: not a readable git repo/);
  assert.deepEqual(childDefaultBranch([]), {
    branch: null,
    guess: "main",
    warnings: ["no child repo was readable"],
  });
});

test("projectBranchFacts: a workspace parent reads its child repos; disagreement is unknown", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xm-ws-"));
  /** @param {string} name @param {string} branch @param {string[]} more */
  const repo = (name, branch, more) => {
    const dir = path.join(root, name);
    /** @param {string[]} args */
    const git = (args) =>
      execFileSync(
        "git",
        ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args],
        {
          stdio: "ignore",
        },
      );
    mkdirSync(dir);
    git(["init", "-q", "-b", branch]);
    git(["commit", "-q", "--allow-empty", "-m", "root"]);
    for (const b of more) git(["branch", b]);
    // trunk is neither main nor master: only origin/HEAD names it the default
    git(["update-ref", `refs/remotes/origin/${branch}`, "HEAD"]);
    git(["symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${branch}`]);
  };
  const manifest = (/** @type {string[]} */ names) => {
    writeFileSync(
      path.join(root, ".xenomoon", "workspace.json"),
      JSON.stringify({
        version: 1,
        repos: names.map((n) => ({ name: n, path: n, remote: `git@x:${n}.git` })),
      }),
    );
  };
  try {
    mkdirSync(path.join(root, ".xenomoon"));
    repo("api", "trunk", ["dev"]);
    repo("web", "trunk", []);
    repo("ops", "master", []);
    manifest(["api", "web"]);
    const facts = projectBranchFacts(root);
    const file = path.join(root, ".xenomoon", "workspace.json");
    const child = (/** @type {string} */ name, /** @type {string} */ branch) => ({
      name,
      dir: path.join(root, name),
      branch,
    });
    assert.deepEqual(
      { ...facts, branches: facts.branches.sort() },
      {
        branch: "trunk",
        guess: "trunk",
        branches: ["dev", "trunk"],
        why: "",
        workspace: { file, repos: [child("api", "trunk"), child("web", "trunk")], warnings: [] },
      },
    );
    manifest(["api", "ops"]);
    const split = projectBranchFacts(root);
    assert.equal(split.branch, null);
    assert.equal(split.guess, "trunk", "the installer's guess: the first child's branch");
    assert.deepEqual(split.branches.sort(), ["dev", "master", "trunk"], "every child's branches");
    assert.match(split.why, /no one default branch: children disagree .*api=trunk, ops=master/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
