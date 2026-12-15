// `issuekit worktree` against real git: the verb is spawned (it reads process.cwd()) in temp
// clones of a bare origin, with a `gh` stub on PATH that answers `issue view` with a title.
// Two describe blocks, one origin + clone each: worktrees on (tests run in order, each uses its
// own issue number) and worktrees off (each test leaves the clone clean and on main).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { issueBranchName } from "./issuekit-plumb.js";
import { mainCheckout, worktreePath } from "./issuekit-worktree.js";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "issuekit.js");

/** @param {string} cwd @param {string[]} args @returns {string} */
const git = (cwd, args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();

/** @param {string} dir @param {string} file @param {string} msg */
const commitFile = (dir, file, msg) => {
  writeFileSync(path.join(dir, file), `${msg}\n`);
  git(dir, ["add", file]);
  git(dir, ["commit", "-q", "-m", msg]);
};

/** One bare origin + a pusher ("other") + the clone ("proj", the main checkout under test) with
 * a gh stub and a `.xenomoon/settings.json` (git-excluded, so it never reads as dirty).
 * @param {string} prefix */
function makeRepo(prefix) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  const origin = path.join(root, "origin.git");
  const other = path.join(root, "other");
  const clone = path.join(root, "proj");
  const bin = path.join(root, "bin");
  git(root, ["init", "-q", "--bare", "-b", "main", origin]);
  git(root, ["clone", "-q", origin, other]);
  git(other, ["checkout", "-q", "-b", "main"]);
  commitFile(other, "a.txt", "one");
  git(other, ["push", "-q", "origin", "main"]);
  git(root, ["clone", "-q", origin, clone]);
  mkdirSync(bin);
  writeFileSync(path.join(bin, "gh"), `#!/bin/sh\necho '{"title":"Some title!"}'\n`);
  chmodSync(path.join(bin, "gh"), 0o755);
  mkdirSync(path.join(clone, ".xenomoon"));
  writeFileSync(path.join(clone, ".git", "info", "exclude"), ".xenomoon\n", { flag: "a" });
  /** @param {object | null} block */
  const setWays = (block) => {
    const file = path.join(clone, ".xenomoon", "settings.json");
    if (block === null) {
      if (existsSync(file)) unlinkSync(file);
    } else writeFileSync(file, JSON.stringify({ waysOfWorking: block }));
  };
  /** @param {string} cwd @param {string[]} args */
  const verb = (cwd, args) => {
    const r = spawnSync("node", [CLI, "worktree", ...args, "--repo", "o/r"], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
    return { status: r.status, out: r.stdout, err: r.stderr };
  };
  const worktrees = () => git(clone, ["worktree", "list", "--porcelain"]).split("\n").filter((l) => l.startsWith("worktree ")); // prettier-ignore
  /** Origin commits the clone does not have yet (its local main stays behind). @param {string} file @param {string} msg */
  const originAdvances = (file, msg) => {
    commitFile(other, file, msg);
    git(other, ["push", "-q", "origin", "main"]);
  };
  return { root, origin, other, clone, setWays, verb, worktrees, originAdvances };
}

describe("worktree: built in worktrees (pr-into-main)", () => {
  /** @type {ReturnType<typeof makeRepo>} */
  let r;
  before(() => {
    r = makeRepo("ik-wt-on-");
    r.setWays({ way: "pr-into-main", main: "main", goLive: "none" });
    r.originAdvances("b.txt", "two"); // local main is now BEHIND origin/main
  });
  after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });

  test("a new issue branch from origin/main in the sibling; the main checkout is untouched", () => {
    const mainHead = git(r.clone, ["rev-parse", "HEAD"]);
    const originHead = git(r.origin, ["rev-parse", "main"]);
    assert.notEqual(mainHead, originHead, "setup: local main is behind origin");
    const out = r.verb(r.clone, ["1"]);
    assert.equal(out.status, 0, out.err);
    const wt = path.join(r.root, "proj-1");
    assert.match(out.out, new RegExp(`worktree: ${wt}`));
    assert.equal(git(wt, ["rev-parse", "HEAD"]), originHead);
    assert.equal(git(wt, ["rev-parse", "--abbrev-ref", "HEAD"]), "fix/1-some-title");
    assert.equal(git(r.clone, ["rev-parse", "HEAD"]), mainHead);
    assert.equal(git(r.clone, ["rev-parse", "--abbrev-ref", "HEAD"]), "main");
    assert.equal(git(r.clone, ["status", "--porcelain"]), "");
    assert.equal(existsSync(path.join(r.clone, "b.txt")), false);
    assert.equal(r.worktrees().length, 2);
  });

  test("a dirty main checkout is listed, does not block, and is left alone", () => {
    const dirty = path.join(r.clone, "scratch.txt");
    writeFileSync(dirty, "wip\n");
    try {
      const out = r.verb(r.clone, ["2"]);
      assert.equal(out.status, 0, out.err);
      assert.match(out.out, /FYI — the main checkout .* has uncommitted entries/);
      assert.match(out.out, /\?\? scratch\.txt/);
      assert.equal(existsSync(path.join(r.root, "proj-2")), true);
      assert.equal(existsSync(dirty), true);
    } finally {
      rmSync(dirty, { force: true });
    }
  });

  test("a second run for the same issue refuses (exit 1), names --branch and makes nothing", () => {
    const before = r.worktrees();
    const branches = git(r.clone, ["branch", "--list"]);
    const out = r.verb(r.clone, ["2"]);
    assert.equal(out.status, 1);
    assert.match(out.err, /already exists; nothing made/);
    assert.match(out.err, /--branch fix\/2-some-title/);
    assert.deepEqual(r.worktrees(), before);
    assert.equal(git(r.clone, ["branch", "--list"]), branches);
  });

  test("a sibling folder already in the way refuses (exit 1) before any branch is made", () => {
    const folder = path.join(r.root, "proj-6");
    mkdirSync(folder);
    const listed = r.worktrees();
    const out = r.verb(r.clone, ["6"]);
    assert.equal(out.status, 1);
    assert.match(out.err, new RegExp(`${folder} already exists; nothing made`));
    assert.equal(git(r.clone, ["branch", "--list", "fix/6-some-title"]), "");
    assert.deepEqual(r.worktrees(), listed);
    assert.equal(existsSync(path.join(folder, ".git")), false);
    rmSync(folder, { recursive: true });
  });

  test("an existing branch, local or only on origin, refuses (exit 1) and makes no worktree", () => {
    git(r.clone, ["branch", "fix/3-some-title"]);
    const local = r.verb(r.clone, ["3"]);
    assert.equal(local.status, 1);
    assert.match(local.err, /branch fix\/3-some-title already exists; nothing made/);
    assert.match(local.err, /--branch/);
    git(r.clone, ["branch", "-q", "-D", "fix/3-some-title"]);
    git(r.other, ["push", "-q", "origin", "main:refs/heads/fix/3-some-title"]);
    const remote = r.verb(r.clone, ["3"]);
    assert.equal(remote.status, 1);
    assert.match(remote.err, /branch fix\/3-some-title already exists; nothing made/);
    assert.equal(existsSync(path.join(r.root, "proj-3")), false);
    assert.equal(r.worktrees().length, 3);
    assert.equal(git(r.clone, ["branch", "--list", "fix/3-some-title"]), "");
  });

  test("run from inside a worktree, the target is still the main checkout's sibling", () => {
    const inside = path.join(r.root, "proj-1");
    const out = r.verb(inside, ["4"]);
    assert.equal(out.status, 0, out.err);
    assert.equal(existsSync(path.join(r.root, "proj-4")), true);
    assert.equal(existsSync(path.join(inside, "..", "proj-1-4")), false);
    assert.equal(mainCheckout(inside), r.clone);
  });

  test("--branch <existing> on a branch only origin has creates the worktree on it", () => {
    git(r.other, ["checkout", "-q", "-b", "feature/x"]);
    commitFile(r.other, "x.txt", "feature");
    git(r.other, ["push", "-q", "origin", "feature/x"]);
    const tip = git(r.other, ["rev-parse", "HEAD"]);
    assert.equal(git(r.clone, ["branch", "--list", "feature/x"]), "");
    const out = r.verb(r.clone, ["5", "--branch", "feature/x"]);
    assert.equal(out.status, 0, out.err);
    const wt = path.join(r.root, "proj-5");
    assert.equal(git(wt, ["rev-parse", "--abbrev-ref", "HEAD"]), "feature/x");
    assert.equal(git(wt, ["rev-parse", "HEAD"]), tip);
    assert.equal(git(r.clone, ["rev-parse", "--abbrev-ref", "HEAD"]), "main");
  });
});

