// `issuekit worktree <N> --at <sha>` against real git (#215): the Proof's detached worktree
// `<main>-<N>-proof` at a given commit, and its three refusals. One origin + clone; each test
// uses its own issue number.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { git, makeRepo } from "./issuekit-worktree-test-support.js";

describe("worktree --at: a detached Proof worktree at a commit", () => {
  /** @type {ReturnType<typeof makeRepo>} */
  let r;
  before(() => {
    r = makeRepo("ik-wt-at-");
    r.setWays({ way: "pr-into-main", main: "main", goLive: "none" });
    r.originAdvances("b.txt", "two"); // the landed commit: on origin, not yet in the clone
  });
  after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });

  test("a detached worktree <main>-<N>-proof at the sha, fetched when the clone lacks it; the main checkout is untouched", () => {
    const sha = git(r.origin, ["rev-parse", "main"]);
    const mainHead = git(r.clone, ["rev-parse", "HEAD"]);
    const out = r.verb(r.clone, ["11", "--at", sha]);
    assert.equal(out.status, 0, out.err);
    const wt = path.join(r.root, "proj-11-proof");
    assert.match(out.out, new RegExp(`worktree: ${wt}`));
    assert.equal(git(wt, ["rev-parse", "HEAD"]), sha);
    assert.equal(git(wt, ["rev-parse", "--abbrev-ref", "HEAD"]), "HEAD"); // detached
    assert.match(out.out, /a helper agent deletes it as its last step, also on an early stop: git -C .* worktree remove --force /); // prettier-ignore
    assert.equal(git(r.clone, ["rev-parse", "HEAD"]), mainHead);
    assert.equal(git(r.clone, ["rev-parse", "--abbrev-ref", "HEAD"]), "main");
  });

  test("refused with --branch: nothing made", () => {
    const sha = git(r.origin, ["rev-parse", "main"]);
    const listed = r.worktrees();
    const out = r.verb(r.clone, ["12", "--at", sha, "--branch", "main"]);
    assert.equal(out.status, 1);
    assert.match(out.err, /--at and --branch .*nothing made/);
    assert.deepEqual(r.worktrees(), listed);
  });

  test("refused for a sha that is not a commit: nothing made, says what to give", () => {
    const listed = r.worktrees();
    const out = r.verb(r.clone, ["13", "--at", "0".repeat(40)]);
    assert.equal(out.status, 1);
    assert.match(out.err, /is not a commit .*nothing made.*full sha/);
    assert.deepEqual(r.worktrees(), listed);
    assert.equal(existsSync(path.join(r.root, "proj-13-proof")), false);
  });

  test("--at without a commit (bare, or followed by an option) is refused, says what to write: no issue worktree made", () => {
    const listed = r.worktrees();
    for (const args of [
      ["15", "--at"],
      ["15", "--at", "--force"],
    ]) {
      const out = r.verb(r.clone, args);
      assert.equal(out.status, 1, args.join(" "));
      assert.match(out.err, /--at needs the commit .*nothing made.*--at <full sha/);
    }
    assert.deepEqual(r.worktrees(), listed);
    assert.equal(existsSync(path.join(r.root, "proj-15")), false);
  });

  test("refused when the folder already exists: nothing made, names the removal", () => {
    const sha = git(r.origin, ["rev-parse", "main"]);
    const folder = path.join(r.root, "proj-14-proof");
    mkdirSync(folder);
    const listed = r.worktrees();
    const out = r.verb(r.clone, ["14", "--at", sha]);
    assert.equal(out.status, 1);
    assert.match(out.err, new RegExp(`${folder} already exists; nothing made. A helper agent deletes it, never the main session .*worktree remove --force`)); // prettier-ignore
    assert.deepEqual(r.worktrees(), listed);
    assert.equal(existsSync(path.join(folder, ".git")), false);
  });
});
