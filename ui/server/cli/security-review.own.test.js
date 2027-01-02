// The normal security review reads only our own commits (#345): an update merge from a base repo,
// its hand-solved lines and the base commits it brings are left out; a merge of ours is read from
// git's own merge, so its hand-solved lines are in. Throwaway git repos and a fake Claude only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gitIn, readRecord, recordPath, REVIEW_RULES } from "./security-review.js";
import { securityReview } from "./security-review.cli.js";
import { buildParts, cloneGitIn } from "./security-review.parts.js";
import { reviewArgs } from "./security-review.run.js";
import { BRANCH, bigChange, commit, deps, partIn, repo, sh, stopOf, stream, write } from "./security-review.fixture.js"; // prettier-ignore

const OK = { code: 0, stdout: stream([]) };

/** @param {import("node:test").TestContext} t */
function repoFor(t) {
  const r = repo();
  t.after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });
  return r;
}

/** A base repo (an orphan branch with `files`) merged into BRANCH as an update merge (the
 * Base-commit mark of base-repo.js). A conflict is solved by hand with `solved`.
 * @param {string} dir @param {Record<string, string>} files @param {Record<string, string>} [solved]
 * @returns {string} the merge */
function updateMerge(dir, files, solved = {}) {
  sh(dir, "checkout", "--quiet", "--orphan", "upstream");
  sh(dir, "rm", "-r", "--quiet", "--cached", ".");
  sh(dir, "clean", "--quiet", "-fd");
  for (const [name, text] of Object.entries(files)) write(dir, name, text);
  const up = commit(dir, "base repo code");
  sh(dir, "checkout", "--quiet", "-f", BRANCH);
  mergeSolved(dir, ["--allow-unrelated-histories", up], solved, `update from base\n\nBase-commit: ${up}`); // prettier-ignore
  return sh(dir, "rev-parse", "HEAD");
}

/** `git merge --no-ff --no-commit <args>`, a conflict solved by hand with `solved`, then the
 * commit. @param {string} dir @param {string[]} args @param {Record<string, string>} solved
 * @param {string} msg */
function mergeSolved(dir, args, solved, msg) {
  try {
    sh(dir, "merge", "--quiet", "--no-ff", "--no-commit", ...args);
  } catch {
    // A conflict: solved below.
  }
  for (const [name, text] of Object.entries(solved)) write(dir, name, text);
  sh(dir, "add", "-A");
  sh(dir, "commit", "--quiet", "--no-edit", "-m", msg);
}

/** The text of every part Claude was given. @param {import("./weekly-health.js").ClaudeCall[]} calls */
const shown = (calls) => calls.map(partIn);

test("a base-repo update merge, then one fix of ours: the parts hold our fix and no base-repo code", async (t) => {
  const { dir } = repoFor(t);
  updateMerge(dir, { "lib/base.js": "export const BASE_REPO_CODE = 1;\n" });
  write(dir, "fix.js", "export const OUR_FIX = 1;\n");
  commit(dir, "our fix");
  const { d, calls } = deps(dir, OK);
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  const texts = shown(calls);
  assert.ok(texts.length >= 1 && texts.every(Boolean), "each run is a part");
  assert.ok(texts.some((x) => x.includes("OUR_FIX")));
  assert.ok(texts.every((x) => !x.includes("BASE_REPO_CODE")));
  assert.equal(stopOf(dir), "", "the finished review lets the push go");
});

test("an update merge with a conflict solved by hand: its hand-solved lines are not reviewed", async (t) => {
  const { dir } = repoFor(t);
  updateMerge(dir, { "app.js": "export const BASE_SIDE = 1;\n" }, { "app.js": "export const HAND_SOLVED_UPDATE = 1;\n" }); // prettier-ignore
  write(dir, "fix.js", "export const OUR_FIX = 2;\n");
  commit(dir, "our fix");
  const { d, calls } = deps(dir, OK);
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  const texts = shown(calls);
  assert.ok(texts.some((x) => x.includes("OUR_FIX")));
  assert.ok(texts.every((x) => !x.includes("HAND_SOLVED_UPDATE") && !x.includes("BASE_SIDE")));
});

test("a merge of ours solved by hand (git's merge-tree exits 1): its hand-solved lines are reviewed; a fork of ours splits the line", async (t) => {
  const { dir } = repoFor(t);
  updateMerge(dir, { "lib/base.js": "export const BASE_REPO_CODE = 1;\n" });
  write(dir, "app.js", "export const a = 'fork point';\n");
  commit(dir, "ours before the fork");
  sh(dir, "checkout", "--quiet", "-b", "side");
  write(dir, "app.js", "export const a = 'SIDE';\n");
  commit(dir, "side");
  sh(dir, "checkout", "--quiet", BRANCH);
  write(dir, "app.js", "export const a = 'MAIN';\n");
  commit(dir, "main");
  mergeSolved(dir, ["side"], { "app.js": "export const a = 'HAND_SOLVED_OURS';\n" }, "merge side"); // prettier-ignore
  const { d, calls } = deps(dir, OK);
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  const texts = shown(calls);
  const merge = texts.find((x) => x.includes("+export const a = 'HAND_SOLVED_OURS';"));
  assert.ok(merge, texts.join("\n====\n"));
  assert.match(merge, /^-<<<<<<< /m, "git's own merge leaves the conflict as marks");
  assert.equal(calls.length, 4, "the line before the fork, each side, the merge");
  assert.ok(texts.every((x) => !x.includes("BASE_REPO_CODE")));
});