describe("worktree --branch: a branch only this clone has must be named for the issue (#177)", () => {
  /** @type {ReturnType<typeof makeRepo>} */
  let r;
  before(() => {
    r = makeRepo("ik-wt-name-");
    r.setWays({ way: "pr-into-main", main: "main", goLive: "none" });
  });
  after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });

  test("local only, no upstream, not named for the issue: refused, nothing made, the rename printed", () => {
    git(r.clone, ["branch", "wip/my-work"]);
    const listed = r.worktrees();
    const out = r.verb(r.clone, ["10", "--branch", "wip/my-work"]);
    assert.equal(out.status, 1, out.out);
    assert.match(out.err, /wip\/my-work exists only here, has no upstream and is not named for issue 10.*nothing made/); // prettier-ignore
    assert.match(out.err, /git branch -m 'wip\/my-work' 'fix\/10-my-work'/);
    assert.equal(existsSync(path.join(r.root, "proj-10")), false);
    assert.deepEqual(r.worktrees(), listed);
  });

  test("a branch named for another issue is refused too", () => {
    git(r.clone, ["branch", "fix/110-other"]);
    const out = r.verb(r.clone, ["11", "--branch", "fix/110-other"]);
    assert.equal(out.status, 1, out.out);
    assert.match(out.err, /git branch -m 'fix\/110-other' 'fix\/11-other'/);
    assert.equal(existsSync(path.join(r.root, "proj-11")), false);
  });

  test("a name with shell syntax is single-quoted in the printed rename", () => {
    git(r.clone, ["branch", "wip/it's$(id)"]);
    const out = r.verb(r.clone, ["16", "--branch", "wip/it's$(id)"]);
    assert.equal(out.status, 1, out.out);
    assert.match(out.err, /git branch -m 'wip\/it'\\''s\$\(id\)' 'fix\/16-[a-z0-9-]*'\n/);
  });

  test("a name origin has only as a tag (the fetch succeeds) is still refused with the rename", () => {
    git(r.other, ["push", "-q", "origin", "main:refs/tags/wip/tagged"]);
    git(r.clone, ["branch", "--no-track", "wip/tagged", "main"]);
    const out = r.verb(r.clone, ["17", "--branch", "wip/tagged"]);
    assert.equal(out.status, 1, out.out);
    assert.match(out.err, /git branch -m 'wip\/tagged' 'fix\/17-tagged'/);
    assert.equal(existsSync(path.join(r.root, "proj-17")), false);
  });

  test("origin cannot be asked: not the rename refusal, the local branch is used as before", () => {
    git(r.clone, ["branch", "wip/offline"]);
    const url = git(r.clone, ["remote", "get-url", "origin"]);
    git(r.clone, ["remote", "set-url", "origin", path.join(r.root, "gone.git")]);
    try {
      const out = r.verb(r.clone, ["15", "--branch", "wip/offline"]);
      assert.doesNotMatch(out.err, /Rename it first/);
      assert.equal(out.status, 0, out.err);
    } finally {
      git(r.clone, ["remote", "set-url", "origin", url]);
    }
  });

  test("local only, no upstream, named for the issue: the worktree is made on it", () => {
    git(r.clone, ["branch", "fix/12-own-work"]);
    const out = r.verb(r.clone, ["12", "--branch", "fix/12-own-work"]);
    assert.equal(out.status, 0, out.err);
    assert.equal(git(path.join(r.root, "proj-12"), ["rev-parse", "--abbrev-ref", "HEAD"]), "fix/12-own-work"); // prettier-ignore
  });

  test("local only, not named for the issue, but with an upstream: the worktree is made on it", () => {
    git(r.clone, ["branch", "--track", "topic", "origin/main"]);
    const out = r.verb(r.clone, ["13", "--branch", "topic"]);
    assert.equal(out.status, 0, out.err);
    assert.equal(git(path.join(r.root, "proj-13"), ["rev-parse", "--abbrev-ref", "HEAD"]), "topic");
  });

  test("local, not named for the issue, no upstream, but also on origin: the worktree is made on it", () => {
    git(r.other, ["push", "-q", "origin", "main:refs/heads/shared/x"]);
    git(r.clone, ["branch", "--no-track", "shared/x", "main"]);
    const out = r.verb(r.clone, ["14", "--branch", "shared/x"]);
    assert.equal(out.status, 0, out.err);
    assert.equal(git(path.join(r.root, "proj-14"), ["rev-parse", "--abbrev-ref", "HEAD"]), "shared/x"); // prettier-ignore
  });
});

