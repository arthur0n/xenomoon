// #265 slice 3: issuekit names the branch and the worktree of a repo key (`x#1`, set beside the flags
// by enterVerbIssue) `<prefix>/x-1-<slug>` and `<main>-x-1`; a bare number keeps today's names.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { setBranchKeysForTests } from "../../lib/branch-issue.js";
import { issueKeyOf, setIssueHome } from "./issuekit-lib.js";
import { branchIsForIssue, issueBranchName } from "./issuekit-plumb.js";
import { worktreePath } from "./issuekit-worktree.js";

const MAIN = path.join(path.sep, "w", "alpha-app");
beforeEach(() => {
  setBranchKeysForTests(true);
});
afterEach(() => {
  setIssueHome(null);
  setBranchKeysForTests(undefined);
});

test("a bare number: today's branch, worktree and key", () => {
  assert.equal(issueKeyOf("1"), "1");
  assert.equal(issueBranchName("1", "Two Words", "fix"), "fix/1-two-words");
  assert.equal(worktreePath(MAIN, "1"), `${MAIN}-1`);
  assert.equal(branchIsForIssue("fix/1-two-words", "1"), true);
});

test("a repo key resolved for this run: keyed branch, worktree and key", () => {
  setIssueHome("o/x", "x#1");
  assert.equal(issueKeyOf("1"), "x#1");
  assert.equal(issueKeyOf("01"), "x#1");
  assert.equal(issueKeyOf("2"), "2", "another number is not the key's");
  assert.equal(issueBranchName("1", "Two Words", "fix"), "fix/x-1-two-words");
  assert.equal(worktreePath(MAIN, "1"), `${MAIN}-x-1`);
  assert.equal(branchIsForIssue("fix/x-1-two-words", "1"), true);
  assert.equal(branchIsForIssue("fix/1-two-words", "1"), false);
});

test("a key given directly names the same way, with no run key", () => {
  assert.equal(issueBranchName("y#3", "a", "feat"), "feat/y-3-a");
  assert.equal(worktreePath(MAIN, "y#3"), `${MAIN}-y-3`);
  setIssueHome(null, "x#1");
  assert.equal(issueKeyOf("1"), "1", "no home: no key");
});
