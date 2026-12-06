// `issuekit cleanup` main checkout section (#126) against real git: the verb is spawned in a temp
// clone of a bare origin (gh stub on PATH). One origin + clone for the whole file; every test
// starts from `reset()` (clone back on main at the base commit, tree clean), so no test depends
// on another. Origin main is 2 commits ahead of that base.
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { backupDirty, parseStatusV2, proveAgainst } from "./issuekit-cleanup.main.js";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "issuekit.js");

/** @param {string} cwd @param {string[]} args @returns {string} */
const git = (cwd, args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();

/** @param {string} dir @param {Record<string, string>} files @param {string} msg */
const commitFiles = (dir, files, msg) => {
  for (const [f, body] of Object.entries(files)) {
    if (body === "") {
      git(dir, ["rm", "-q", f]);
    } else {
      writeFileSync(path.join(dir, f), body);
      git(dir, ["add", f]);
    }
  }
  git(dir, ["commit", "-q", "-m", msg]);
};

/** @type {{ root: string, clone: string, bin: string, base: string, tip: string }} */
let R;

/** The clone back on main at the base commit, clean, no stray branch (origin stays 2 ahead). */
function reset() {
  git(R.clone, ["fetch", "-q", "origin"]);
  git(R.clone, ["checkout", "-q", "-f", "main"]);
  git(R.clone, ["reset", "-q", "--hard", R.base]);
  git(R.clone, ["clean", "-fdq"]);
  for (const b of git(R.clone, ["branch", "--format=%(refname:short)"]).split("\n"))
    if (b && b !== "main") git(R.clone, ["branch", "-q", "-D", b]);
}

/** @param {string[]} flags @returns {{ status: number | null, out: string, err: string }} */
function cleanup(flags) {
  const r = spawnSync("node", [CLI, "cleanup", ...flags, "--base", "main", "--repo", "o/r"], {
    cwd: R.clone,
    encoding: "utf8",
    env: { ...process.env, PATH: `${R.bin}:${process.env.PATH}` },
  });
  return { status: r.status, out: r.stdout, err: r.stderr };
}

/** HEAD, symbolic ref, porcelain status, and the exact on-disk form of each file. @param {string[]} files */
function snap(files) {
  /** @type {Record<string, string>} */ const disk = {};
  for (const f of files) {
    const p = path.join(R.clone, f);
    try {
      const st = lstatSync(p);
      disk[f] = st.isSymbolicLink()
        ? `link:${readlinkSync(p)}`
        : `file:${(st.mode & 0o777).toString(8)}:${readFileSync(p).toString("hex")}`;
    } catch {
      disk[f] = "absent";
    }
  }
  return {
    head: git(R.clone, ["rev-parse", "HEAD"]),
    main: git(R.clone, ["rev-parse", "refs/heads/main"]),
    sym: git(R.clone, ["rev-parse", "--symbolic-full-name", "HEAD"]),
    status: git(R.clone, ["status", "--porcelain", "--untracked-files=all"]),
    disk,
  };
}

const FILES = ["a.txt", "mod.txt", "del.txt", "new.txt", "file.txt", "extra.txt"];

before(() => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-cl-main-")));
  const origin = path.join(root, "origin.git");
  const other = path.join(root, "other");
  const clone = path.join(root, "proj");
  const bin = path.join(root, "bin");
  git(root, ["init", "-q", "--bare", "-b", "main", origin]);
  git(root, ["clone", "-q", origin, other]);
  git(other, ["checkout", "-q", "-b", "main"]);
  commitFiles(other, { "a.txt": "one\n", "mod.txt": "m1\n", "del.txt": "d1\n" }, "base");
  git(other, ["push", "-q", "origin", "main"]);
  const base = git(other, ["rev-parse", "HEAD"]);
  git(root, ["clone", "-q", origin, clone]);
  commitFiles(other, { "mod.txt": "m2\n", "del.txt": "", "new.txt": "n2\n" }, "two");
  commitFiles(other, { "file.txt": "f2\n" }, "three");
  git(other, ["push", "-q", "origin", "main"]);
  const tip = git(other, ["rev-parse", "HEAD"]);
  mkdirSync(bin);
  writeFileSync(path.join(bin, "gh"), "#!/bin/sh\necho false\n");
  chmodSync(path.join(bin, "gh"), 0o755);
  mkdirSync(path.join(clone, ".xenomoon"));
  writeFileSync(path.join(clone, ".git", "info", "exclude"), ".xenomoon\n", { flag: "a" });
  R = { root, clone, bin, base, tip };
});
after(() => {
  rmSync(R.root, { recursive: true, force: true });
});
beforeEach(reset);