describe("worktree: not built in worktrees", () => {
  /** @type {ReturnType<typeof makeRepo>} */
  let r;
  before(() => {
    r = makeRepo("ik-wt-off-");
    r.setWays({ way: "push-to-main", main: "main", goLive: "none" });
  });
  after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });

  /** No sibling worktree was made: git knows one, and no <proj>-N folder sits beside it. */
  const nothingMade = () => {
    assert.equal(r.worktrees().length, 1);
    assert.equal(existsSync(path.join(r.root, "proj-9")), false);
  };

  test("push-to-main, clean and current: prints the main checkout, makes no worktree and no branch", () => {
    const out = r.verb(r.clone, ["9"]);
    assert.equal(out.status, 0, out.err);
    assert.match(out.out, new RegExp(`build in the main checkout: ${r.clone}`));
    assert.doesNotMatch(out.out, /branch:/);
    assert.equal(git(r.clone, ["rev-parse", "--abbrev-ref", "HEAD"]), "main");
    assert.equal(git(r.clone, ["branch", "--list", "--format=%(refname:short)"]), "main");
    nothingMade();
  });

  test("pr-into-main with worktree: false: the issue branch at origin's sha, switched to in the main checkout", () => {
    r.setWays({ way: "pr-into-main", main: "main", goLive: "none", worktree: false });
    const originHead = git(r.origin, ["rev-parse", "main"]);
    try {
      const out = r.verb(r.clone, ["9"]);
      assert.equal(out.status, 0, out.err);
      assert.match(out.out, new RegExp(`branch: fix/9-some-title  \\(from origin/main @ ${originHead}\\)`)); // prettier-ignore
      assert.match(out.out, new RegExp(`build in the main checkout: ${r.clone}`));
      assert.equal(git(r.clone, ["rev-parse", "--abbrev-ref", "HEAD"]), "fix/9-some-title");
      assert.equal(git(r.clone, ["rev-parse", "HEAD"]), originHead);
      nothingMade();
      const again = r.verb(r.clone, ["9"]);
      assert.equal(again.status, 1, "an existing issue branch refuses");
      assert.match(again.err, /branch fix\/9-some-title already exists; nothing made/);
      assert.match(again.err, /--branch fix\/9-some-title/);
    } finally {
      git(r.clone, ["switch", "-q", "main"]);
      git(r.clone, ["branch", "-q", "-D", "fix/9-some-title"]);
      r.setWays({ way: "push-to-main", main: "main", goLive: "none" });
    }
  });

  test("a dirty main checkout refuses (exit 1), listing the entry", () => {
    const dirty = path.join(r.clone, "wip.txt");
    writeFileSync(dirty, "x\n");
    try {
      const out = r.verb(r.clone, ["9"]);
      assert.equal(out.status, 1);
      assert.match(out.err, /not ready to build in .* uncommitted entries/);
      assert.match(out.err, /\?\? wip\.txt/);
      assert.doesNotMatch(out.out, /build in the main checkout/);
      nothingMade();
    } finally {
      rmSync(dirty, { force: true });
    }
  });

  test("a main checkout behind origin refuses (exit 1) and prints pull --ff-only", () => {
    r.originAdvances("b.txt", "two");
    const out = r.verb(r.clone, ["9"]);
    assert.equal(out.status, 1);
    assert.match(out.err, /1 commit\(s\) behind origin\/main/);
    assert.match(out.err, /pull --ff-only/);
    assert.doesNotMatch(out.out, /build in the main checkout/);
    assert.equal(existsSync(path.join(r.clone, "b.txt")), false, "nothing was pulled");
    nothingMade();
  });

  test("no way of working recorded refuses (exit 1) with the no-way message", () => {
    r.setWays(null);
    const out = r.verb(r.clone, ["9"]);
    assert.equal(out.status, 1);
    assert.match(out.err, /worktree: no way of working recorded for /);
    assert.match(out.err, /no valid `waysOfWorking` block/);
    nothingMade();
  });
});

