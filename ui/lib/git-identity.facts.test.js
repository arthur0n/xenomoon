import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { childEnv, initRepo } from "./commit-gate-test-support.js";
import { readGitFacts, runGit } from "./git-identity.facts.js";

const root = mkdtempSync(path.join(os.tmpdir(), "git-identity-facts-"));
after(() => {
  rmSync(root, { recursive: true, force: true });
});
/** No user or system config: only what each test sets in its repo counts. */
const env = { ...childEnv(path.join(root, "none")), GIT_CONFIG_GLOBAL: path.join(root, "empty.gitconfig"), GIT_CONFIG_NOSYSTEM: "1" }; // prettier-ignore
writeFileSync(path.join(root, "empty.gitconfig"), "");
/** @type {import("./git-identity.facts.js").GitRun} */
const run = (file, args, o) => runGit(file, args, { ...o, env });

/** A fresh repo named `label` with `git config` pairs applied. @param {string} label @param {string[][]} [config] */
function repo(label, config = []) {
  const dir = path.join(root, label);
  initRepo(dir, label, env);
  for (const kv of config) {
    const r = spawnSync("git", ["-C", dir, "config", "--add", ...kv], { env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  }
  return dir;
}
/** @param {ReturnType<typeof readGitFacts>} f */
function ok(f) {
  assert.ok(!("why" in f), "why" in f ? f.why : "");
  return /** @type {import("./git-identity.js").FolderFacts} */ (f);
}

test("a folder that is not a git repository, or does not exist, gives why", () => {
  const plain = path.join(root, "plain");
  mkdirSync(plain);
  for (const d of [plain, path.join(root, "missing")]) {
    const f = readGitFacts(d, run);
    assert.ok("why" in f, JSON.stringify(f));
    assert.match(f.why, /not a git repository git can read/);
  }
});

test("emails: user.email, author.email and committer.email of the folder's config", () => {
  const dir = repo("emails", [["author.email", "a@example.invalid"], ["committer.email", "c@example.invalid"]]); // prettier-ignore
  assert.deepEqual(ok(readGitFacts(dir, run)).email, {
    user: "t@example.test",
    author: "a@example.invalid",
    committer: "c@example.invalid",
  });
});

test("remotes: the push address after pushInsteadOf; several push addresses are counted", () => {
  const dir = repo("remotes", [
    ["remote.origin.url", "https://github.com/acme-co/acme-api.git"],
    ["url.git@github.com:.pushInsteadOf", "https://github.com/"],
    ["remote.mirror.url", "https://github.com/acme-co/acme-api.git"],
    ["remote.mirror.pushurl", "https://github.com/acme-co/a.git"],
    ["remote.mirror.pushurl", "https://github.com/acme-co/b.git"],
  ]);
  const { remotes } = ok(readGitFacts(dir, run));
  assert.deepEqual(remotes["origin"], { url: "git@github.com:acme-co/acme-api.git", pushUrl: null, pushUrlCount: 1 }); // prettier-ignore
  assert.equal(remotes["mirror"]?.pushUrlCount, 2);
});

test("default remote: pushRemote over pushDefault over branch remote over origin; detached is null", () => {
  /** @type {Array<[string[][], string]>} */
  const rows = [
    [
      [
        ["branch.main.pushRemote", "p"],
        ["remote.pushDefault", "d"],
        ["branch.main.remote", "b"],
      ],
      "p",
    ],
    [
      [
        ["remote.pushDefault", "d"],
        ["branch.main.remote", "b"],
      ],
      "d",
    ],
    [[["branch.main.remote", "b"]], "b"],
    [[], "origin"],
  ];
  rows.forEach(([config, want], k) => {
    assert.equal(ok(readGitFacts(repo(`default-${k}`, config), run)).defaultRemote, want);
  });
  const dir = repo("detached", [["remote.pushDefault", "d"]]);
  assert.equal(spawnSync("git", ["-C", dir, "checkout", "-q", "--detach"], { env }).status, 0);
  assert.equal(ok(readGitFacts(dir, run)).defaultRemote, null);
});

test("a runner that fails or times out gives why, never facts", () => {
  /** @type {import("./git-identity.facts.js").GitRun} */
  const dead = () => ({ status: null, stdout: "", stderr: "spawnSync git ETIMEDOUT" });
  const f = readGitFacts(root, dead);
  assert.ok("why" in f);
  assert.match(f.why, /ETIMEDOUT/);
  /** @type {import("./git-identity.facts.js").GitRun} */
  const noUrl = (file, args, o) => (args[0] === "remote" ? { status: 2, stdout: "", stderr: "error: no" } : run(file, args, o)); // prettier-ignore
  const g = readGitFacts(repo("no-url", [["remote.origin.url", "https://github.com/o/r"]]), noUrl);
  assert.ok("why" in g);
  assert.match(g.why, /push address of the remote origin cannot be read/);
});

test("unset emails are empty strings; a plain insteadOf, one pushurl and a dotted remote name are read as git resolves them", () => {
  const dir = repo("resolve", [
    ["remote.origin.url", "https://github.com/acme-co/acme-api.git"],
    ["url.git@github.com:.insteadOf", "https://github.com/"],
    ["remote.pub.url", "https://github.com/acme-co/acme-api.git"],
    ["remote.pub.pushurl", "https://github.com/acme-co/other.git"],
    ["remote.up.stream.url", "https://github.com/acme-co/third.git"],
  ]);
  const f = ok(readGitFacts(dir, run));
  assert.deepEqual([f.email.author, f.email.committer], ["", ""]);
  assert.equal(f.remotes["origin"]?.url, "git@github.com:acme-co/acme-api.git");
  assert.deepEqual(
    [f.remotes["pub"]?.url, f.remotes["pub"]?.pushUrlCount],
    ["git@github.com:acme-co/other.git", 1],
  ); // insteadOf rewrites a pushurl too
  assert.equal(f.remotes["up.stream"]?.url, "git@github.com:acme-co/third.git");
});

test("default remote: a branch name with a slash and capitals keeps its case in pushRemote", () => {
  const dir = repo("branchcase", [["branch.feature/Ab.pushRemote", "p"], ["remote.pushDefault", "d"]]); // prettier-ignore
  assert.equal(ok(readGitFacts(dir, run)).defaultRemote, "d");
  assert.equal(spawnSync("git", ["-C", dir, "checkout", "-q", "-b", "feature/Ab"], { env }).status, 0); // prettier-ignore
  assert.equal(ok(readGitFacts(dir, run)).defaultRemote, "p");
});

test("aliases and an http extraheader are read from every scope git reads, the alias name lowercased", () => {
  const dir = repo("alias", [["alias.Pu", "push"], ["alias.sh", "!git push origin main"], ["http.https://github.com/.extraheader", "X-Test: synthetic"]]); // prettier-ignore
  const f = ok(readGitFacts(dir, run));
  assert.deepEqual(f.aliases, { pu: "push", sh: "!git push origin main" });
  assert.equal(f.extraHeader, "http.https://github.com/.extraheader");
  const plain = ok(readGitFacts(repo("no-alias"), run));
  assert.deepEqual([plain.aliases, plain.extraHeader], [{}, null]);
  const scoped = { ...env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.extraHeader", GIT_CONFIG_VALUE_0: "X-Test: synthetic" }; // prettier-ignore
  const fromEnv = ok(readGitFacts(repo("env-header"), (file, args, o) => runGit(file, args, { ...o, env: scoped }))); // prettier-ignore
  assert.equal(fromEnv.extraHeader, "http.extraheader");
});