/** Kept: the verb says so, and HEAD, branch, status and every file are exactly as before.
 * @param {string[]} flags @param {RegExp} text */
function assertKept(flags, text) {
  const before = snap(FILES);
  const out = cleanup(flags);
  assert.equal(out.status, 0, out.err);
  assert.deepEqual(snap(FILES), before, "the checkout was touched");
  assert.match(out.out, /main checkout: /);
  assert.match(out.out, text);
  assert.doesNotMatch(out.out, /fast-forwarded|restored/);
}

describe("cleanup main checkout: states and refusal", () => {
  test("up to date; behind 2 and clean is only reported without --apply", () => {
    git(R.clone, ["merge", "-q", "--ff-only", R.tip]);
    assertKept([], /^ {2}up to date$/m);
    git(R.clone, ["reset", "-q", "--hard", R.base]);
    assertKept([], /behind 2 \(clean\)/);
    assert.equal(git(R.clone, ["rev-parse", "HEAD"]), R.base);
  });

  test("--apply, behind 2 and clean: HEAD is origin/main and the tree is clean", () => {
    const out = cleanup(["--apply"]);
    assert.equal(out.status, 0, out.err);
    assert.match(out.out, /fast-forwarded: main now at /);
    assert.equal(git(R.clone, ["rev-parse", "HEAD"]), R.tip);
    assert.equal(git(R.clone, ["status", "--porcelain"]), "");
  });

  test("HEAD on another branch is kept and main does not move", () => {
    git(R.clone, ["checkout", "-q", "-b", "feat"]);
    assertKept(["--apply"], /kept: on feat, not main/);
    assert.equal(git(R.clone, ["rev-parse", "main"]), R.base);
  });

  test("a detached HEAD is kept", () => {
    git(R.clone, ["checkout", "-q", "--detach"]);
    assertKept(["--apply"], /kept: detached HEAD/);
  });

  test("a local commit that is not on origin is kept", () => {
    commitFiles(R.clone, { "local.txt": "mine\n" }, "local");
    const mine = git(R.clone, ["rev-parse", "HEAD"]);
    assertKept(["--apply"], /kept: local commits not on origin\/main/);
    assert.equal(git(R.clone, ["rev-parse", "main"]), mine);
  });
});