test("a fork through an update merge is read whole: a commit of ours with a child of ours and an update-merge child ends its line, and its added file is in a part", async (t) => {
  const { dir } = repoFor(t);
  write(dir, "added.js", "export const FORK_MARK = 1;\n");
  commit(dir, "ours adds a file");
  sh(dir, "branch", "other");
  updateMerge(dir, { "lib/base.js": "export const BASE_REPO_CODE = 1;\n" });
  chmodSync(path.join(dir, "added.js"), 0o755);
  commit(dir, "ours after the update merge: a mode change only");
  sh(dir, "checkout", "--quiet", "other");
  sh(dir, "rm", "--quiet", "added.js");
  commit(dir, "ours on the other line: the file removed");
  sh(dir, "checkout", "--quiet", BRANCH);
  mergeSolved(dir, ["other"], {}, "merge other, the file kept");
  assert.ok(existsSync(path.join(dir, "added.js")), "the final tree keeps the file");
  const { d, calls } = deps(dir, OK);
  const out = await securityReview(d, BRANCH);
  const inPart = shown(calls).some((x) => x.includes("+export const FORK_MARK = 1;"));
  assert.ok(out.code !== 0 || inPart, `the review finished without the added file in a part:\n${shown(calls).join("\n====\n")}`); // prettier-ignore
  assert.ok(shown(calls).every((x) => !x.includes("BASE_REPO_CODE")));
});

test("a commit of ours in no run (a merge of three parents): the review does not finish, nothing is saved, the push is still refused", async (t) => {
  const { dir } = repoFor(t);
  updateMerge(dir, { "lib/base.js": "export const BASE_REPO_CODE = 1;\n" });
  for (const n of ["1", "2"]) {
    sh(dir, "checkout", "--quiet", "-b", `o${n}`, BRANCH);
    write(dir, `o${n}.js`, `export const o${n} = 1;\n`);
    commit(dir, `o${n}`);
  }
  sh(dir, "checkout", "--quiet", BRANCH);
  write(dir, "b.js", "export const b = 1;\n");
  commit(dir, "b");
  sh(dir, "merge", "--quiet", "--no-ff", "-m", "octopus", "o1", "o2");
  const sha = sh(dir, "rev-parse", "HEAD");
  const { d, calls } = deps(dir, OK);
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 1);
  assert.match(out.lines.join("\n"), /did not finish: the review reads only our own commits, and our commit [0-9a-f]{7} \(a merge of more than two parents\) is in no run of them\. No result was saved/); // prettier-ignore
  assert.equal(calls.length, 0);
  assert.equal(existsSync(recordPath(gitIn(dir), sha)), false);
  // The push check's rule (security-review.js reviewCheck) is unchanged: no finished review, refused.
  assert.match(stopOf(dir), /is not reviewed\. Run `issuekit security-review fix\/1-alpha`/);
});

test("no update merge: a small change is one run as before", async (t) => {
  const { dir } = repoFor(t);
  write(dir, "app.js", "export const a = 'small';\n");
  commit(dir, "small");
  const small = deps(dir, OK);
  assert.equal((await securityReview(small.d, BRANCH)).code, 0);
  assert.deepEqual(
    small.calls.map((c) => c.args),
    [reviewArgs()],
  );
});

test("no update merge: a big change gives exactly today's parts", async (t) => {
  const { dir, root } = repoFor(t);
  const sha = bigChange(dir);
  const big = deps(dir, OK);
  assert.equal((await securityReview(big.d, BRANCH)).code, 0);
  const cl = path.join(root, "own-clone");
  sh(root, "clone", "--quiet", "--no-checkout", dir, cl);
  const g = cloneGitIn(cl);
  /** @param {string[]} args @param {string} what */
  const inClone = (args, what) => {
    const r = g(args);
    if (r.status !== 0) throw new Error(`${what}: ${r.err}`);
    return r.out;
  };
  const base = sh(dir, "merge-base", "refs/remotes/origin/main", sha);
  const today = buildParts(inClone, cl, base, sha).parts.map((p) => p.text);
  assert.ok(today.length >= 2);
  assert.deepEqual(shown(big.calls), today);
});

test("the rules version is 2: a review saved under version 1 is made again", async (t) => {
  assert.equal(REVIEW_RULES, 2);
  const { dir } = repoFor(t);
  write(dir, "app.js", "export const a = 'rules';\n");
  const sha = commit(dir, "change");
  const { d, calls } = deps(dir, OK);
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  const file = recordPath(gitIn(dir), sha);
  const saved = readRecord(file, sha);
  assert.ok(saved && saved !== "broken");
  writeFileSync(file, JSON.stringify({ ...saved, rules: 1 }));
  // Its saved part too (#345 slice 2): made under version 1, it is not reused.
  const parts = path.join(path.dirname(file), "parts");
  for (const f of readdirSync(parts)) {
    const p = path.join(parts, f);
    writeFileSync(p, readFileSync(p, "utf8").replace(`"rules": ${REVIEW_RULES}`, '"rules": 1'));
  }
  assert.match(stopOf(dir), /is not reviewed under the current review rules/);
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  assert.equal(calls.length, 2);
  const now = readRecord(file, sha);
  assert.ok(now && now !== "broken");
  assert.equal(now.rules, 2);
});
