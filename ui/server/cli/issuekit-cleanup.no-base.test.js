// issuekit cleanup with a commit that has no merge base with main (#320): one such branch no longer
// stops the whole cleanup, and it goes only when its content is proven in main. Real git.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { unlinkSync } from "node:fs";
import { join } from "node:path";
import { LOCAL, WT, baseRepo, cleanRoots, cleanupIn, commitFile, git, land, localBranches, mark, ownWork } from "./issuekit-cleanup.fixture.js"; // prettier-ignore

after(cleanRoots);

test("an unrelated branch is kept as not merged, and the merged branch and its worktree still go", () => {
  const { root, repo, env } = baseRepo();
  ownWork(root, repo, "mine", true);
  land(repo, ["mine"]);
  const alone = git(repo, ["commit-tree", "HEAD~1^{tree}", "-m", "unrelated"]);
  git(repo, ["branch", "alone", alone]);
  const r = cleanupIn(repo, env, ["--apply"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(mark(r.stdout, WT, "mine"), "removed");
  assert.equal(mark(r.stdout, LOCAL, "mine"), "removed");
  assert.equal(mark(r.stdout, LOCAL, "alone"), "not merged");
  assert.deepEqual(localBranches(repo), ["alone", "main"]);
});

test("main's history was rewritten: a branch byte-equal to main goes, one that lacks a file of main stays", () => {
  const { root, repo, env } = baseRepo();
  ownWork(root, repo, "older", false);
  ownWork(root, repo, "mine", true);
  const main = git(repo, ["commit-tree", "mine^{tree}", "-m", "rewritten"]);
  git(repo, ["push", "-qf", "origin", `${main}:refs/heads/main`]);
  const r = cleanupIn(repo, env, ["--apply"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(mark(r.stdout, WT, "mine"), "removed");
  assert.equal(mark(r.stdout, LOCAL, "mine"), "removed");
  assert.equal(mark(r.stdout, LOCAL, "older"), "not merged");
});

test("a shallow clone: the missing history is fetched, then a merged branch goes and an unmerged one stays", () => {
  const { root, repo, env } = baseRepo();
  git(root, ["clone", "-q", "--depth", "1", "--branch", "main", `file://${join(root, "remote.git")}`, "shallow"]); // prettier-ignore
  const dir = join(root, "shallow");
  git(dir, ["config", "user.email", "t@example.invalid"]);
  git(dir, ["config", "user.name", "t"]);
  ownWork(root, dir, "mine", false);
  ownWork(root, dir, "open", false);
  land(repo, ["mine"]);
  commitFile(repo, "later.txt", "main moved on");
  git(repo, ["push", "-q", "origin", "main"]);
  git(dir, ["fetch", "-q", "--depth", "1", "origin", "main"]);
  assert.throws(() => git(dir, ["merge-base", "origin/main", "mine"]));
  const shallow = () => git(dir, ["rev-parse", "--is-shallow-repository"]);
  const listed = cleanupIn(dir, env, []);
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(shallow(), "true", "a list never downloads the history");
  assert.match(listed.stdout, /note: this clone is shallow and was not deepened/);
  const r = cleanupIn(dir, env, ["--apply"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(shallow(), "false");
  assert.doesNotMatch(r.stdout, /not deepened/);
  assert.equal(mark(r.stdout, LOCAL, "mine"), "removed");
  assert.equal(mark(r.stdout, LOCAL, "open"), "not merged");
});

test("a branch git cannot compare is kept with the reason, and the merged branch still goes", () => {
  const { root, repo, env } = baseRepo();
  ownWork(root, repo, "mine", false);
  ownWork(root, repo, "broken", false);
  land(repo, ["mine"]);
  const tree = git(repo, ["rev-parse", "broken^{tree}"]);
  unlinkSync(join(repo, ".git", "objects", tree.slice(0, 2), tree.slice(2)));
  const r = cleanupIn(repo, env, ["--apply"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(mark(r.stdout, LOCAL, "mine"), "removed");
  assert.match(mark(r.stdout, LOCAL, "broken") ?? "", /^kept: could not be compared: git diff /);
  assert.deepEqual(localBranches(repo), ["broken", "main"]);
});