describe("worktree: false, HEAD must sit on the pinned base before the branch is cut", () => {
  /** @type {ReturnType<typeof makeRepo>} */
  let r;
  before(() => {
    r = makeRepo("ik-wt-head-");
    r.setWays({ way: "pr-into-main", main: "main", goLive: "none", worktree: false });
  });
  after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });

  /** Under pr-into-main with worktree: false, run issue 9 from where `setup` leaves the clone;
   * it refuses (exit 1) with `reason`, and HEAD, its branch and the branch list stay as they were.
   * @param {() => void} setup @param {RegExp} reason @param {() => void} undo */
  const refusesWhere = (setup, reason, undo) => {
    try {
      setup();
      const head = git(r.clone, ["rev-parse", "HEAD"]);
      const ref = git(r.clone, ["rev-parse", "--symbolic-full-name", "HEAD"]);
      const branches = git(r.clone, ["branch", "--list", "--format=%(refname:short)"]);
      const out = r.verb(r.clone, ["9"]);
      assert.equal(out.status, 1, out.out);
      assert.match(out.err, /not ready to build in .* nothing changed/);
      assert.match(out.err, reason);
      assert.doesNotMatch(out.out, /build in the main checkout|branch:/);
      assert.equal(git(r.clone, ["rev-parse", "HEAD"]), head);
      assert.equal(git(r.clone, ["rev-parse", "--symbolic-full-name", "HEAD"]), ref);
      assert.equal(git(r.clone, ["branch", "--list", "--format=%(refname:short)"]), branches);
      assert.equal(r.worktrees().length, 1);
    } finally {
      undo();
    }
  };

  test("worktree: false on another branch (a previous issue's) refuses and leaves HEAD there", () => {
    refusesWhere(
      () => git(r.clone, ["switch", "-q", "-c", "fix/7-previous"]),
      /HEAD is on fix\/7-previous, not main; finish or publish that issue/,
      () => {
        git(r.clone, ["switch", "-q", "main"]);
        git(r.clone, ["branch", "-q", "-D", "fix/7-previous"]);
      },
    );
  });

  test("worktree: false on a detached HEAD refuses and leaves HEAD detached", () => {
    refusesWhere(
      () => git(r.clone, ["switch", "-q", "--detach", "HEAD"]),
      /HEAD is detached; switch to main/,
      () => {
        git(r.clone, ["switch", "-q", "main"]);
      },
    );
  });

  test("worktree: false with a local commit not on origin refuses and keeps the commit", () => {
    const start = git(r.clone, ["rev-parse", "HEAD"]);
    refusesWhere(
      () => {
        commitFile(r.clone, "local.txt", "local only");
      },
      /main has 1 local commit\(s\) not on origin\/main; publish or drop them/,
      () => git(r.clone, ["reset", "-q", "--hard", start]),
    );
  });
});