describe("cleanup main checkout: a dirty tree", () => {
  /** Everything a dirty tree can be, each equal to origin/main (the tip). */
  const equalToOrigin = () => {
    writeFileSync(path.join(R.clone, "mod.txt"), "m2\n"); // modified, = origin
    unlinkSync(path.join(R.clone, "del.txt")); // deleted, origin has none
    writeFileSync(path.join(R.clone, "new.txt"), "n2\n"); // untracked, = origin's new file
  };

  test("each path equal to origin: reported without --apply, restored and fast-forwarded with it", () => {
    equalToOrigin();
    assertKept([], /dirty: 3 path\(s\), each equal to origin\/main/);
    const out = cleanup(["--apply"]);
    assert.equal(out.status, 0, out.err);
    assert.match(out.out, /restored 3 path\(s\); fast-forwarded/);
    assert.equal(git(R.clone, ["rev-parse", "HEAD"]), R.tip);
    assert.equal(git(R.clone, ["status", "--porcelain", "--untracked-files=all"]), "");
    assert.equal(readFileSync(path.join(R.clone, "mod.txt"), "utf8"), "m2\n");
  });

  test("--apply leaves a backup in the git dir whose files equal the pre-restore files", () => {
    equalToOrigin();
    chmodSync(path.join(R.clone, "mod.txt"), 0o644);
    const pre = snap(FILES).disk;
    const out = cleanup(["--apply"]);
    assert.equal(out.status, 0, out.err);
    assert.match(out.out, /restored 3 path\(s\); fast-forwarded/);
    const at = /backup: (\S+)/.exec(out.out)?.[1] ?? "";
    assert.ok(at.startsWith(path.join(R.clone, ".git", "xenomoon-cleanup") + path.sep), at);
    const saved = (/** @type {string} */ f) => {
      const st = lstatSync(path.join(at, f));
      return `file:${(st.mode & 0o777).toString(8)}:${readFileSync(path.join(at, f)).toString("hex")}`;
    };
    assert.equal(saved("mod.txt"), pre["mod.txt"]);
    assert.equal(saved("new.txt"), pre["new.txt"]);
    assert.throws(() => lstatSync(path.join(at, "del.txt")), /ENOENT/);
  });

  /** @type {[string, () => void, RegExp][]} */
  const lossy = [
    [
      "one differing byte (the equal paths beside it are left too)",
      () => {
        equalToOrigin();
        writeFileSync(path.join(R.clone, "mod.txt"), "m3\n");
      },
      /kept: 1 path\(s\) differ from origin\/main: mod\.txt/,
    ],
    [
      "staged content that differs from HEAD and origin, tree equal to origin",
      () => {
        writeFileSync(path.join(R.clone, "mod.txt"), "m9\n");
        git(R.clone, ["add", "mod.txt"]);
        writeFileSync(path.join(R.clone, "mod.txt"), "m2\n");
      },
      /kept: 1 path\(s\) differ from origin\/main: mod\.txt/,
    ],
    [
      "the executable bit alone",
      () => {
        chmodSync(path.join(R.clone, "a.txt"), 0o755);
      },
      /kept: 1 path\(s\) differ from origin\/main: a\.txt/,
    ],
    [
      "a symlink where origin has a file",
      () => {
        symlinkSync("f2\n", path.join(R.clone, "file.txt"));
      },
      /kept: 1 path\(s\) differ from origin\/main: file\.txt/,
    ],
    [
      "an extra untracked file origin lacks",
      () => {
        equalToOrigin();
        writeFileSync(path.join(R.clone, "extra.txt"), "mine\n");
      },
      /kept: 1 path\(s\) differ from origin\/main: extra\.txt/,
    ],
  ];
  test("an ignored file that origin tracks with other content is kept, its bytes unchanged", () => {
    const exclude = path.join(R.clone, ".git", "info", "exclude");
    const saved = readFileSync(exclude);
    writeFileSync(exclude, "file.txt\n", { flag: "a" });
    writeFileSync(path.join(R.clone, "file.txt"), "mine, ignored\n");
    try {
      const before = snap(FILES);
      const out = cleanup(["--apply"]);
      assert.equal(out.status, 0, out.err);
      assert.match(out.out, /stopped: git merge --ff-only .*paths: file\.txt/);
      assert.doesNotMatch(out.out, /fast-forwarded/);
      assert.deepEqual(snap(FILES), before, "the checkout was touched");
      assert.equal(readFileSync(path.join(R.clone, "file.txt"), "utf8"), "mine, ignored\n");
    } finally {
      writeFileSync(exclude, saved);
      rmSync(path.join(R.clone, "file.txt"), { force: true });
    }
  });

  for (const [name, setup, text] of lossy) {
    test(`kept, nothing touched: ${name}`, () => {
      setup();
      assertKept(["--apply"], text);
    });
  }
});

