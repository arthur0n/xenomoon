// branch cleanup: pruneKeep and parseWorktrees (pure), plus a cleanup smoke test and the list and --apply groups on a fixture repo with worktrees and a bare remote (#103).
import { test, after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { existsSync, appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pruneKeep, parseWorktrees, sweepRemovedTrees } from "./issuekit-cleanup.js";
import {
  git,
  cleanRoots,
  baseRepo,
  ownWork,
  land,
  cleanupIn,
  mark,
  WT,
  LOCAL,
  REMOTE,
  snapshot,
  localBranches,
} from "./issuekit-cleanup.fixture.js";

/** @typedef {import("./issuekit-push.js").Doctrine} Ways */
/** @type {{ prMain: NonNullable<Ways> }} */
const WAYS = { prMain: { model: "pr-into-main", prod: "main", dev: "main", worktrees: true } };

test("pruneKeep: keeps main and develop from the block, the base and the checked-out branch", () => {
  const ways = {
    model: /** @type {const} */ ("pr-into-develop"),
    prod: "live",
    dev: "integ",
    worktrees: true,
  };
  const keep = pruneKeep(ways, "hotfix", "fix/1-x");
  assert.deepEqual([...keep].sort(), ["fix/1-x", "hotfix", "integ", "live"]);
  assert.deepEqual([...pruneKeep(WAYS.prMain, "main", "")], ["main"]);
});

test("parseWorktrees: first entry is the main checkout; branch, detached, locked, prunable", () => {
  const text = [
    "worktree /r\nHEAD aaa\nbranch refs/heads/main",
    "worktree /w1\nHEAD bbb\ndetached\nlocked reason here",
    "worktree /w2\nHEAD ccc\nbranch refs/heads/fix/1-x\nprunable gitdir file points to non-existent location",
  ].join("\n\n");
  const t = parseWorktrees(text);
  assert.deepEqual(
    t.map((x) => [x.path, x.head, x.branch, x.locked, x.prunable]),
    [
      ["/r", "aaa", "main", false, false],
      ["/w1", "bbb", "", true, false],
      ["/w2", "ccc", "fix/1-x", false, true],
    ],
  );
});

/** @type {ReturnType<typeof buildSmoke> | undefined} */ let smokeFx;
function buildSmoke() {
  const { root, repo, env } = baseRepo();
  ownWork(root, repo, "done", false); // proven: its work is in main (squash-style)
  ownWork(root, repo, "wt-clean", true);
  land(repo, ["done", "wt-clean"]);
  ownWork(root, repo, "open", false);
  git(repo, ["worktree", "add", "-q", "-b", "wt-dirty", join(root, "wt-dirty"), "main"]);
  appendFileSync(join(root, "wt-dirty", "a.txt"), "x\n");
  const list = cleanupIn(repo, env, []);
  const listedTree = existsSync(join(root, "wt-clean"));
  const applied = cleanupIn(repo, env, ["--apply"]);
  return { root, repo, list, listedTree, applied };
}

describe("cleanup smoke", () => {
  before(() => {
    smokeFx = buildSmoke();
  });
  test("cleanup: list removes nothing; --apply removes only the proven local branch and clean worktree", () => {
    const { root, repo, list, listedTree, applied } = /** @type {NonNullable<typeof smokeFx>} */ (
      smokeFx
    );
    assert.equal(list.status, 0, list.stderr);
    assert.match(list.stdout, /merged\s+\S*wt-clean\s+\[wt-clean\] clean/);
    assert.match(list.stdout, /kept: uncommitted changes\s+\S*wt-dirty/);
    assert.match(list.stdout, /not merged\s+open/);
    assert.match(list.stdout, /delete_branch_on_merge: (could not read|on|off)/);
    assert.ok(listedTree, "list must not remove anything");
    assert.equal(applied.status, 0, applied.stderr);
    assert.ok(!existsSync(join(root, "wt-clean")), "the clean merged worktree is removed");
    assert.ok(existsSync(join(root, "wt-dirty")), "the dirty worktree stays");
    const left = git(repo, ["branch", "--format", "%(refname:short)"]).split("\n").sort();
    assert.deepEqual(left, ["main", "open", "wt-dirty"]);
    assert.equal(git(repo, ["ls-remote", "--heads", "origin", "main"]).length > 0, true);
  });
});

after(cleanRoots);

/** @type {ReturnType<typeof buildList> | undefined} */ let listFx;
function buildList() {
  const { root, repo, env } = baseRepo();
  ownWork(root, repo, "wt-clean", true);
  ownWork(root, repo, "sq", false);
  ownWork(root, repo, "open", false);
  ownWork(root, repo, "wt-open", true);
  for (const n of ["rm-merged", "rm-open"]) {
    ownWork(root, repo, n, false);
    git(repo, ["push", "-q", "origin", n]);
    git(repo, ["branch", "-D", n]);
  }
  land(repo, ["wt-clean", "sq", "rm-merged"]);
  for (const n of ["wt-dirty", "wt-untracked"])
    git(repo, ["worktree", "add", "-q", "-b", n, join(root, n), "main"]);
  appendFileSync(join(root, "wt-dirty", "a.txt"), "x\n");
  writeFileSync(join(root, "wt-untracked", "new.txt"), "n\n");
  const before = snapshot(repo, root);
  const res = cleanupIn(repo, env, []);
  return { before, after: snapshot(repo, root), res };
}
const listFixture = () => (listFx ??= buildList());

describe("cleanup list", () => {
  before(listFixture);

  test("cleanup list: worktrees show merged, kept: uncommitted changes, kept: untracked files", () => {
    const { res } = listFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(mark(res.stdout, WT, "wt-clean"), "merged");
    assert.equal(mark(res.stdout, WT, "wt-dirty"), "kept: uncommitted changes");
    assert.equal(mark(res.stdout, WT, "wt-untracked"), "kept: untracked files");
  });

  test("cleanup list: a squash-merged local branch is merged, an unmerged one is not merged", () => {
    const { res } = listFixture();
    assert.equal(mark(res.stdout, LOCAL, "sq"), "merged");
    assert.equal(mark(res.stdout, LOCAL, "open"), "not merged");
    // Regression guards (#103): a branch in a clean unmerged worktree reads not merged, not kept;
    // a branch still on the base tip is kept with "no work of its own yet".
    assert.equal(mark(res.stdout, WT, "wt-open"), "not merged");
    assert.equal(mark(res.stdout, LOCAL, "wt-open"), "not merged");
    assert.equal(mark(res.stdout, LOCAL, "wt-dirty"), "kept: no work of its own yet (tip = main)");
  });

  test("cleanup list: remote branches get their mark and are listed only", () => {
    const { res } = listFixture();
    assert.match(res.stdout, /remote branches on origin \(listed only, never removed here\)/);
    assert.equal(mark(res.stdout, REMOTE, "origin/rm-merged"), "merged");
    assert.equal(mark(res.stdout, REMOTE, "origin/rm-open"), "not merged");
    assert.equal(mark(res.stdout, REMOTE, "origin/main"), "kept: protected branch");
    const remoteLines = res.stdout.split("\n").filter((l) => /origin\/rm-/.test(l));
    assert.equal(remoteLines.length, 2);
    assert.ok(remoteLines.every((l) => !l.includes("--apply removes it")));
  });

  test("cleanup list: changes nothing (branches, worktrees, remote); the gh line reads could not read", () => {
    const { before, after: now, res } = listFixture();
    assert.deepEqual(now, before);
    assert.match(res.stdout, /delete_branch_on_merge: could not read/);
    assert.doesNotMatch(res.stdout, /removed \d+ local item/);
  });
});

/** @type {ReturnType<typeof buildApply> | undefined} */ let applyFx;
function buildApply() {
  const { root, repo, env } = baseRepo();
  ownWork(root, repo, "done", false);
  ownWork(root, repo, "wt-clean", true);
  ownWork(root, repo, "open", false);
  ownWork(root, repo, "rm-merged", false);
  git(repo, ["push", "-q", "origin", "rm-merged"]);
  git(repo, ["branch", "-D", "rm-merged"]);
  land(repo, ["done", "wt-clean", "rm-merged"]);
  git(repo, ["worktree", "add", "-q", "-b", "wt-dirty", join(root, "wt-dirty"), "main"]);
  appendFileSync(join(root, "wt-dirty", "a.txt"), "x\n");
  const before = snapshot(repo, root);
  const res = cleanupIn(repo, env, ["--apply"]);
  return { root, repo, before, res };
}
const applyFixture = () => (applyFx ??= buildApply());

describe("cleanup --apply", () => {
  before(applyFixture);

  test("cleanup --apply: removes exactly the merged local branches and the clean merged worktree", () => {
    const { root, repo, res } = applyFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(mark(res.stdout, WT, "wt-clean"), "removed");
    assert.equal(mark(res.stdout, LOCAL, "done"), "removed");
    assert.equal(mark(res.stdout, LOCAL, "wt-clean"), "removed");
    assert.match(res.stdout, /removed 3 local item\(s\)\./);
    assert.ok(!existsSync(join(root, "wt-clean")));
    assert.deepEqual(localBranches(repo).sort(), ["main", "open", "wt-dirty"]);
    assert.ok(existsSync(join(root, "wt-dirty")), "the dirty worktree stays");
  });

  test("cleanup --apply: never touches a remote branch", () => {
    const { root, before, repo } = applyFixture();
    assert.equal(snapshot(repo, root).remote, before.remote);
    assert.match(before.remote, /refs\/heads\/rm-merged/);
  });
});

// #170: the Codex brokers started in a worktree the cleanup removed are swept, one sweep per tree.
test("sweepRemovedTrees sweeps each removed worktree only, reports what it found, never rejects", async () => {
  /** @type {string[]} */
  const swept = [];
  /** @param {string} name @param {string} mark @param {"worktree" | "local"} [kind] */
  const item = (name, mark, kind = "worktree") => ({
    kind,
    name,
    sha: "s",
    mark,
    detail: "",
    removable: true,
  });
  const lines = await sweepRemovedTrees(
    [item("/r/wt-a", "removed"), item("/r/wt-b", "kept: dirty"), item("b", "removed", "local"), item("/r/wt-c", "removed"), item("/r/wt-d", "removed")],
    async (dir) => {
      swept.push(dir);
      if (dir === "/r/wt-d") throw new Error("ps gone");
      return dir === "/r/wt-a" ? { outcome: "stopped", reason: "stopped 1 broker(s)" } : { outcome: "none", reason: "no broker" };
    },
  ); // prettier-ignore
  assert.deepEqual(swept, ["/r/wt-a", "/r/wt-c", "/r/wt-d"]);
  assert.deepEqual(lines, [
    "codex: broker sweep stopped in /r/wt-a: stopped 1 broker(s)",
    "codex: broker sweep failed in /r/wt-d: ps gone",
  ]);
});