describe("worktree: refusals and the pinned base", () => {
  /** @type {ReturnType<typeof makeRepo>} */
  let r;
  before(() => {
    r = makeRepo("ik-wt-pin-");
    r.setWays({ way: "pr-into-main", main: "main", goLive: "none" });
  });
  after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });

  test("a bare repository (nested in another repo, or via its linked worktree) refuses and makes nothing", () => {
    const enclosing = path.join(r.root, "encl");
    mkdirSync(enclosing);
    git(enclosing, ["init", "-q", "-b", "main"]);
    commitFile(enclosing, "e.txt", "enclosing");
    const bare = path.join(enclosing, "inner.git");
    git(r.root, ["clone", "-q", "--bare", r.origin, bare]);
    mkdirSync(path.join(bare, ".xenomoon"));
    writeFileSync(path.join(bare, ".xenomoon", "settings.json"), JSON.stringify({ waysOfWorking: { way: "pr-into-main", main: "main", goLive: "none" } })); // prettier-ignore
    const linked = path.join(r.root, "linked");
    git(bare, ["worktree", "add", "-q", linked, "main"]);
    mkdirSync(path.join(linked, ".xenomoon"));
    writeFileSync(path.join(linked, ".xenomoon", "settings.json"), JSON.stringify({ waysOfWorking: { way: "pr-into-main", main: "main", goLive: "none" } })); // prettier-ignore
    const encWorktrees = git(enclosing, ["worktree", "list", "--porcelain"]);
    const bareWorktrees = git(bare, ["worktree", "list", "--porcelain"]);
    const branches = () => git(bare, ["branch", "--list", "--format=%(refname:short)"]);
    const branchesBefore = branches();
    for (const cwd of [bare, linked]) {
      const out = r.verb(cwd, ["7"]);
      assert.equal(out.status, 1, `${cwd}: ${out.out}`);
      assert.match(out.err, /a bare repository has no main checkout to build from; nothing made/);
    }
    assert.equal(existsSync(path.join(r.root, "encl-7")), false);
    assert.equal(existsSync(path.join(enclosing, "inner.git-7")), false);
    assert.equal(git(enclosing, ["worktree", "list", "--porcelain"]), encWorktrees);
    assert.equal(git(bare, ["worktree", "list", "--porcelain"]), bareWorktrees);
    assert.equal(branches(), branchesBefore);
    assert.equal(git(enclosing, ["branch", "--list", "fix/7-some-title"]), "");
  });

  test("a narrowed fetch refspec: the worktree's HEAD is origin's fresh sha, the one printed", () => {
    git(r.clone, ["config", "remote.origin.fetch", "+refs/heads/none:refs/remotes/origin/none"]);
    r.originAdvances("c.txt", "three");
    const originHead = git(r.origin, ["rev-parse", "main"]);
    assert.notEqual(git(r.clone, ["rev-parse", "origin/main"]), originHead, "setup: origin/main is stale"); // prettier-ignore
    const out = r.verb(r.clone, ["8"]);
    assert.equal(out.status, 0, out.err);
    const printed = /branch ✓ fix\/8-some-title {2}\(from origin\/main @ ([0-9a-f]{40})\)/.exec(
      out.out,
    );
    assert.ok(printed, out.out);
    assert.equal(printed[1], originHead);
    assert.equal(git(path.join(r.root, "proj-8"), ["rev-parse", "HEAD"]), originHead);
  });
});

