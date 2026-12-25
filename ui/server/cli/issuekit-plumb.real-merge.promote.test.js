// #236 slice 4, promote: a develop → main promote that brings base repo commits (an update merge,
// base-repo.js) reads GitHub's repo setting and branch rules of main first; a rule against a merge
// commit, or one that cannot be read, stops it before the merge call. After the merge the landed
// commit must have two parents, else it says so and exits 1. A promote with no base commits reads
// no rules, as before. Real temporary git repos; gh is a fake on PATH that logs its argv.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GIT_ENV, commit, git, promoteRepo, updateMerge } from "./base-repo.fixture.js";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-real-merge-promote-")));
const BIN = path.join(ROOT, "bin");
const LOG = path.join(ROOT, "gh.log");
const REPO = "alpha-co/alpha-app";
const LANDED = "c".repeat(40);
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const SITE = path.join(ROOT, "alpha-site");
mkdirSync(SITE);
git(SITE, ["init", "-q", "-b", "main"]);
commit(SITE, "fix: theirs (#5)");
const ways = { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" };
/** A code repo whose develop holds our #7, and an update merge when `update`. @param {string} dir @param {boolean} update */
function app(dir, update) {
  promoteRepo(dir, ["feat: ours (#7)"], REPO);
  if (update) {
    git(dir, ["switch", "-q", "develop"]);
    updateMerge(dir, SITE, "chore: take the base repo update (#7)");
    git(dir, ["push", "-q", "origin", "develop"]);
    git(dir, ["switch", "-q", "main"]);
  }
  mkdirSync(path.join(dir, ".xenomoon"));
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "alpha-bot", commitEmail: "dev@example.invalid" }, waysOfWorking: ways })); // prettier-ignore
  return dir;
}
const UPDATE = app(path.join(ROOT, "update", "alpha-app"), true);
const PLAIN = app(path.join(ROOT, "plain", "alpha-app"), false);

const api = `api repos/${REPO}`;
mkdirSync(BIN);
writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\necho "$*" >> "${LOG}"\ncase "$*" in\n` +
    `  "issue view"*) echo '{"body":"How far: merged to main"}' ;;\n` +
    `  "${api}/rules/branches/"*) [ "$IK_RULES" = FAIL ] && { echo 'gh: Resource not accessible (HTTP 403)' >&2; exit 1; }; printf '%s\\n' "$IK_RULES" ;;\n` + // prettier-ignore
    `  "${api}/branches/"*) [ -z "$IK_PROT" ] && { echo 'gh: Branch not protected (HTTP 404)' >&2; exit 1; }; printf '%s\\n' "$IK_PROT" ;;\n` + // prettier-ignore
    `  "${api}/merges"*) echo '{"sha":"${LANDED}"}' ;;\n` +
    `  "${api}/commits/"*) printf '%s\\n' "$IK_PARENTS" ;;\n` +
    `  "${api}/compare/"*) echo ahead ;;\n` +
    `  "${api}") printf '%s\\n' "$IK_REPO" ;;\n` +
    `  *) echo '{}' ;;\nesac\n`,
);
chmodSync(path.join(BIN, "gh"), 0o755);

/** The fake's answers for a promote that may land; `over` changes some. */
const OK = { IK_REPO: '{"allow_merge_commit":true}', IK_RULES: "", IK_PROT: "", IK_PARENTS: JSON.stringify(["d".repeat(40), "e".repeat(40)]) }; // prettier-ignore

/** Run `issuekit promote --repo <repo>` in `dir` with the fake's answers. @param {string} dir
 * @param {Record<string, string>} fake @param {string} [repo] */
function promote(dir, fake, repo = REPO) {
  rmSync(LOG, { force: true });
  const env = { ...GIT_ENV, ...fake, PATH: `${BIN}${path.delimiter}${process.env.PATH}`, XENOMOON_GH_IDENTITY: "alpha-bot" }; // prettier-ignore
  const r = spawnSync(process.execPath, [CLI, "promote", "--repo", repo], { cwd: dir, env, encoding: "utf8" }); // prettier-ignore
  return { status: r.status, out: r.stdout, err: r.stderr, gh: existsSync(LOG) ? readFileSync(LOG, "utf8") : "" }; // prettier-ignore
}

// Every rule kind is driven on the pull request path (issuekit-plumb.real-merge.test.js); promote
// reads the same realMergeStops, so one rule and one unreadable read prove it is wired.
/** Refused before the merge call. @param {Record<string, string>} over @param {RegExp} reason */
function refused(over, reason) {
  const r = promote(UPDATE, { ...OK, ...over });
  assert.equal(r.status, 1, r.out);
  assert.match(r.err, /^STOP ✗ — 1 blocker\(s\); not promoted:/);
  assert.match(r.err, reason);
  assert.doesNotMatch(r.gh, /\/merges/);
}

test("an update promote: a merge queue that squashes stops it before the merge call", () => {
  refused({ IK_RULES: JSON.stringify({ type: "merge_queue", parameters: { merge_method: "SQUASH" } }) }, /merge queue whose merge method is SQUASH/); // prettier-ignore
});

test("an update promote: rules that cannot be read stop it before the merge call", () => {
  refused({ IK_RULES: "FAIL" }, /the branch rules of main .* cannot be read/);
});

test("an update promote that landed as one parent: says so, exits 1", () => {
  const r = promote(UPDATE, { ...OK, IK_PARENTS: JSON.stringify(["d".repeat(40)]) });
  assert.equal(r.status, 1, r.out);
  assert.match(r.gh, /\/merges -f base=main/);
  assert.match(r.err, /develop → main was merged, but the update did not land as a real merge/);
  assert.match(r.err, /has 1 parent\(s\), not two/);
  assert.doesNotMatch(r.out, /promoted ✓/);
});

test("--repo naming a repo that is not origin: stopped before any merge call, the range is never read as its", () => {
  const r = promote(UPDATE, OK, "alpha-co/alpha-other");
  assert.equal(r.status, 1, r.out);
  assert.match(r.err, /promote ✗ merges into alpha-co\/alpha-other, but the commits it checks are read from origin, which is alpha-co\/alpha-app; nothing merged/); // prettier-ignore
  assert.doesNotMatch(r.gh, /\/merges/);
});

test("a promote with no base commits reads no rules and merges as before", () => {
  const r = promote(PLAIN, { ...OK, IK_RULES: "FAIL", IK_REPO: "{}" });
  assert.equal(r.status, 0, r.err);
  assert.match(r.out, /promoted ✓ develop → main/);
  assert.doesNotMatch(r.gh, /rules\/branches|\/protection|\/commits\/|^api repos\/alpha-co\/alpha-app$/m); // prettier-ignore
});
