// changeDirFor (#76): issue N's registered worktree beside the project's repo, or beside the
// workspace child it was made from; null without one. Real git repos in temp folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { changeDirFor, repoChangeFolders } from "./change-folder.js";

const parent = () => realpathSync(mkdtempSync(path.join(tmpdir(), "change-folder-")));

/** A git repo with one commit at `dir`. @param {string} dir */
function repo(dir) {
  mkdirSync(dir, { recursive: true });
  const git = (/** @type {string[]} */ args) => execFileSync("git", ["-C", dir, ...args]);
  git(["init", "-q", "-b", "main"]);
  writeFileSync(path.join(dir, "a.txt"), "a\n");
  git(["add", "a.txt"]);
  git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "a"]);
  return git;
}

void test("changeDirFor: the registered worktree <project>-<N> of the project's repo", () => {
  const root = parent();
  const project = path.join(root, "proj");
  repo(project)(["worktree", "add", "-q", "-b", "change/x-7", path.join(root, "proj-7")]);
  assert.equal(changeDirFor(project, 7), path.join(root, "proj-7"));
});

void test("changeDirFor: null without a worktree, also when a plain folder has the name", () => {
  const root = parent();
  const project = path.join(root, "proj");
  repo(project);
  mkdirSync(path.join(root, "proj-7"));
  assert.equal(changeDirFor(project, 7), null);
});

void test("changeDirFor: in a workspace, the worktree of the child repo the change is in", () => {
  const root = parent();
  const api = repo(path.join(root, "api"));
  repo(path.join(root, "web"))(["worktree", "add", "-q", "-b", "w-9", path.join(root, "web-9")]);
  mkdirSync(path.join(root, ".xenomoon"));
  const child = (/** @type {string} */ n) => ({ name: n, path: n, remote: `git@h:o/${n}.git` });
  writeFileSync(
    path.join(root, ".xenomoon", "workspace.json"),
    JSON.stringify({ version: 1, repos: [child("api"), child("web")] }),
  );
  assert.equal(changeDirFor(root, 9), path.join(root, "web-9"));
  assert.equal(changeDirFor(root, 8), null);
  api(["worktree", "add", "-q", "-b", "a-9", path.join(root, "api-9")]); // which repo: not known
  assert.equal(changeDirFor(root, 9), null);
  // #198: per repo, each child's own change folder under its name
  const each = repoChangeFolders(root, 9).map((f) => [f.name, f.dir]);
  assert.deepEqual(each, [["api", path.join(root, "api-9")], ["web", path.join(root, "web-9")]]); // prettier-ignore
  assert.deepEqual(repoChangeFolders(root, 8).map((f) => f.dir), [null, null]); // prettier-ignore
});

void test("repoChangeFolders: a project without a workspace is one repo with no name", () => {
  const root = parent();
  const project = path.join(root, "proj");
  repo(project)(["worktree", "add", "-q", "-b", "change/x-7", path.join(root, "proj-7")]);
  assert.deepEqual(repoChangeFolders(project, 7).map((f) => [f.name, f.dir]), [[null, path.join(root, "proj-7")]]); // prettier-ignore
});