describe("cleanup main checkout: the helpers", () => {
  test("parseStatusV2 returns the paths of ordinary, rename, untracked and unmerged entries", () => {
    const h = "1111111111111111111111111111111111111111";
    const raw = [
      `1 .M N... 100644 100644 100644 ${h} ${h} dir/with space.txt`,
      `2 R. N... 100644 100644 100644 ${h} ${h} R100 new.txt`,
      "old.txt",
      "? loose.txt",
      `u UU N... 100644 100644 100644 100644 ${h} ${h} ${h} clash.txt`,
      `1 .M S... 160000 160000 160000 ${h} ${h} sub`,
      "",
    ].join("\0");
    assert.deepEqual(parseStatusV2(raw), [
      { path: "dir/with space.txt", tracked: true, odd: false },
      { path: "new.txt", tracked: true, odd: false },
      { path: "old.txt", tracked: true, odd: false },
      { path: "loose.txt", tracked: false, odd: false },
      { path: "clash.txt", tracked: true, odd: true },
      { path: "sub", tracked: true, odd: true },
    ]);
    assert.deepEqual(parseStatusV2(""), []);
  });

  test("proveAgainst names the paths that differ and never the equal ones", () => {
    writeFileSync(path.join(R.clone, "mod.txt"), "m2\n");
    writeFileSync(path.join(R.clone, "new.txt"), "wrong\n");
    const raw = execFileSync("git", ["status", "--porcelain=v2", "-z", "--untracked-files=all"], {
      cwd: R.clone,
      encoding: "utf8",
    });
    assert.deepEqual(proveAgainst(R.clone, R.tip, parseStatusV2(raw)), ["new.txt"]);
  });

  test("backupDirty lands inside the git dir when the checkout and its git dir end with a space", () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-cl-space-")));
    try {
      const work = path.join(root, "repo ");
      const gitDir = path.join(root, "gd ");
      mkdirSync(work);
      git(root, ["init", "-q", "--separate-git-dir", gitDir, work]);
      writeFileSync(path.join(work, "w.txt"), "wip\n");
      const bk = backupDirty(work, ["w.txt"]);
      assert.equal(bk.err, "");
      assert.ok(bk.at.startsWith(`${gitDir}${path.sep}xenomoon-cleanup${path.sep}`), bk.at);
      assert.equal(readFileSync(path.join(bk.at, "w.txt"), "utf8"), "wip\n");
      assert.deepEqual(
        readdirSync(root).sort(),
        ["gd ", "repo "],
        "nothing made beside the git dir",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("cleanup main checkout: content found in origin/main's history", () => {
  /** @type {{ root: string, clone: string, base: string, P: string }} */
  let H;
  before(() => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-cl-hist-")));
    const origin = path.join(root, "origin.git");
    const other = path.join(root, "other");
    const clone = path.join(root, "proj");
    git(root, ["init", "-q", "--bare", "-b", "main", origin]);
    git(root, ["clone", "-q", origin, other]);
    git(other, ["checkout", "-q", "-b", "main"]);
    commitFiles(other, { "f1.txt": "f1 v0\n", "f2.txt": "f2 v0\n" }, "base");
    git(other, ["push", "-q", "origin", "main"]);
    const base = git(other, ["rev-parse", "HEAD"]);
    git(root, ["clone", "-q", origin, clone]);
    commitFiles(other, { "f1.txt": "f1 A\n", "f2.txt": "f2 A\n" }, "A");
    commitFiles(other, { "f1.txt": "f1 B\n" }, "B");
    git(other, ["push", "-q", "origin", "main"]);
    mkdirSync(path.join(clone, ".xenomoon"));
    writeFileSync(path.join(clone, ".git", "info", "exclude"), ".xenomoon\n", { flag: "a" });
    H = { root, clone, base, P: git(other, ["rev-parse", "HEAD"]) };
  });
  after(() => {
    rmSync(H.root, { recursive: true, force: true });
  });
  beforeEach(() => {
    git(H.clone, ["fetch", "-q", "origin"]);
    git(H.clone, ["checkout", "-q", "-f", "main"]);
    git(H.clone, ["reset", "-q", "--hard", H.base]);
    git(H.clone, ["clean", "-fdq"]);
  });
  /** @param {string[]} flags */
  const run = (flags) => {
    const r = spawnSync("node", [CLI, "cleanup", ...flags, "--base", "main", "--repo", "o/r"], {
      cwd: H.clone,
      encoding: "utf8",
      env: { ...process.env, PATH: `${R.bin}:${process.env.PATH}` },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  /** Kept, HEAD and the tree as before. @param {RegExp} text */
  const kept = (text) => {
    const st = git(H.clone, ["status", "--porcelain", "--untracked-files=all"]);
    const out = run(["--apply"]);
    assert.match(out, text);
    assert.doesNotMatch(out, /fast-forwarded|restored/);
    assert.equal(git(H.clone, ["rev-parse", "HEAD"]), H.base);
    assert.equal(git(H.clone, ["status", "--porcelain", "--untracked-files=all"]), st);
  };

  test("f1 at an older origin commit's version, f2 equal to origin: restored, fast-forwarded, backup kept", () => {
    writeFileSync(path.join(H.clone, "f1.txt"), "f1 A\n");
    writeFileSync(path.join(H.clone, "f2.txt"), "f2 A\n");
    assert.match(run([]), /dirty: 2 path\(s\)/);
    const out = run(["--apply"]);
    assert.match(out, /restored 2 path\(s\); fast-forwarded: main now at /);
    assert.equal(git(H.clone, ["rev-parse", "HEAD"]), H.P);
    assert.equal(git(H.clone, ["status", "--porcelain", "--untracked-files=all"]), "");
    const at = /backup: (\S+)/.exec(out)?.[1] ?? "";
    assert.equal(readFileSync(path.join(at, "f1.txt"), "utf8"), "f1 A\n");
    assert.equal(readFileSync(path.join(at, "f2.txt"), "utf8"), "f2 A\n");
  });

  test("content found only in a deleted branch's commit is kept and named", () => {
    git(H.clone, ["checkout", "-q", "-b", "gone"]);
    commitFiles(H.clone, { "f1.txt": "f1 lost\n" }, "lost");
    const blob = git(H.clone, ["rev-parse", "HEAD:f1.txt"]);
    git(H.clone, ["checkout", "-q", "main"]);
    git(H.clone, ["branch", "-q", "-D", "gone"]);
    git(H.clone, ["cat-file", "-e", blob]);
    writeFileSync(path.join(H.clone, "f1.txt"), "f1 lost\n");
    kept(/kept: 1 path\(s\) differ from origin\/main: f1\.txt \(nowhere in the history of /);
  });

  test("the mode of a history entry with other content is kept", () => {
    writeFileSync(path.join(H.clone, "f1.txt"), "f1 C\n");
    kept(/kept: 1 path\(s\) differ from origin\/main: f1\.txt \(nowhere in the history/);
  });

  test("a history blob with the executable bit is kept", () => {
    writeFileSync(path.join(H.clone, "f1.txt"), "f1 A\n");
    chmodSync(path.join(H.clone, "f1.txt"), 0o755);
    kept(/kept: 1 path\(s\) differ from origin\/main: f1\.txt/);
  });

  test("a staged history blob passes; staged content outside that history does not", () => {
    writeFileSync(path.join(H.clone, "f1.txt"), "f1 A\n");
    git(H.clone, ["add", "f1.txt"]);
    writeFileSync(path.join(H.clone, "f1.txt"), "f1 B\n");
    const dirty = () => parseStatusV2(execFileSync("git", ["status", "--porcelain=v2", "-z"], { cwd: H.clone, encoding: "utf8" })); // prettier-ignore
    assert.deepEqual(proveAgainst(H.clone, H.P, dirty()), []);
    writeFileSync(path.join(H.clone, "f1.txt"), "f1 Z\n");
    git(H.clone, ["add", "f1.txt"]);
    writeFileSync(path.join(H.clone, "f1.txt"), "f1 B\n");
    assert.deepEqual(proveAgainst(H.clone, H.P, dirty()), ["f1.txt"]);
  });
  // Pathspec `d` also matches `d/x.txt`: that blob is P's only under another path, so `d` is kept.
  test("a blob in P's history only under a different path is kept", () => {
    git(H.clone, ["checkout", "-q", "-b", "side"]);
    mkdirSync(path.join(H.clone, "d"));
    commitFiles(H.clone, { "d/x.txt": "dx\n" }, "d/x");
    commitFiles(H.clone, { "d/x.txt": "" }, "rm d/x");
    git(H.clone, ["checkout", "-q", "main"]);
    writeFileSync(path.join(H.clone, "d"), "dx\n");
    const dirty = parseStatusV2(execFileSync("git", ["status", "--porcelain=v2", "-z"], { cwd: H.clone, encoding: "utf8" })); // prettier-ignore
    assert.deepEqual(proveAgainst(H.clone, git(H.clone, ["rev-parse", "side"]), dirty), ["d"]);
  });
});
