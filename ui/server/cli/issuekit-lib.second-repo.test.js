// A workspace of two repos (#198 slice 1): alpha-app holds the issues, alpha-site has its own
// `.issuekit.json`. From alpha-site's main checkout AND from its linked issue worktree beside it,
// the code repo is alpha-site's own and the issues repo alpha-app; the How far read works at the
// parent; `issuekit worktree` at the parent names the repos. Real git in a tmp folder.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { findConfig, verbRepos } from "./issuekit-lib.js";
import { cmdWorktree } from "./issuekit-worktree.js";
import { resolveGithubContext } from "../../lib/github-context.js";
import { readIssueHowFar } from "../mcp-tools/publish-tool.ctx.js";
import { asProjectServer } from "../core/gh-identity-test-support.js";

after(asProjectServer("acme-bot")); // the project server installed the block user (#140)

const ROOT = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-second-")));
const START = process.cwd();
after(() => {
  process.chdir(START);
  rmSync(ROOT, { recursive: true, force: true });
});

const APP = path.join(ROOT, "alpha-app");
const SITE = path.join(ROOT, "alpha-site");
const WT = path.join(ROOT, "alpha-site-7");
const remote = (/** @type {string} */ n) => `git@github.com:acme-co/${n}.git`;
const repos = [
  { name: "alpha-app", path: "alpha-app", remote: remote("alpha-app") },
  { name: "alpha-site", path: "alpha-site", remote: remote("alpha-site") },
];
const github = { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: "acme-co/alpha-app" }; // prettier-ignore
mkdirSync(path.join(ROOT, ".xenomoon"));
writeFileSync(path.join(ROOT, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
writeFileSync(path.join(ROOT, ".xenomoon", "settings.json"), JSON.stringify({ github }));
writeFileSync(path.join(ROOT, ".issuekit.json"), JSON.stringify({ repo: "acme-co/alpha-app" }));

const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", HOME: ROOT };
/** @param {string[]} args */
const git = (args) => {
  assert.equal(spawnSync("git", args, { env }).status, 0, args.join(" "));
};
const ID = ["-c", "user.name=D", "-c", "user.email=d@example.invalid"];
git(["init", "-q", APP]);
git(["-C", APP, ...ID, "commit", "-q", "--allow-empty", "-m", "base"]);
git(["init", "-q", SITE]);
// alpha-site's own config names a repo the manifest remote does not, so "its own wins" shows.
writeFileSync(path.join(SITE, ".issuekit.json"), JSON.stringify({ repo: "acme-co/alpha-site-own" })); // prettier-ignore
git(["-C", SITE, "add", ".issuekit.json"]);
git(["-C", SITE, ...ID, "commit", "-q", "-m", "base"]);
git(["-C", SITE, "worktree", "add", "-q", "-b", "fix/7-x", WT]);

const SITE_REPOS = { code: "acme-co/alpha-site-own", issues: "acme-co/alpha-app", form: "words" };

test("the second repo's linked issue worktree: code is its own repo, issues the workspace's", () => {
  assert.deepEqual(verbRepos({}, WT, "commit"), SITE_REPOS);
  mkdirSync(path.join(WT, "src"), { recursive: true });
  assert.deepEqual(verbRepos({}, path.join(WT, "src"), "push"), SITE_REPOS);
});

test("the second repo's main checkout gives the same; the first repo is unchanged", () => {
  assert.deepEqual(verbRepos({}, SITE, "commit"), SITE_REPOS);
  assert.deepEqual(verbRepos({}, APP, "commit"), { code: "acme-co/alpha-app", issues: "acme-co/alpha-app", form: "hash" }); // prettier-ignore
});

test("the GitHub context of the worktree names the second repo as the code repo", () => {
  const ctx = resolveGithubContext(WT, { config: findConfig });
  assert.equal(ctx.codeRepo, "acme-co/alpha-site-own");
  assert.equal(ctx.codeDir, SITE);
  assert.equal(ctx.issuesRepo, "acme-co/alpha-app");
});

test("readIssueHowFar at the parent of two repos reads the issue on the issues repo", () => {
  /** @type {string[][]} */ const calls = [];
  /** @type {typeof import("./issuekit-lib.js").run} */
  const run = (cmd, args) => {
    calls.push([cmd, ...args]);
    return { status: 0, out: JSON.stringify({ body: "How far: push" }), err: "" };
  };
  assert.equal(readIssueHowFar("7", ROOT, { run }), "push");
  assert.deepEqual(calls, [["gh", "issue", "view", "7", "-R", "acme-co/alpha-app", "--json", "body"]]); // prettier-ignore
});

test("issuekit worktree at the parent of two repos refuses, naming the repos", () => {
  process.chdir(ROOT);
  try {
    assert.throws(() => {
      cmdWorktree(["7"], {});
    }, new RegExp(`^Error: worktree: ${ROOT} is the parent of a workspace of 2 repos .*Run it inside one of: alpha-app \\(${APP}\\), alpha-site \\(${SITE}\\)$`)); // prettier-ignore
  } finally {
    process.chdir(START);
  }
});
