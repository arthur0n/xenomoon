// #236 slice 3: an issue number in a commit of the base repo is never read as ours, by every reader
// of issue numbers in commits. One fixture, built once: the code repo alpha-app took an update of
// its base repo alpha-site, whose commit "fix: theirs (#5)" cites a number equal to our open #5.
// Our own commit (#7) and the update merge's own number (#8) still count; a broken mark stops; a
// plain merge with no mark (no base repo) reads as before. Real git, never the network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GIT_ENV, commit, git, originAs, repoWithOrigin, updateMerge } from "./base-repo.fixture.js"; // prettier-ignore
import { baseByAncestry } from "./base-repo.js";
import { gitRunIn, publishRange } from "./issuekit-checkout.js";
import { PUSH_CONTRACT_IO, citedIssues } from "./issuekit-push.js";
import { promoteCommits } from "./issuekit-plumb.promote.js";
import { mainCommitOf } from "./issue-landing.js";
import { cites, citesSteps, emptyFacts } from "../features/tasks/publish-check.repos.js";
import { makeLandingCheck, realGit, runSync } from "../features/tasks/outside-landing.js";

const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-base-readers-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
const APP = repoWithOrigin(path.join(ROOT, "alpha-app"));
const SITE = path.join(ROOT, "alpha-site");
mkdirSync(SITE);
git(SITE, ["init", "-q", "-b", "main"]);
commit(SITE, "start of the base repo");
const THEIRS = commit(SITE, "fix: theirs (#5)");
const START = git(APP, ["rev-parse", "HEAD"]);
// work: our commit, then the update merge; main takes it.
git(APP, ["switch", "-q", "-c", "work"]);
const OURS = commit(APP, "feat: ours (#7)");
const { merge: MERGE } = updateMerge(APP, SITE, "chore: take the base repo update (#8)");
// broken: an update merge whose mark is not its second parent.
git(APP, ["switch", "-q", "-c", "broken", START]);
updateMerge(APP, SITE, "chore: a broken update (#9)", START);
// plain: our side branch citing #5, merged with no mark (no base repo): it counts, as today.
git(APP, ["switch", "-q", "-c", "side", START]);
commit(APP, "fix: side (#5)");
git(APP, ["switch", "-q", "-c", "plain", START]);
git(APP, ["merge", "-q", "--no-ff", "-m", "Merge side", "side"]);
git(APP, ["switch", "-q", "main"]);
git(APP, ["merge", "-q", "--ff-only", "work"]);
/** A worktree with `branch` checked out (publishRange reads HEAD). @param {string} branch */
const tree = (branch) => {
  const dir = path.join(ROOT, `wt-${branch}`);
  git(APP, ["worktree", "add", "-q", "--detach", dir]);
  git(dir, ["switch", "-q", branch]);
  return dir;
};
const WORK = tree("work");
const BROKEN = tree("broken");
const PLAIN = tree("plain");

test("push-check range: the base commit's #5 is skipped, ours (#7) and the merge's (#8) count; broken stops; a plain merge counts", () => {
  const r = publishRange("origin", "work", gitRunIn(WORK));
  assert.equal(r.error, null);
  assert.deepEqual(citedIssues(r.commits), ["8", "7"]);
  assert.match(publishRange("origin", "broken", gitRunIn(BROKEN)).error ?? "", /cannot be read/);
  assert.deepEqual(citedIssues(publishRange("origin", "plain", gitRunIn(PLAIN)).commits), ["5"]);
});

test("push gate: the same, read from refs/heads/<branch>; broken throws (the gate reads it as unreadable)", () => {
  assert.deepEqual(citedIssues(PUSH_CONTRACT_IO.commits("origin", "work", APP)), ["8", "7"]);
  assert.throws(() => PUSH_CONTRACT_IO.commits("origin", "broken", APP), /cannot be read/);
  assert.deepEqual(citedIssues(PUSH_CONTRACT_IO.commits("origin", "plain", APP)), ["5"]);
});

