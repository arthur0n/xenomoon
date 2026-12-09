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
import { installSync, syncRepos, SYNC_HOLD_FILE } from "./repo-sync.js";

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
