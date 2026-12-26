// `github.noAgentPush` (#140) end to end: every pr/branch/promote verb refuses before its first gh
// call, naming the setting and the file; with the flag off the write runs as before. gh is a fake
// on PATH that logs its argv; nothing reaches a real remote.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import { git as gitIn, promoteRepo } from "./base-repo.fixture.js";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-owner-")));
const BIN = path.join(ROOT, "bin");
const LOG = path.join(ROOT, "gh.log");
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
mkdirSync(BIN);
/** The PR's head commit; a passing Codex review receipt for it is on the PR (#105), so a merge
 * that How far allows goes ahead, pinned to it. */
const HEAD = "a".repeat(40);
const RECEIPT = formatReviewReceipt({ sha: HEAD, verdict: "pass", counts: { p0: 0, p1: 0, p2: 0, p3: 0 } }); // prettier-ignore
const PR_VIEW = JSON.stringify({ title: "Add thing (#5)", body: "", baseRefName: "main", headRefOid: HEAD, comments: [{ body: RECEIPT }] }); // prettier-ignore
/** The squash message argv (#161), as the fake gh logs it: subject `<title> (PR #7)`, `Refs` body. */
const MESSAGE = String.raw`--subject Add thing \(#5\) \(PR #7\) --body Refs #5`;
writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\necho "$*" >> "${LOG}"\ncase "$1 $2" in\n` +
    `  "pr view") printf '%s\\n' '${PR_VIEW}' ;;\n` +
    `  "issue view") printf '{"title":"Add thing","body":"%s"}\\n' "$IK_BODY" ;;\n` +
    `  "api repos/"*"/compare/"*) echo '{"total_commits":1,"commits":[{"commit":{"message":"fix: thing (#5)"}}]}' ;;\n` +
    `  "api repos/"*"/commits/"*) echo 0123456789abcdef0123456789abcdef01234567 ;;\n` +
    `  "api repos/"*"/labels/"*) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;\n` + // #256: tests not held
    `  "api repos/"*"/pulls/"*) ;;\n  *) echo '{}' ;;\nesac\n`, // #236: a PR with no base commits
);
chmodSync(path.join(BIN, "gh"), 0o755);
const GH = { user: "acme-bot", commitEmail: "dev@example.invalid" };

/** A project folder whose `github` block is `github` (undefined: no settings file). @param {string} name @param {unknown} github */
function project(name, github) {
  const dir = path.join(ROOT, name);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  if (github !== undefined)
    writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github }));
  return dir;
}

/** Run issuekit in `cwd`; returns its exit code, output and the gh argv it logged. `body` is the
 * body the fake gh gives every issue (none by default). @param {string} cwd @param {string[]} args @param {string} [body] */
function issuekit(cwd, args, body = "") {
  rmSync(LOG, { force: true });
  const env = {
    ...process.env,
    PATH: `${BIN}${path.delimiter}${process.env.PATH}`,
    XENOMOON_GH_IDENTITY: "acme-bot",
    IK_BODY: body,
  };
  const r = spawnSync(process.execPath, [CLI, ...args, "--repo", "acme-co/acme-api"], { cwd, env, encoding: "utf8" }); // prettier-ignore
  return { status: r.status, out: r.stdout, err: r.stderr, gh: existsSync(LOG) ? readFileSync(LOG, "utf8") : "" }; // prettier-ignore
}

const WRITES = [["pr", "5"], ["pr", "merge", "7"], ["pr", "update", "7"], ["pr", "retarget", "7", "--base", "main"], ["branch", "5"], ["promote"]]; // prettier-ignore

test("flag on: every writing verb exits 1 with the one refusal and runs no gh at all", () => {
  const dir = project("on", { ...GH, noAgentPush: true });
  const file = path.join(dir, ".xenomoon", "settings.json");
  for (const args of WRITES) {
    const r = issuekit(dir, args);
    assert.equal(r.status, 1, args.join(" "));
    assert.match(r.err, /^issuekit: issuekit (pr|branch|promote).* writes to the remote and is refused: `github\.noAgentPush` is true in /, args.join(" ")); // prettier-ignore
    assert.ok(r.err.includes(`${file}, so the owner pushes by hand.`), args.join(" "));
    assert.equal(r.gh, "", `${args.join(" ")}: no gh call`);
  }
});

test("flag off, no block, no settings file: pr merge runs its merge exactly as before", () => {
  /** @type {[string, object | undefined][]} */
  const cases = [
    ["off", { ...GH, noAgentPush: false }],
    ["absent", GH],
    ["nofile", undefined],
  ];
  for (const [name, github] of cases) {
    const r = issuekit(project(name, github), ["pr", "merge", "7"], "How far: merged");
    assert.equal(r.status, 0, `${name}: ${r.err}`);
    assert.match(r.gh, new RegExp(`^pr merge 7 -R acme-co/acme-api --squash --delete-branch --match-head-commit ${HEAD} ${MESSAGE}$`, "m"), name); // prettier-ignore
    assert.match(r.out, /merged ✓ PR #7/, name);
  }
});

test("a broken github block: pr merge refuses, naming the file, before any gh call", () => {
  const dir = project("broken", { ...GH, noAgentPush: "yes" });
  const r = issuekit(dir, ["pr", "merge", "7"]);
  assert.equal(r.status, 1);
  assert.ok(r.err.includes(`${path.join(dir, ".xenomoon", "settings.json")}: "github.noAgentPush" is invalid`), r.err); // prettier-ignore
  assert.equal(r.gh, "");
});

test("flag on: deploy-check only reads, so the flag does not refuse it", () => {
  const dir = project("reads", { ...GH, noAgentPush: true });
  const r = issuekit(dir, ["deploy-check", "--workflow", "deploy.yml", "--branch", "main"]);
  assert.doesNotMatch(r.err, /noAgentPush/);
  assert.match(r.gh, /^run list -R acme-co\/acme-api --workflow=deploy.yml --branch=main/m);
});

test("flag on: deploy-check with no --branch still reads the default branch (gh repo view) and runs", () => {
  const dir = project("reads2", { ...GH, noAgentPush: true });
  const r = issuekit(dir, ["deploy-check", "--workflow", "deploy.yml"]);
  assert.doesNotMatch(r.err, /noAgentPush/);
  assert.match(r.gh, /^repo view acme-co\/acme-api --json defaultBranchRef/m);
  assert.match(r.gh, /^run list -R acme-co\/acme-api --workflow=deploy.yml/m);
});

test("flag on: branch sync moves a stale local branch to origin's head, as with the flag off", () => {
  const remote = path.join(ROOT, "sync-remote.git");
  const clone = path.join(ROOT, "sync-clone");
  const env = { ...process.env, GIT_AUTHOR_NAME: "acme-bot", GIT_AUTHOR_EMAIL: "dev@example.invalid", GIT_COMMITTER_NAME: "acme-bot", GIT_COMMITTER_EMAIL: "dev@example.invalid" }; // prettier-ignore
  /** @param {string} cwd @param {string[]} a */
  const git = (cwd, a) => {
    assert.equal(spawnSync("git", a, { cwd, env }).status, 0, a.join(" "));
  };
  git(ROOT, ["init", "-q", "--bare", "-b", "main", remote]);
  git(ROOT, ["clone", "-q", remote, clone]);
  git(clone, ["commit", "-q", "--allow-empty", "-m", "one"]);
  git(clone, ["push", "-q", "-u", "origin", "main"]);
  git(clone, ["branch", "feat"]);
  git(clone, ["push", "-q", "origin", "feat"]);
  git(clone, ["commit", "-q", "--allow-empty", "-m", "two"]);
  git(clone, ["push", "-q", "origin", "main:feat"]);
  mkdirSync(path.join(clone, ".xenomoon"));
  writeFileSync(path.join(clone, ".git", "info", "exclude"), ".xenomoon\n", { flag: "a" });
  writeFileSync(path.join(clone, ".xenomoon", "settings.json"), JSON.stringify({ github: { ...GH, noAgentPush: true } })); // prettier-ignore
  const r = issuekit(clone, ["branch", "sync", "feat"]);
  assert.equal(r.status, 0, r.err);
  assert.doesNotMatch(r.err, /noAgentPush/);
  assert.match(r.out, /^synced ✓ feat → origin\/feat \(/m);
  assert.equal(spawnSync("git", ["rev-parse", "feat"], { cwd: clone, encoding: "utf8" }).stdout, spawnSync("git", ["rev-parse", "origin/feat"], { cwd: clone, encoding: "utf8" }).stdout); // prettier-ignore
  assert.equal(r.gh, "", "branch sync runs no gh at all");
});

// Issue comments, closes and labels are not git pushes or pull requests, so the flag leaves them:
// those verbs take their runners from issuekit-lib, not from the gate (see the sites test). Pinned
// here with `close`, which writes to GitHub through gh and still runs with the flag on.
test("flag on: close <#> still runs its gh issue close (an issue change is not a push)", () => {
  const dir = project("closes", { ...GH, noAgentPush: true });
  const r = issuekit(dir, ["close", "5"]);
  assert.equal(r.status, 0, r.err);
  assert.match(r.gh, /^issue close 5 -R acme-co\/acme-api$/m);
  assert.match(r.out, /closed ✓ #5/);
});

// #151: the "How far" line gates opening a pull request and a merge, before the write call.
/** A project with this way of working. @param {string} name @param {object} waysOfWorking */
function wayProject(name, waysOfWorking) {
  const dir = project(name, GH);
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github: GH, waysOfWorking })); // prettier-ignore
  return dir;
}

test("pr <#>: How far push refuses to open the pull request; pull request opened opens it", () => {
  const dir = wayProject("pr-open", { way: "pr-into-main", main: "main", goLive: "none" });
  const refused = issuekit(dir, ["pr", "5"], "How far: push");
  assert.equal(refused.status, 1, refused.err);
  assert.match(refused.err, /STOP ✗ — 1 blocker\(s\); no pull request opened:\n {2}• Issue #5 has "How far: push", so opening a pull request is past/); // prettier-ignore
  assert.doesNotMatch(refused.gh, /^pr create/m);
  const opened = issuekit(dir, ["pr", "5"], "How far: pull request opened");
  assert.equal(opened.status, 0, opened.err);
  assert.match(opened.gh, /^pr create -R acme-co\/acme-api --base main --head fix\/5-add-thing /m);
});

test("pr merge into main under pr-into-develop: merged refuses; merged to main merges", () => {
  const dir = wayProject("pr-merge-main", { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" }); // prettier-ignore
  const refused = issuekit(dir, ["pr", "merge", "7"], "How far: merged");
  assert.equal(refused.status, 1, refused.err);
  assert.match(refused.err, /STOP ✗ — 1 blocker\(s\); not merged:\n {2}• #5: The issue has "How far: merged", which stops before this merge/); // prettier-ignore
  assert.doesNotMatch(refused.gh, /^pr merge/m);
  const merged = issuekit(dir, ["pr", "merge", "7"], "How far: merged to main");
  assert.equal(merged.status, 0, merged.err);
  assert.match(merged.gh, new RegExp(`^pr merge 7 -R acme-co/acme-api --squash --delete-branch --match-head-commit ${HEAD} ${MESSAGE}$`, "m")); // prettier-ignore
});

test("pr <#> under push-to-main: a pull request is not on the route, so even pull request opened refuses it and no pr create runs", () => {
  const dir = wayProject("pr-push-route", { way: "push-to-main", main: "main", goLive: "none" });
  const refused = issuekit(dir, ["pr", "5"], "How far: pull request opened");
  assert.equal(refused.status, 1, refused.err);
  assert.match(refused.err, /STOP ✗ — 1 blocker\(s\); no pull request opened:\n {2}• Issue #5 has "How far: pull request opened", so opening a pull request is past/); // prettier-ignore
  assert.doesNotMatch(refused.gh, /^pr create/m);
});

test("pr <#> --head develop --base main under pr-into-develop: merged refuses the develop → main pull request; pull request to main opened opens it", () => {
  const dir = wayProject("pr-main-route", { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" }); // prettier-ignore
  const args = ["pr", "5", "--head", "develop", "--base", "main"];
  const refused = issuekit(dir, args, "How far: merged");
  assert.equal(refused.status, 1, refused.err);
  assert.match(refused.err, /STOP ✗ — 1 blocker\(s\); no pull request opened:\n {2}• Issue #5 has "How far: merged", so opening a pull request into `main` is past/); // prettier-ignore
  assert.doesNotMatch(refused.gh, /^pr create/m);
  const opened = issuekit(dir, args, "How far: pull request to main opened");
  assert.equal(opened.status, 0, opened.err);
  assert.match(opened.gh, /^pr create -R acme-co\/acme-api --base main --head develop /m);
});

test("pr <#> into develop under pr-into-develop: pull request opened opens the feature pull request", () => {
  const dir = wayProject("pr-develop-route", { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" }); // prettier-ignore
  const opened = issuekit(dir, ["pr", "5"], "How far: pull request opened");
  assert.equal(opened.status, 0, opened.err);
  assert.match(
    opened.gh,
    /^pr create -R acme-co\/acme-api --base develop --head fix\/5-add-thing /m,
  );
});

test("promote under pr-into-develop: merged refuses before the server-side merge; merged to main promotes", () => {
  const dir = wayProject("promote-route", { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" }); // prettier-ignore
  // promote reads the commits locally from a fresh fetch (#236): develop brings one citing #5.
  const head = gitIn(promoteRepo(dir, ["fix: thing (#5)"], "acme-co/acme-api"), [
    "rev-parse",
    "develop",
  ]);
  const refused = issuekit(dir, ["promote"], "How far: merged");
  assert.equal(refused.status, 1, refused.err);
  assert.match(refused.err, /STOP ✗ — 1 blocker\(s\); not merged:\n {2}• Issue #5 has "How far: merged", so landing on `main` \(go live\) is past/); // prettier-ignore
  assert.doesNotMatch(refused.gh, /^api repos\/acme-co\/acme-api\/merges/m);
  const promoted = issuekit(dir, ["promote"], "How far: merged to main");
  assert.equal(promoted.status, 0, promoted.err);
  assert.match(promoted.gh, new RegExp(`^api repos/acme-co/acme-api/merges -f base=main -f head=${head}$`, "m")); // prettier-ignore
});