test("promote: the fetched commits skip the base #5; broken throws", () => {
  // Pushed only now: the push tests above read the commits on no branch of origin.
  git(APP, ["push", "-q", "origin", "work:develop", "broken:broken-dev"]);
  const read = promoteCommits("origin", "develop", "main", gitRunIn(APP));
  assert.equal(read.from, MERGE);
  assert.deepEqual(citedIssues(read.commits), ["8", "7"]);
  assert.throws(() => promoteCommits("origin", "broken-dev", "main", gitRunIn(APP)), /cannot be read/); // prettier-ignore
});

test("Publish check and the 2+-repo landing: a branch cites #7 and #8, never the base #5; broken throws", () => {
  const f = (/** @type {string} */ n) => emptyFacts(n);
  const kit = (/** @type {string[]} */ args) => git(APP, args);
  assert.deepEqual(["5", "7", "8"].map((n) => cites(kit, START, "work", f(n))), [false, true, true]); // prettier-ignore
  assert.throws(() => cites(kit, START, "broken", f("9")), /cannot be read/);
  assert.equal(cites(kit, START, "plain", f("5")), true);
  // outside-landing.repos.js reads the same rule as yielded git steps.
  assert.deepEqual(["5", "7"].map((n) => runSync(citesSteps(APP, START, "work", f(n)), realGit)), [false, true]); // prettier-ignore
  assert.throws(() => runSync(citesSteps(APP, START, "broken", f("9")), realGit), /cannot be read/); // prettier-ignore
});

test("outside landing: main holds the base #5, which lands nothing; our #7 lands", () => {
  const check = makeLandingCheck({ projectDir: APP, git: realGit, formOf: () => "hash", repos: () => [APP] }); // prettier-ignore
  const state = /** @type {import("../../lib/types.js").FlowState} */ (/** @type {unknown} */ ({ issue: "5", at: "plan", triage: 0, fix: 0 })); // prettier-ignore
  assert.equal(check("5", state).ready, false);
  assert.deepEqual(check("7", state), { ready: true, outside: { repo: APP, ref: "main", sha: OURS } }); // prettier-ignore
});

/** gh answered from the real repo: main's commits as GitHub lists them, and compare by git
 * ancestry. @param {string} ref the branch listed as main */
const ghOf = (ref) => (/** @type {string[]} */ args) => {
  const api = String(args[1]);
  if (api.includes("/compare/")) {
    const [a = "", b = ""] = api.split("/compare/")[1]?.split("...") ?? [];
    return spawnSync("git", ["-C", APP, "merge-base", "--is-ancestor", a, b]).status === 0 ? "ahead" : "diverged"; // prettier-ignore
  }
  const out = git(APP, ["log", "--format=%H%x00%P%x00%B%x1e", ref]);
  const rows = out
    .split("\x1e")
    .map((r) => r.replace(/^\s+/, ""))
    .filter(Boolean)
    .map((r) => {
      const [sha, parents = "", message] = r.split("\0");
      return { sha, parents: parents.split(" ").map((p) => ({ sha: p })), commit: { message } };
    });
  return JSON.stringify(rows);
};

test("mainCommitOf (GitHub): the base #5 is no landing; #7 is our commit, #8 the merge; broken throws", () => {
  assert.equal(mainCommitOf(ghOf("main"), "alpha-co/alpha-app", "main", "5", "hash"), null);
  assert.equal(mainCommitOf(ghOf("main"), "alpha-co/alpha-app", "main", "7", "hash"), OURS);
  assert.equal(mainCommitOf(ghOf("main"), "alpha-co/alpha-app", "main", "8", "hash"), MERGE);
  assert.equal(mainCommitOf(ghOf("plain"), "alpha-co/alpha-app", "main", "5", "hash") !== null, true); // prettier-ignore
  assert.throws(() => mainCommitOf(ghOf("broken"), "alpha-co/alpha-app", "main", "9", "hash"), /cannot be read/); // prettier-ignore
  assert.ok(THEIRS);
});

