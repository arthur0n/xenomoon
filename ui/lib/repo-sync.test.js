// syncRepos / installSync on real git: local bare remotes in temp folders. Behind → fast-forward;
// ahead, diverged, local changes, no upstream, a detached HEAD and a failed fetch → an entry, the
// branch untouched; every other branch untouched; a workspace syncs each child.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { installSync, recheckSyncHold, syncRepos, SYNC_HOLD_FILE } from "./repo-sync.js";

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const CFG = [
  "-c",
  "user.name=t",
  "-c",
  "user.email=t@example.invalid",
  "-c",
  "commit.gpgsign=false",
];

/** @param {string} dir @param {...string} args */
const g = (dir, ...args) =>
  execFileSync("git", ["-C", dir, ...CFG, ...args], { encoding: "utf8", env: ENV }).trim();
/** @param {string} dir @param {string} msg */
const commit = (dir, msg) => g(dir, "commit", "-q", "--allow-empty", "-m", msg);
/** @param {string} dir @param {string} b */
const sha = (dir, b) => g(dir, "rev-parse", b);

/** One fixture, built once and copied per test: a bare remote with main + develop + other, a
 * clone of it (`local`, on main, every branch tracking), and a seed repo that pushes new commits. */
const TEMPLATE = mkdtempSync(path.join(tmpdir(), "xm-sync-tpl-"));
before(() => {
  const remote = path.join(TEMPLATE, "remote.git");
  const seed = path.join(TEMPLATE, "seed");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote], { env: ENV });
  execFileSync("git", ["init", "-q", "-b", "main", seed], { env: ENV });
  commit(seed, "c0");
  g(seed, "branch", "develop");
  g(seed, "branch", "other");
  g(seed, "remote", "add", "origin", remote);
  g(seed, "push", "-q", "origin", "main", "develop", "other");
  const local = path.join(TEMPLATE, "local");
  execFileSync("git", ["clone", "-q", remote, local], { env: ENV });
  for (const b of ["develop", "other"]) g(local, "branch", "-q", "--track", b, `origin/${b}`);
  // The install ignores .xenomoon/ in a project (prepare-project.js); the same here.
  writeFileSync(path.join(local, ".git", "info", "exclude"), ".xenomoon/\n");
});
after(() => {
  rmSync(TEMPLATE, { recursive: true, force: true });
});

/** A copy of the fixture under `root`, the clone named `name`.
 * @param {string} root @param {string} [name] */
function repoPair(root, name = "app") {
  const remote = path.join(root, `${name}.git`);
  const seed = path.join(root, `${name}-seed`);
  const local = path.join(root, name);
  cpSync(path.join(TEMPLATE, "remote.git"), remote, { recursive: true });
  cpSync(path.join(TEMPLATE, "seed"), seed, { recursive: true });
  cpSync(path.join(TEMPLATE, "local"), local, { recursive: true });
  g(seed, "remote", "set-url", "origin", remote);
  g(local, "remote", "set-url", "origin", remote);
  /** Push one new commit to each named remote branch. @param {...string} bs */
  const advance = (...bs) => {
    for (const b of bs)
      g(
        seed,
        "update-ref",
        `refs/heads/${b}`,
        g(seed, "commit-tree", "-p", b, "-m", `remote ${b}`, `${b}^{tree}`),
      );
    g(seed, "push", "-q", "origin", ...bs);
  };
  return { remote, local, advance };
}

