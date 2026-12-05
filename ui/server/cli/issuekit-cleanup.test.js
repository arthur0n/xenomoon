// branch cleanup: pruneKeep and parseWorktrees (pure), plus a cleanup smoke test on a fixture repo with worktrees and a bare remote (#103).
import { test, after, before, describe } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
  existsSync,
  appendFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pruneKeep, parseWorktrees, deleteBranchAt } from "./issuekit-cleanup.js";

/** @typedef {import("./issuekit-push.js").Doctrine} Ways */
/** @type {{ prMain: NonNullable<Ways> }} */
const WAYS = { prMain: { model: "pr-into-main", prod: "main", dev: "main" } };

test("pruneKeep: keeps main and develop from the block, the base and the checked-out branch", () => {
  const ways = { model: /** @type {const} */ ("pr-into-develop"), prod: "live", dev: "integ" };
  const keep = pruneKeep(ways, "hotfix", "fix/1-x");
  assert.deepEqual([...keep].sort(), ["fix/1-x", "hotfix", "integ", "live"]);
  assert.deepEqual([...pruneKeep(WAYS.prMain, "main", "")], ["main"]);
});

// ── cleanup smoke tests (row 6b writes the full set) ──
const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));

/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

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

// ── cleanup behaviour groups (#103 row 6b): one fixture per group, built once ──
// The fake `gh` fails at once, so nothing here reaches the real GitHub API.

/** @type {string[]} */ const roots = [];
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** A repo with a bare origin, `main` pushed and a failing `gh` on PATH.
 * @returns {{ root: string, repo: string, env: NodeJS.ProcessEnv }} */
function baseRepo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ik-cleanup-")));
  roots.push(root);
  const repo = join(root, "repo");
  git(root, ["init", "-q", "--bare", "remote.git"]);
  git(root, ["init", "-q", "-b", "main", "repo"]);
  git(repo, ["config", "user.email", "t@example.invalid"]);
  git(repo, ["config", "user.name", "t"]);
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  writeFileSync(join(repo, "a.txt"), "a\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-qm", "init"]);
  git(repo, ["remote", "add", "origin", join(root, "remote.git")]);
  git(repo, ["push", "-q", "-u", "origin", "main"]);
  return { root, repo, env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` } };
}

/** @param {string} dir @param {string} file @param {string} msg */
function commitFile(dir, file, msg) {
  writeFileSync(join(dir, file), `${file}\n`);
  git(dir, ["add", "."]);
  git(dir, ["commit", "-qm", msg]);
}

/** Branch `name` with one commit of its own (`name.txt`), in a worktree at root/name or not.
 * @param {string} root @param {string} repo @param {string} name @param {boolean} inTree */
function ownWork(root, repo, name, inTree) {
  const dir = inTree ? join(root, name) : repo;
  if (inTree) git(repo, ["worktree", "add", "-q", "-b", name, dir, "main"]);
  else git(repo, ["switch", "-qc", name, "main"]);
  commitFile(dir, `${name}.txt`, name);
  if (!inTree) git(repo, ["switch", "-q", "main"]);
}

/** Land those branches' files on main as a new commit (what a squash merge leaves).
 * @param {string} repo @param {string[]} names */
function land(repo, names) {
  for (const n of names) writeFileSync(join(repo, `${n}.txt`), `${n}.txt\n`);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-qm", "squash"]);
  git(repo, ["push", "-q", "origin", "main"]);
}

/** @param {string} cwd @param {NodeJS.ProcessEnv} env @param {string[]} extra */
const cleanupIn = (cwd, env, extra) =>
  spawnSync(process.execPath, [CLI, "cleanup", "--base", "main", ...extra], {
    cwd,
    env,
    encoding: "utf8",
  });

/** The row of one section: its mark for the entry whose name is (or ends with) `name`.
 * @param {string} out @param {string} section header prefix @param {string} name
 * @returns {string | undefined} */
function mark(out, section, name) {
  const lines = out.split("\n");
  const at = lines.findIndex((l) => l.startsWith(section));
  assert.ok(at >= 0, `no section ${section}`);
  for (const l of lines.slice(at + 1)) {
    if (!l.startsWith("  ")) break;
    const [m = "", n = ""] = l.trim().split(/\s{2,}/);
    if (n === name || n.endsWith(`/${name}`)) return m;
  }
  return undefined;
}
const WT = "worktrees:";
const LOCAL = "local branches:";
const REMOTE = "remote branches on origin";

/** @param {string} repo @param {string} root */
const snapshot = (repo, root) => ({
  branches: git(repo, ["branch", "--format", "%(refname)"]),
  trees: git(repo, ["worktree", "list", "--porcelain"]),
  remote: git(repo, ["ls-remote", join(root, "remote.git")]),
});

/** @param {string} repo */
const localBranches = (repo) => git(repo, ["branch", "--format", "%(refname:short)"]).split("\n");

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

// The fixtures below skip the bare origin (no fetch, fewer git calls) so each test stays fast.
/** A repo on `main` with one commit, no origin, and the failing `gh` on PATH. */
function plainRepo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ik-cleanup-")));
  roots.push(root);
  const repo = join(root, "repo");
  git(root, ["init", "-q", "-b", "main", "repo"]);
  git(repo, ["config", "user.email", "t@example.invalid"]);
  git(repo, ["config", "user.name", "t"]);
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  commitFile(repo, "a.txt", "init");
  return { root, repo, env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` } };
}