test("the rule by ancestry: a commit the first parent also holds is ours", () => {
  const m = { sha: "m".repeat(40), first: "f".repeat(40), base: "b".repeat(40) };
  /** In both histories: s; in the base's only: t. @param {string} sha @param {string} head */
  const contains = (sha, head) => sha === "s" || (sha === "t" && head === m.base);
  const isBase = baseByAncestry([m], contains);
  assert.deepEqual([isBase("s"), isBase("t")], [false, true]);
});

test("promote (the CLI): develop moves after the check; the merge takes the commit it checked, and #5 is never read", () => {
  const bin = path.join(ROOT, "bin");
  const log = path.join(ROOT, "gh.log");
  const moved = path.join(ROOT, "moved");
  mkdirSync(bin);
  originAs(APP, "alpha-co/alpha-app");
  mkdirSync(path.join(APP, ".xenomoon"));
  const ways = { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" };
  writeFileSync(path.join(APP, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "alpha-bot", commitEmail: "dev@example.invalid" }, waysOfWorking: ways })); // prettier-ignore
  // The first issue read moves origin's develop on by one commit (another push meanwhile).
  const move = `NEW=$(git -C '${APP}' commit-tree -p ${MERGE} -m moved '${MERGE}^{tree}') && git -C '${APP}' push -q origin "$NEW:refs/heads/develop" && echo "$NEW" > '${moved}'`; // prettier-ignore
  writeFileSync(
    path.join(bin, "gh"),
    `#!/bin/sh\necho "$*" >> '${log}'\ncase "$1 $2" in\n` +
      `  "issue view") [ -f '${moved}' ] || ( ${move} ); echo '{"body":"How far: merged to main"}' ;;\n` + // prettier-ignore
      // #236 slice 4: develop brings an update, so the rules are read and the landed commit checked.
      `  "api repos/alpha-co/alpha-app") echo '{"allow_merge_commit":true}' ;;\n` +
      `  "api repos/alpha-co/alpha-app/rules/branches/main") ;;\n` +
      `  "api repos/alpha-co/alpha-app/branches/main/protection") echo 'gh: Branch not protected (HTTP 404)' >&2; exit 1 ;;\n` + // prettier-ignore
      `  "api repos/alpha-co/alpha-app/merges") echo '{"sha":"${"c".repeat(40)}"}' ;;\n` +
      `  "api repos/alpha-co/alpha-app/commits/"*) echo '["${OURS}","${MERGE}"]' ;;\n` +
      `  "api repos/alpha-co/alpha-app/compare/"*) echo ahead ;;\n` +
      `  *) echo '{}' ;;\nesac\n`,
  );
  chmodSync(path.join(bin, "gh"), 0o755);
  const env = { ...GIT_ENV, PATH: `${bin}${path.delimiter}${process.env.PATH}`, XENOMOON_GH_IDENTITY: "alpha-bot" }; // prettier-ignore
  const cli = fileURLToPath(new URL("./issuekit.js", import.meta.url));
  const r = spawnSync(process.execPath, [cli, "promote", "--repo", "alpha-co/alpha-app"], { cwd: APP, env, encoding: "utf8" }); // prettier-ignore
  assert.equal(r.status, 0, r.stderr);
  const gh = existsSync(log) ? readFileSync(log, "utf8") : "";
  assert.match(gh, /^issue view 8 /m);
  assert.match(gh, /^issue view 7 /m);
  assert.doesNotMatch(gh, /^issue view 5 /m);
  const now = readFileSync(moved, "utf8").trim();
  assert.equal(git(APP, ["ls-remote", "origin", "refs/heads/develop"]).split("\t")[0], now);
  assert.match(gh, new RegExp(`^api repos/alpha-co/alpha-app/merges -f base=main -f head=${MERGE}$`, "m")); // prettier-ignore
  // Slice 4: the rules of main were read before, and the landed commit holds the base commit.
  assert.match(gh, /^api repos\/alpha-co\/alpha-app\/rules\/branches\/main /m);
  assert.match(gh, new RegExp(`^api repos/alpha-co/alpha-app/compare/${THEIRS}\\.\\.\\.${"c".repeat(40)} `, "m")); // prettier-ignore
  assert.match(r.stdout, /promoted ✓ develop → main/);
});
