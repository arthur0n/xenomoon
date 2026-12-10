// The one reading of git's global options and the one remote-write classifier (#140, fix round 1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { gitOptionKind, gitVerb, isOwnerOnlyGhWrite, isRemoteWrite } from "./remote-write.js";
import { gitReadings } from "./consequential.worktree.js";

test("gitOptionKind: each option of `git help git` (2.51.2) reads as git reads it; an unknown one is null", () => {
  /** @type {[string, string | null][]} */
  const table = [
    ["-C", "value"], ["-c", "value"], ["--git-dir", "value"], ["--work-tree", "value"],
    ["--namespace", "value"], ["--config-env", "value"], ["--attr-source", "value"],
    ["--attr-source=HEAD", "attached"], ["--git-dir=/x", "attached"], ["--exec-path=/x", "attached"],
    ["--list-cmds=main", "attached"], ["--exec-path", "flag"], ["--no-pager", "flag"], ["-p", "flag"],
    ["--super-prefix", null], ["--frob", null], ["-Cx", null], ["--list-cmds", null],
  ]; // prettier-ignore
  for (const [t, kind] of table) assert.equal(gitOptionKind(t), kind, t);
});

test("gitVerb: --attr-source <tree-ish> is skipped with its value; an unknown option gives null", () => {
  assert.deepEqual(gitVerb(["--attr-source", "HEAD", "push", "origin"]), { verb: "push", rest: ["origin"] }); // prettier-ignore
  assert.equal(gitVerb(["--frob", "push"]), null);
  assert.equal(isRemoteWrite("git", ["--attr-source", "HEAD", "push"]), true);
  assert.equal(isRemoteWrite("git", ["--attr-source", "HEAD", "status"]), false);
});

test("the shell reader's git readings skip git's options through gitOptionKind (#138)", () => {
  assert.deepEqual(gitReadings(["git", "--attr-source", "HEAD", "commit"])[0], ["commit"]);
});

test("isOwnerOnlyGhWrite: pull-request and ref writes are the owner's; issue and label writes and reads are not", () => {
  /** @type {[string, boolean][]} */
  const table = [
    ["pr create", true], ["pr merge 7", true], ["pr comment 7 -b x", true], ["pr edit 7", true],
    ["repo sync", true], ["release create v1", true], ["workflow run ci", true], ["api graphql -f query=x", true],
    ["api repos/a/b/pulls -f title=x", true], ["api repos/a/b/git/refs -X POST", true], ["api -X POST", true],
    ["api repos/a/b/issues --hostname repos/a/b/pulls -X POST", true],
    ["issue comment 5 -b x", false], ["issue close 5", false], ["label create x", false],
    ["api repos/a/b/issues/5/comments -f body=x", false], ["api repos/a/b/labels?per_page=1 -X POST", false],
    ["api /repos/a/b/issues/5/labels -f labels[]=x", false], ["pr view 7", false], ["api repos/a/b/pulls", false],
    ["auth switch --hostname github.com --user x", false], ["auth status", false], ["auth login", true], ["auth logout", true],
  ]; // prettier-ignore
  for (const [args, owner] of table) assert.equal(isOwnerOnlyGhWrite(args.split(" ")), owner, args);
});
