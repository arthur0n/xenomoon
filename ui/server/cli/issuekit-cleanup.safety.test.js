// branch cleanup safety: --apply keeps what changed since the proof, never the main checkout or the running worktree, and deleteBranchAt is conditional on the proven sha (#103).
import { test, after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deleteBranchAt } from "./issuekit-cleanup.js";
import {
  git,
  cleanRoots,
  baseRepo,
  plainRepo,
  commitFile,
  ownWork,
  land,
  cleanupIn,
  mark,
  WT,
  LOCAL,
  localBranches,
} from "./issuekit-cleanup.fixture.js";

after(cleanRoots);

/** @type {ReturnType<typeof buildRace> | undefined} */ let raceFx;
// A core.fsmonitor hook runs once inside each `git status` (and no other command cleanup runs).
// It counts only the reads made IN wt-race: the listing proves that worktree with one read, so
// its second read is applyTree's re-check. There it dirties wt-race and moves branch `moves`.
// Should the listing ever read wt-race twice, it would see the worktree dirty and the asserts go
// red ("kept: uncommitted changes"), never a false green.
function buildRace() {
  const { root, repo, env } = baseRepo();
  ownWork(root, repo, "moves", false);
  ownWork(root, repo, "wt-race", true);
  land(repo, ["moves", "wt-race"]);
  const oldSha = git(repo, ["rev-parse", "moves"]);
  git(repo, ["switch", "-q", "moves"]);
  commitFile(repo, "moved.txt", "new work after the proof");
  const newSha = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["switch", "-q", "main"]);
  git(repo, ["branch", "-f", "moves", oldSha]);
  const hook = join(root, "hook.sh");
  writeFileSync(
    hook,
    [
      "#!/bin/sh",
      `[ "$(basename "$PWD")" = wt-race ] || { printf 'tok\\0/\\0'; exit 0; }`,
      `n=$(cat "${root}/count" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${root}/count"`,
      `if [ "$n" -eq 2 ] && [ ! -e "${root}/fired" ]; then`,
      `  touch "${root}/fired"; echo x >> "${join(root, "wt-race", "a.txt")}"`,
      `  env -u GIT_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE git -C "${repo}" update-ref refs/heads/moves ${newSha}`,
      "fi",
      "printf 'tok\\0/\\0'",
    ].join("\n"),
    { mode: 0o755 },
  );
  git(repo, ["config", "core.fsmonitor", hook]);
  const res = cleanupIn(repo, env, ["--apply"]);
  return { root, repo, res, newSha, fired: existsSync(join(root, "fired")) };
}
const raceFixture = () => (raceFx ??= buildRace());

describe("cleanup --apply race", () => {
  before(raceFixture);

  test("cleanup --apply: a worktree dirty since the proof is kept", () => {
    const { root, res, fired } = raceFixture();
    assert.ok(fired, "the race hook must have fired");
    assert.equal(res.status, 0, res.stderr);
    assert.equal(mark(res.stdout, WT, "wt-race"), "kept: changed since the proof");
    assert.ok(existsSync(join(root, "wt-race")));
    assert.equal(
      mark(res.stdout, LOCAL, "wt-race"),
      `kept: its worktree ${join(root, "wt-race")} was kept`,
    );
  });

  test("cleanup --apply: a branch moved to a new commit after the proof is kept", () => {
    const { repo, res, newSha } = raceFixture();
    assert.equal(mark(res.stdout, LOCAL, "moves"), "kept: it moved since the proof");
    assert.equal(git(repo, ["rev-parse", "refs/heads/moves"]), newSha);
  });
});

/** @type {ReturnType<typeof buildNever> | undefined} */ let neverFx;
function buildNever() {
  const { root, repo, env } = baseRepo();
  ownWork(root, repo, "wt-here", true);
  ownWork(root, repo, "wt-dirty", true);
  land(repo, ["wt-here", "wt-dirty"]);
  appendFileSync(join(root, "wt-dirty", "a.txt"), "x\n");
  git(repo, ["switch", "-qc", "trunk-work", "main"]); // the main checkout sits on another branch
  const res = cleanupIn(join(root, "wt-here"), env, ["--apply"]);
  return { root, repo, res };
}
const neverFixture = () => (neverFx ??= buildNever());

describe("cleanup --apply never", () => {
  before(neverFixture);

  test("cleanup --apply: never the main checkout, its branch, or the base", () => {
    const { repo, res } = neverFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(mark(res.stdout, WT, "repo"), "kept: the main checkout");
    assert.equal(mark(res.stdout, LOCAL, "trunk-work"), "kept: checked out in the main checkout");
    assert.equal(mark(res.stdout, LOCAL, "main"), "kept: the base");
    assert.ok(existsSync(repo));
    const left = localBranches(repo);
    assert.ok(left.includes("main") && left.includes("trunk-work"));
  });

  test("cleanup --apply: never the worktree the command runs in, nor its branch", () => {
    const { root, repo, res } = neverFixture();
    assert.equal(mark(res.stdout, WT, "wt-here"), "kept: the worktree this command runs in");
    assert.match(mark(res.stdout, LOCAL, "wt-here") ?? "", /^kept: checked out in kept worktree /);
    assert.ok(existsSync(join(root, "wt-here")));
    assert.ok(localBranches(repo).includes("wt-here"));
  });

  test("cleanup --apply: a branch checked out in a kept worktree stays", () => {
    const { root, repo, res } = neverFixture();
    assert.equal(mark(res.stdout, WT, "wt-dirty"), "kept: uncommitted changes");
    assert.match(mark(res.stdout, LOCAL, "wt-dirty") ?? "", /^kept: checked out in kept worktree /);
    assert.ok(existsSync(join(root, "wt-dirty")));
    assert.ok(localBranches(repo).includes("wt-dirty"));
    assert.match(res.stdout, /removed 0 local item\(s\)\./);
  });
});

// F2: the delete is conditional on the proven sha.
describe("deleteBranchAt", () => {
  test("deleteBranchAt: a mismatching sha leaves the branch; the proven sha deletes it", () => {
    const { repo } = plainRepo();
    git(repo, ["branch", "keepme"]);
    const tip = git(repo, ["rev-parse", "keepme"]);
    const stale = "0".repeat(39) + "1";
    assert.notEqual(deleteBranchAt("keepme", stale, repo).status, 0);
    assert.equal(git(repo, ["rev-parse", "refs/heads/keepme"]), tip);
    assert.equal(deleteBranchAt("keepme", tip, repo).status, 0);
    assert.ok(!localBranches(repo).includes("keepme"));
  });
});