// F1: a name git quotes under core.quotePath (space, newline, quote, non-ASCII) is proven exactly.
const ODD = 'odd na\nme "é".txt';
const ODD2 = `${ODD}.landed`;
/** @type {ReturnType<typeof buildOdd> | undefined} */ let oddFx;
function buildOdd() {
  const { repo, env } = plainRepo();
  git(repo, ["switch", "-qc", "odd-only", "main"]);
  commitFile(repo, ODD, "odd-only");
  git(repo, ["switch", "-q", "main"]);
  commitFile(repo, ODD2, "squash of odd-landed"); // main now holds ODD2
  // odd-landed: the same change on its own commit off the old tip (what a squash merge leaves)
  const own = git(repo, ["commit-tree", "HEAD^{tree}", "-p", "HEAD~1", "-m", "odd-landed"]);
  git(repo, ["branch", "odd-landed", own]);
  return { res: cleanupIn(repo, env, []) };
}
const oddFixture = () => (oddFx ??= buildOdd());

describe("cleanup proof on an oddly named file", () => {
  before(oddFixture);
  test("cleanup: only change an oddly named file absent from main → not merged; landed in main → merged", () => {
    const { res } = oddFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(mark(res.stdout, LOCAL, "odd-only"), "not merged");
    assert.equal(mark(res.stdout, LOCAL, "odd-landed"), "merged");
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

// F3: under pr-into-develop the proof is against main, never develop.
/** @type {ReturnType<typeof buildDevelop> | undefined} */ let devFx;
function buildDevelop() {
  const { root, repo, env } = plainRepo();
  mkdirSync(join(repo, ".xenomoon"));
  const ways = { way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" };
  writeFileSync(join(repo, ".xenomoon", "settings.json"), JSON.stringify({ waysOfWorking: ways }));
  appendFileSync(join(repo, ".git", "info", "exclude"), ".xenomoon/\n");
  git(repo, ["branch", "develop"]);
  ownWork(root, repo, "dev-only", false);
  git(repo, ["switch", "-q", "develop"]);
  git(repo, ["checkout", "-q", "dev-only", "--", "dev-only.txt"]);
  git(repo, ["commit", "-qm", "squash dev-only into develop"]);
  git(repo, ["switch", "-q", "main"]);
  /** @param {string[]} a */
  const cli = (a) =>
    spawnSync(process.execPath, [CLI, "cleanup", ...a], { cwd: repo, env, encoding: "utf8" });
  return { repo, res: cli(["--apply"]) };
}
const devFixture = () => (devFx ??= buildDevelop());

describe("cleanup under pr-into-develop", () => {
  before(devFixture);
  test("cleanup --apply: a branch merged into develop but not main is not merged and kept", () => {
    const { repo, res } = devFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /^# cleanup vs main /m);
    assert.equal(mark(res.stdout, LOCAL, "dev-only"), "not merged");
    assert.equal(mark(res.stdout, LOCAL, "develop"), "kept: main/develop of the way of working");
    assert.ok(localBranches(repo).includes("dev-only"));
  });
});

// F3 refusal: its own small fixture, the base repo plus the block; nothing else is built.
/** @type {ReturnType<typeof spawnSync> | undefined} */ let wrongBaseFx;
const wrongBaseFixture = () =>
  (wrongBaseFx ??= (() => {
    const { repo, env } = plainRepo();
    mkdirSync(join(repo, ".xenomoon"));
    const ways = { way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" };
    writeFileSync(
      join(repo, ".xenomoon", "settings.json"),
      JSON.stringify({ waysOfWorking: ways }),
    );
    const args = [CLI, "cleanup", "--base", "develop"];
    return spawnSync(process.execPath, args, { cwd: repo, env, encoding: "utf8" });
  })());

describe("cleanup --base refusal", () => {
  before(wrongBaseFixture);
  test("cleanup: a --base other than the recorded main is refused, saying so", () => {
    const r = wrongBaseFixture();
    assert.notEqual(r.status, 0);
    assert.match(String(r.stderr) + String(r.stdout), /--base develop is not this project's main/);
    assert.doesNotMatch(String(r.stdout), /removed/);
  });
});

// R1–R4: one light fixture. main: init (a.txt) → c2 (b.txt = a.txt's bytes, develop.txt; tag
// `main` here) → c3 (tagd.txt). `ren` renames a.txt to b.txt off init; `gl` only adds a gitlink
// under diff.ignoreSubmodules=all; `develop` landed in c2; `tagd` landed in c3; `alias` is a
// symbolic ref to develop. One --apply run.
/** @type {ReturnType<typeof buildRefs> | undefined} */ let refsFx;
function buildRefs() {
  const { root, repo, env } = plainRepo();
  const init = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["config", "diff.ignoreSubmodules", "all"]);
  git(repo, ["switch", "-qc", "ren"]);
  git(repo, ["mv", "a.txt", "b.txt"]);
  git(repo, ["commit", "-qm", "rename"]);
  git(repo, ["switch", "-qc", "gl", "main"]);
  git(repo, ["update-index", "--add", "--cacheinfo", `160000,${init},sub`]);
  git(repo, ["commit", "-qm", "gitlink"]);
  ownWork(root, repo, "develop", false);
  writeFileSync(join(repo, "b.txt"), "a.txt\n");
  commitFile(repo, "develop.txt", "squash develop"); // c2: develop.txt and b.txt
  ownWork(root, repo, "tagd", false);
  commitFile(repo, "tagd.txt", "squash tagd"); // c3
  git(repo, ["tag", "main", "HEAD~1"]); // last: after it, a bare `main` is ambiguous
  git(repo, ["symbolic-ref", "refs/heads/alias", "refs/heads/develop"]);
  return { repo, res: cleanupIn(repo, env, ["--apply"]) };
}
const refsFixture = () => (refsFx ??= buildRefs());

describe("cleanup proof edges: rename, gitlink, symbolic ref, ambiguous base", () => {
  before(refsFixture);
  test("cleanup: a branch that renames a file main keeps is not merged", () => {
    const { res } = refsFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(mark(res.stdout, LOCAL, "ren"), "not merged");
  });
  test("cleanup: a gitlink-only change hidden by diff.ignoreSubmodules=all is not merged", () => {
    assert.equal(mark(refsFixture().res.stdout, LOCAL, "gl"), "not merged");
  });
  test("cleanup --apply: a symbolic ref is kept and its target and main stay", () => {
    const { repo, res } = refsFixture();
    assert.equal(mark(res.stdout, LOCAL, "alias"), "kept: symbolic ref to refs/heads/develop");
    const left = git(repo, ["for-each-ref", "refs/heads", "--format=%(refname)"]).split("\n");
    for (const n of ["alias", "develop", "main"]) assert.ok(left.includes(`refs/heads/${n}`), n);
  });
  test("cleanup: a tag named main does not change the verdict on a branch merged into main", () => {
    assert.equal(mark(refsFixture().res.stdout, LOCAL, "tagd"), "removed");
  });
});

// Diff helpers must not fake equality. On git 2.51 `diff.external` alone does not fool `--quiet`;
// with `diff.trustExitCode=true` its exit 0 does. A textconv mapping every version to "" fools it
// too. `xd` changes b.txt (external helper only); `tc` changes a.txt (textconv driver `fake`).
/** @type {ReturnType<typeof buildHelpers> | undefined} */ let helpersFx;
function buildHelpers() {
  const { root, repo, env } = plainRepo();
  writeFileSync(join(root, "bin", "same"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  git(repo, ["config", "diff.external", join(root, "bin", "same")]);
  git(repo, ["config", "diff.trustExitCode", "true"]);
  git(repo, ["config", "diff.fake.textconv", "true"]);
  writeFileSync(join(repo, ".git", "info", "attributes"), "a.txt diff=fake\n");
  git(repo, ["switch", "-qc", "xd"]);
  commitFile(repo, "b.txt", "xd");
  git(repo, ["switch", "-qc", "tc", "main"]);
  writeFileSync(join(repo, "a.txt"), "changed\n");
  git(repo, ["commit", "-qam", "tc"]);
  git(repo, ["switch", "-q", "main"]);
  return { repo, res: cleanupIn(repo, env, ["--apply"]) };
}
const helpersFixture = () => (helpersFx ??= buildHelpers());

describe("cleanup proof ignores diff helpers", () => {
  before(helpersFixture);
  test("cleanup --apply: a file that differs under diff.external or textconv is not merged and kept", () => {
    const { repo, res } = helpersFixture();
    assert.equal(res.status, 0, res.stderr);
    assert.equal(mark(res.stdout, LOCAL, "xd"), "not merged");
    assert.equal(mark(res.stdout, LOCAL, "tc"), "not merged");
    const left = localBranches(repo);
    for (const n of ["xd", "tc"]) assert.ok(left.includes(n), n);
  });
});
