// The main-session git refusal names exactly one next step (#239): a named tool only for what it
// does, the pass card for a change no tool makes (only in a project session), the developer for code.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mainGitRoute, mainGitRouteOf } from "./main-git-route.js";

test("each refused form has its one route", () => {
  /** @type {[string, string][]} */
  const cases = [
    ["git branch -m old new", "card"],
    ["git branch -M new", "card"],
    ["git tag v1", "card"],
    ["git remote set-url origin x", "card"],
    ["git push --force origin x", "card"],
    ["git push -f origin x", "card"],
    ["git push origin +x", "card"],
    ["rtk git -C repo push origin x", "push"],
    ["git add a && git commit -m x", "commit"],
    ["git worktree add ../w", "worktree"],
    ["git worktree remove ../w", "cleanupOrCard"],
    ["git worktree remove --force ../w", "card"],
    ["git worktree move a b", "card"],
    ["git branch -d done", "cleanup"],
    ["git branch -D unmerged", "card"],
    ["git merge origin/main", "update"],
    ["git merge --continue", "updateOrDeveloper"],
    ["git merge --abort", "card"],
    ["git merge --quit", "card"],
    ["git merge feat/other", "developer"],
    ["git rebase main", "developer"],
    ["git cherry-pick abc", "developer"],
    ['sh -c "git branch -m a b"', "card"],
  ];
  for (const [cmd, want] of cases) assert.equal(mainGitRouteOf(cmd), want, cmd);
});

test("the card names the pass with its inputs in a project session, and no tool", () => {
  const t = mainGitRoute("git branch -m a b", { projectSession: true });
  assert.match(t, /mcp__ui__pass/);
  assert.match(t, /searchWords/);
  assert.match(t, /report/);
  assert.doesNotMatch(t, /issuekit|mcp__ui__publish|developer/);
});

test("outside a project session no pass is named", () => {
  for (const cmd of ["git branch -m a b", "git worktree remove ../w", "git push --force o x"])
    assert.doesNotMatch(mainGitRoute(cmd, { projectSession: false }), /mcp__ui__pass/, cmd);
});

test("a tool route names that tool and no pass", () => {
  /** @type {[string, RegExp, boolean][]} */
  const cases = [
    ["git commit -m x", /issuekit commit <N>/, true],
    ["git push origin x", /mcp__ui__publish/, true],
    ["git push origin x", /senior-analyst/, false],
    ["git merge main", /issuekit branch update <N>/, true],
    ["git rebase main", /developer agent/, true],
  ];
  for (const [cmd, re, projectSession] of cases) {
    const t = mainGitRoute(cmd, { projectSession });
    assert.match(t, re, cmd);
    assert.doesNotMatch(t, /mcp__ui__pass/, cmd);
  }
});

test("merge --continue names the update tool, then the developer if that tool refuses", () => {
  for (const projectSession of [true, false]) {
    const t = mainGitRoute("git merge --continue", { projectSession });
    assert.match(t, /issuekit branch update <N>.*tool refuses because the pending merge is not the base update.*developer agent/); // prettier-ignore
    assert.doesNotMatch(t, /mcp__ui__pass/);
  }
  assert.doesNotMatch(mainGitRoute("git merge main", { projectSession: true }), /developer/);
});

test("an undo of a staging is refused and names the developer agent with the one allowed form", () => {
  for (const cmd of ["git restore --staged a.js", "rtk git restore -S a.js"]) {
    assert.equal(mainGitRouteOf(cmd), "unstage", cmd);
    for (const projectSession of [true, false]) {
      const t = mainGitRoute(cmd, { projectSession });
      assert.match(t, /^Mutating git is refused for the main session/);
      assert.match(t, /developer agent.*`git restore --staged <files>`/);
      assert.doesNotMatch(t, /mcp__ui__pass/);
    }
  }
  assert.equal(mainGitRouteOf("git restore a.js"), "developer");
});

test("a pull after the merge names issuekit cleanup --apply, which fast-forwards main, no developer and no card (#273)", () => {
  for (const cmd of ["git pull", "rtk git -C repo pull --ff-only origin main"]) {
    assert.equal(mainGitRouteOf(cmd), "cleanup", cmd);
    for (const projectSession of [true, false]) {
      const t = mainGitRoute(cmd, { projectSession });
      assert.match(t, /fast-forward main, with `issuekit cleanup --apply`/, cmd);
      assert.doesNotMatch(t, /developer|mcp__ui__pass/, cmd);
    }
  }
});

test("a plain worktree remove names cleanup, then the card if cleanup keeps it", () => {
  const t = mainGitRoute("git worktree remove ../w", { projectSession: true });
  assert.match(t, /issuekit cleanup --apply.*cleanup keeps.*mcp__ui__pass/);
});