/** @param {(root: string) => void} fn */
function inTemp(fn) {
  const root = mkdtempSync(path.join(tmpdir(), "xm-sync-"));
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** @param {{ entries: { state: string, branch: string }[] }} r */
const states = (r) => r.entries.map((e) => `${e.branch}:${e.state}`);

test("behind: the checked-out main and develop are fast-forwarded; other branches untouched", () => {
  inTemp((root) => {
    const { local, advance } = repoPair(root);
    const otherBefore = sha(local, "other");
    advance("main", "develop", "other");
    const r = syncRepos(local);
    assert.deepEqual(r.entries, []);
    assert.deepEqual(
      r.moves.map((m) => m.branch),
      ["main", "develop"],
    );
    assert.equal(sha(local, "main"), sha(local, "origin/main"));
    assert.equal(sha(local, "develop"), sha(local, "origin/develop"));
    assert.equal(sha(local, "other"), otherBefore, "a branch outside the set stays where it was");
  });
});

test("ahead and diverged: entries, neither branch moved", () => {
  inTemp((root) => {
    const { local, advance } = repoPair(root);
    commit(local, "local main");
    g(local, "checkout", "-q", "develop");
    commit(local, "local develop");
    g(local, "checkout", "-q", "main");
    advance("develop");
    const main = sha(local, "main");
    const develop = sha(local, "develop");
    const r = syncRepos(local);
    assert.deepEqual(states(r), ["main:ahead", "develop:diverged"]);
    assert.match(r.entries[1]?.detail ?? "", /1 ahead, 1 behind origin\/develop/);
    assert.equal(sha(local, "main"), main);
    assert.equal(sha(local, "develop"), develop);
  });
});

test("local changes on the checked-out branch: dirty entry, not moved, changes kept", () => {
  inTemp((root) => {
    const { local, advance } = repoPair(root);
    advance("main");
    const before = sha(local, "main");
    writeFileSync(path.join(local, "wip.txt"), "x");
    const r = syncRepos(local);
    assert.deepEqual(states(r), ["main:dirty"]);
    assert.equal(sha(local, "main"), before);
    assert.ok(existsSync(path.join(local, "wip.txt")));
  });
});

test("no upstream on the checked-out branch: entry; main still fast-forwarded", () => {
  inTemp((root) => {
    const { local, advance } = repoPair(root);
    g(local, "checkout", "-q", "-b", "feat/x");
    advance("main");
    const r = syncRepos(local);
    assert.deepEqual(states(r), ["feat/x:no-upstream"]);
    assert.equal(sha(local, "main"), sha(local, "origin/main"));
  });
});

test("detached HEAD: entry; main and develop still fast-forwarded", () => {
  inTemp((root) => {
    const { local, advance } = repoPair(root);
    g(local, "checkout", "-q", "--detach");
    advance("main");
    const r = syncRepos(local);
    assert.deepEqual(states(r), ["HEAD:detached"]);
    assert.deepEqual(
      r.moves.map((m) => m.branch),
      ["main"],
    );
  });
});

test("failed fetch and no remote: an entry each, no throw, nothing moved", () => {
  inTemp((root) => {
    const { local, remote } = repoPair(root);
    rmSync(remote, { recursive: true, force: true });
    const r = syncRepos(local);
    assert.deepEqual(states(r), [":fetch-failed"]);
    assert.match(r.entries[0]?.detail ?? "", /^git fetch origin: /);
    g(local, "remote", "remove", "origin");
    assert.deepEqual(syncRepos(local).entries[0]?.detail, "no remote");
  });
});

test("recorded way of working names main and develop", () => {
  inTemp((root) => {
    const { local, advance } = repoPair(root);
    mkdirSync(path.join(local, ".xenomoon"));
    const ways = { way: "pr-into-develop", main: "main", develop: "other", goLive: "none" };
    writeFileSync(
      path.join(local, ".xenomoon", "settings.json"),
      JSON.stringify({ waysOfWorking: ways }),
    );
    advance("other", "develop");
    const r = syncRepos(local);
    assert.deepEqual(
      r.moves.map((m) => m.branch),
      ["other"],
      "develop is the recorded one, not `develop`",
    );
  });
});

test("workspace: each child repo is synced and named", () => {
  inTemp((root) => {
    const a = repoPair(root, "api");
    const b = repoPair(root, "web");
    a.advance("main");
    commit(b.local, "local web");
    mkdirSync(path.join(root, ".xenomoon"));
    const repos = ["api", "web"].map((n) => ({ name: n, path: n, remote: `${n}.git` }));
    writeFileSync(
      path.join(root, ".xenomoon", "workspace.json"),
      JSON.stringify({ version: 1, repos }),
    );
    const r = syncRepos(root);
    assert.deepEqual(
      r.moves.map((m) => `${m.repo}:${m.branch}`),
      ["api:main"],
    );
    assert.deepEqual(
      r.entries.map((e) => `${e.repo}:${e.branch}:${e.state}`),
      ["web:main:ahead"],
    );
  });
});

test("installSync: writes sync-hold.json with the entries, removes a stale one when level", () => {
  inTemp((root) => {
    const { local } = repoPair(root);
    commit(local, "local main");
    const file = path.join(local, SYNC_HOLD_FILE);
    const lines = installSync(local);
    assert.deepEqual(lines, [lines[0]]);
    assert.match(
      lines[0] ?? "",
      /^sync hold: app main — ahead \(1 ahead, 0 behind origin\/main\)$/,
    );
    /** @type {unknown} */
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const held = /** @type {{ entries: { state: string }[] }} */ (raw);
    assert.deepEqual(
      held.entries.map((e) => e.state),
      ["ahead"],
    );
    g(local, "push", "-q", "origin", "main");
    assert.deepEqual(installSync(local), []);
    assert.equal(existsSync(file), false);
  });
});

// ── recheckSyncHold (#279): a stop clears only when a read-only check proves its cause gone ──

/** Write the stop file of `dir` with `entries` (raw text when a string). @param {string} dir
 * @param {unknown[] | string} entries @returns {string} the file */
function holdIn(dir, entries) {
  const file = path.join(dir, SYNC_HOLD_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof entries === "string" ? entries : JSON.stringify({ version: 1, entries })); // prettier-ignore
  return file;
}
/** @param {string} repo @param {string} branch @param {string} state */
const stop = (repo, branch, state) => ({ repo, branch, state, detail: "" });
/** The kept stops as `repo:branch:state`. @param {string} dir */
const kept = (dir) =>
  (recheckSyncHold(dir)?.entries ?? []).map((e) => `${e.repo}:${e.branch}:${e.state}`);

test("recheck: an ahead stop clears once the branch is pushed, the file goes, no branch moves", () => {
  inTemp((root) => {
    const { local } = repoPair(root, "alpha-app");
    commit(local, "local main");
    const file = holdIn(local, [stop("alpha-app", "main", "ahead")]);
    assert.deepEqual(kept(local), ["alpha-app:main:ahead"], "1 ahead: the cause is still there");
    g(local, "push", "-q", "origin", "main");
    const tips = ["main", "develop", "other"].map((b) => sha(local, b));
    assert.equal(recheckSyncHold(local), null);
    assert.equal(existsSync(file), false);
    assert.deepEqual(["main", "develop", "other"].map((b) => sha(local, b)), tips); // prettier-ignore
  });
});

test("recheck: unsaved changes keep a dirty stop; once saved and pushed it clears", () => {
  inTemp((root) => {
    const { local } = repoPair(root, "alpha-app");
    writeFileSync(path.join(local, "wip.txt"), "x");
    holdIn(local, [stop("alpha-app", "main", "dirty")]);
    assert.deepEqual(kept(local), ["alpha-app:main:dirty"]);
    g(local, "add", "wip.txt");
    commit(local, "wip");
    assert.deepEqual(kept(local), ["alpha-app:main:dirty"], "clean, but 1 ahead");
    g(local, "push", "-q", "origin", "main");
    assert.equal(recheckSyncHold(local), null);
  });
});

test("recheck: a failed fast-forward stays while behind and the branch is not moved; level clears it", () => {
  inTemp((root) => {
    const { local, advance } = repoPair(root, "alpha-app");
    advance("develop");
    g(local, "fetch", "-q", "origin");
    const develop = sha(local, "develop");
    holdIn(local, [stop("alpha-app", "develop", "ff-failed")]);
    assert.deepEqual(kept(local), ["alpha-app:develop:ff-failed"]);
    assert.equal(sha(local, "develop"), develop, "the re-check never moves a branch");
    g(local, "branch", "-q", "-f", "develop", "origin/develop");
    assert.equal(recheckSyncHold(local), null);
  });
});

test("recheck: detached, no upstream and failed fetch each clear when their own check passes", () => {
  inTemp((root) => {
    const { local, remote } = repoPair(root, "alpha-app");
    g(local, "checkout", "-q", "--detach");
    g(local, "branch", "-q", "feat/x");
    const gone = path.join(root, "gone.git");
    g(local, "remote", "set-url", "origin", gone);
    holdIn(local, [
      stop("alpha-app", "HEAD", "detached"),
      stop("alpha-app", "feat/x", "no-upstream"),
      stop("alpha-app", "", "fetch-failed"),
    ]);
    assert.deepEqual(kept(local).length, 3);
    g(local, "checkout", "-q", "main");
    g(local, "branch", "-q", "-D", "feat/x");
    assert.deepEqual(kept(local), ["alpha-app::fetch-failed"]);
    g(local, "remote", "set-url", "origin", remote);
    assert.equal(recheckSyncHold(local), null);
  });
});

test("recheck: a failed-fetch stop clears when the remote answers, and no branch moves even with a refspec into a local branch", () => {
  inTemp((root) => {
    const { local, advance } = repoPair(root, "alpha-app");
    g(local, "config", "--add", "remote.origin.fetch", "+refs/heads/main:refs/heads/other");
    advance("main");
    const other = sha(local, "other");
    holdIn(local, [stop("alpha-app", "", "fetch-failed")]);
    assert.equal(recheckSyncHold(local), null);
    assert.equal(sha(local, "other"), other, "the re-check wrote no ref");
  });
});

test("recheck: an untracked file keeps a dirty stop even when the repo hides untracked files", () => {
  inTemp((root) => {
    const { local } = repoPair(root, "alpha-app");
    g(local, "config", "status.showUntrackedFiles", "no");
    writeFileSync(path.join(local, "wip.txt"), "x");
    holdIn(local, [stop("alpha-app", "main", "dirty")]);
    assert.deepEqual(kept(local), ["alpha-app:main:dirty"]);
  });
});

test("recheck: a broken stop file and a failed git read keep every stop, file untouched", () => {
  inTemp((root) => {
    const { local } = repoPair(root, "alpha-app");
    const file = holdIn(local, "{not json");
    assert.deepEqual(recheckSyncHold(local), { file, entries: [] });
    assert.equal(readFileSync(file, "utf8"), "{not json");
    holdIn(local, [stop("alpha-app", "main", "ahead")]);
    const before = readFileSync(file, "utf8");
    /** @type {import("./git-identity.facts.js").GitRun} */
    const failing = () => ({ status: null, stdout: "", stderr: "timed out" });
    assert.equal(recheckSyncHold(local, { run: failing })?.entries.length, 1);
    assert.equal(readFileSync(file, "utf8"), before);
  });
});

test("recheck in a workspace: a stop of a repo that left the list clears; a lost folder clears once it is a repo again", () => {
  inTemp((root) => {
    const a = repoPair(root, "alpha-app");
    mkdirSync(path.join(root, ".xenomoon"));
    const repos = [{ name: "alpha-app", path: "alpha-app", remote: "" }];
    writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
    const moved = path.join(root, "moved");
    cpSync(a.local, moved, { recursive: true });
    rmSync(a.local, { recursive: true, force: true });
    holdIn(root, [stop("alpha-app", "", "not-a-repo"), stop("alpha-site", "main", "ahead")]);
    assert.deepEqual(kept(root), ["alpha-app::not-a-repo"], "alpha-site is in no list any more");
    cpSync(moved, a.local, { recursive: true });
    assert.equal(recheckSyncHold(root), null);
  });
});