describe("worktree: the pure helpers", () => {
  test("issueBranchName: <prefix>/<N>-<slug>, the --prefix flag honoured", () => {
    const was = process.cwd();
    const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-wt-name-")));
    try {
      process.chdir(dir); // no .issuekit.json above: the default prefix is `fix`
      assert.equal(issueBranchName(12, "Some title!", {}), "fix/12-some-title");
      assert.equal(issueBranchName("7", "Some title!", { prefix: "feat" }), "feat/7-some-title");
    } finally {
      process.chdir(was);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("worktreePath: a sibling named <main>-<N>", () => {
    assert.equal(worktreePath("/a/b/proj", 12), "/a/b/proj-12");
  });
});

/** Make `r.root` a workspace whose manifest lists `repos` (`proj` is the clone under test).
 * @param {ReturnType<typeof makeRepo>} r @param {string[]} repos */
function asWorkspace(r, repos) {
  mkdirSync(path.join(r.root, ".xenomoon"), { recursive: true });
  const list = repos.map((p) => ({ name: p, path: p, remote: `git@github.com:acme-co/${p}.git` }));
  writeFileSync(path.join(r.root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: list })); // prettier-ignore
}

test("one-child workspace parent: the verb builds from the child, as run inside it", () => {
  const r = makeRepo("ik-wt-ws-");
  try {
    r.setWays({ way: "pr-into-main", main: "main", goLive: "none" });
    asWorkspace(r, ["proj"]);
    const at = r.verb(r.root, ["7"]);
    assert.equal(at.status, 0, at.err);
    assert.match(at.out, new RegExp(`worktree: ${path.join(r.root, "proj-7")}\n`));
    const inside = r.verb(r.clone, ["8"]);
    assert.equal(inside.out.replace(/(proj-|fix\/)8/g, "$17"), at.out);
    asWorkspace(r, ["proj", "other"]);
    const two = r.verb(r.root, ["9"]);
    assert.notEqual(two.status, 0);
    assert.match(two.err, /worktree: not in a git repository/);
  } finally {
    rmSync(r.root, { recursive: true, force: true });
  }
});
