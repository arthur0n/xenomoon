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
import { findConfig, verbRepos, resolveRepo, setIssueHome } from "./issuekit-lib.js";
import { verbIssue, enterVerbIssue } from "./issuekit-issue-ref.js";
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
  { name: "alpha-site", path: "alpha-site", remote: "" }, // no list remote: its own config (#279)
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
// alpha-site's own config names its repo; the list gives it none, so the own file is what is read.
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

// #265 slice 2: a workspace of three repos x, y, z, each with its own issue list (no shared
// `github.issuesRepo`). Repo keys are on (MULTI_REPO_KEYS, slice 4).
const KEYS = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-keys-")));
const ONE = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-one-"))); // a one-repo project
after(() => {
  setIssueHome(null);
  rmSync(KEYS, { recursive: true, force: true });
  rmSync(ONE, { recursive: true, force: true });
});
const ownLists = JSON.stringify({ github: { user: "acme-bot", commitEmail: "dev@example.invalid" } }); // prettier-ignore
for (const dir of [KEYS, ONE]) {
  mkdirSync(path.join(dir, ".xenomoon"));
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), ownLists);
}
const XYZ = ["x", "y", "z"].map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })); // prettier-ignore
writeFileSync(path.join(KEYS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: XYZ })); // prettier-ignore
for (const r of XYZ) mkdirSync(path.join(KEYS, r.name));
const Y = path.join(KEYS, "y");
const ON = { cwd: Y };

test("in repo y, x#1 resolves to home x: issues read at x, code stays y; the verb gets 1", () => {
  assert.deepEqual(verbIssue("x#1", {}, ON), { key: "x#1", number: "1", home: "acme/x" });
  assert.deepEqual(verbRepos({}, Y, "show", "acme/x"), { code: "acme/y", issues: "acme/x", form: "hash" }); // prettier-ignore
  const pos = ["x#1"];
  try {
    assert.deepEqual(enterVerbIssue("show", pos, { repo: "acme/x" }, ON)?.home, "acme/x");
    assert.deepEqual(pos, ["1"]);
    assert.equal(resolveRepo({}, Y), "acme/x");
    assert.deepEqual(verbRepos({ repo: "acme/x" }, Y, "commit"), { code: "acme/y", issues: "acme/x", form: "hash" }); // prettier-ignore
  } finally {
    setIssueHome(null);
  }
});

test("a bare number behaves as before on every verb: left as typed, no home, repos unchanged", () => {
  /** @type {[string, string[]][]} */
  const cases = [
    ["show", ["12"]],
    ["commit", ["#12"]],
    ["branch", ["update", "12"]],
    ["pr", ["merge", "12"]],
    ["search", ["12"]],
    ["finding", ["add", "12"]],
  ];
  for (const [verb, pos] of cases) {
    const before = [...pos];
    assert.equal(enterVerbIssue(verb, pos, { issue: "12" }, ON), null, verb);
    assert.deepEqual(pos, before, verb);
  }
  assert.equal(resolveRepo({}, Y), "acme/y");
  assert.deepEqual(verbIssue("#12", {}, ON), { key: "12", number: "12", home: null });
  assert.deepEqual(verbRepos({}, Y, "show"), { code: "acme/y", issues: "acme/y", form: "hash" });
});

test("with the switch on, a repo key is refused in a one-repo project, as a positional and as --issue", () => {
  assert.throws(() => enterVerbIssue("show", ["x#1"], {}, { cwd: ONE }), /x#1.*not a multi-repo project/); // prettier-ignore
  assert.throws(() => enterVerbIssue("push-check", [], { issue: "x#1" }, { cwd: ONE }), /not a multi-repo project/); // prettier-ignore
});

test("refused: a key with a --repo other than its home", () => {
  assert.throws(() => verbIssue("x#1", { repo: "acme/y" }, ON), /lives in acme\/x; --repo acme\/y names another repo/); // prettier-ignore
});

test("refused: a key on a pull-request-number verb", () => {
  for (const sub of ["update", "merge", "retarget"])
    assert.throws(() => enterVerbIssue("pr", [sub, "x#1"], {}, ON), /takes a pull request number: "x#1"/, sub); // prettier-ignore
});

test("refused: a key on finding, search and new", () => {
  assert.throws(() => enterVerbIssue("finding", ["add", "x#1"], {}, ON), /issuekit finding takes no issue: "x#1"/); // prettier-ignore
  assert.throws(() => enterVerbIssue("search", ["boom", "x#1"], {}, ON), /issuekit search takes no issue/); // prettier-ignore
  assert.throws(
    () => enterVerbIssue("new", [], { issue: "x#1" }, ON),
    /issuekit new takes no issue/,
  );
});

test("refused: a key naming no repo of the project, or outside a multi-repo project", () => {
  assert.throws(() => verbIssue("w#1", {}, ON), /not one of this project's repos \(x, y, z\)/);
  assert.throws(() => verbIssue("x#1", {}, { cwd: ONE }), /not a multi-repo project/); // prettier-ignore
  // alpha-app and alpha-site share one list (github.issuesRepo): not a project of own lists
  assert.throws(() => verbIssue("alpha-app#1", {}, { cwd: SITE }), /not a multi-repo project/); // prettier-ignore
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
