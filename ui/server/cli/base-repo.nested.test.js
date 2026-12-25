// #236 fix round 1: a marked merge inside the imported base history is never one of OUR update
// merges. Our unpublished commit O cites (#7); the base repo alpha-site took it as its own update
// (merge F, parents [T, O], mark `Base-commit: O`); we take alpha-site as U (parents [O, F]). F's
// mark must not make O a base commit: #7 still counts, by the local-git reader and by the GitHub
// one, while the base repo's commits (#5, and F's own #6) are still skipped. Real git, no network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { commit, git, repoWithOrigin, updateMerge } from "./base-repo.fixture.js";
import { withBaseMark } from "./base-repo.js";
import { gitRunIn, publishRange } from "./issuekit-checkout.js";
import { citedIssues } from "./issuekit-push.js";
import { mainCommitOf } from "./issue-landing.js";

const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-base-nested-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
const APP = repoWithOrigin(path.join(ROOT, "alpha-app"));
const SITE = path.join(ROOT, "alpha-site");
mkdirSync(SITE);
git(SITE, ["init", "-q", "-b", "main"]);
commit(SITE, "start of the base repo");
commit(SITE, "fix: theirs (#5)");
git(APP, ["switch", "-q", "-c", "work"]);
const OURS = commit(APP, "feat: ours (#7)");
// The base repo takes our unpublished commit as an update of its own: F = [T, O], marked O.
git(SITE, ["fetch", "-q", APP, "work"]);
const msg = withBaseMark("chore: the base repo takes alpha-app (#6)", OURS);
git(SITE, ["merge", "-q", "--no-ff", "--allow-unrelated-histories", "-m", msg, OURS]);
const { merge: MERGE } = updateMerge(APP, SITE, "chore: take the base repo update (#8)");

test("local git: a marked merge inside the base history is not ours; #7 counts, #5 and #6 are skipped", () => {
  const r = publishRange("origin", "work", gitRunIn(APP));
  assert.equal(r.error, null);
  assert.deepEqual(citedIssues(r.commits), ["8", "7"]);
});

/** gh answered from the real repo: `work`'s commits as GitHub lists them, compare by ancestry.
 * @param {string[]} args */
const gh = (args) => {
  const api = String(args[1]);
  if (api.includes("/compare/")) {
    const [a = "", b = ""] = api.split("/compare/")[1]?.split("...") ?? [];
    return spawnSync("git", ["-C", APP, "merge-base", "--is-ancestor", a, b]).status === 0 ? "ahead" : "diverged"; // prettier-ignore
  }
  const out = git(APP, ["log", "--format=%H%x00%P%x00%B%x1e", "work"]);
  const rows = out.split("\x1e").map((r) => r.replace(/^\s+/, "")).filter(Boolean).map((r) => {
    const [sha, parents = "", message] = r.split("\0");
    return { sha, parents: parents.split(" ").map((p) => ({ sha: p })), commit: { message } };
  }); // prettier-ignore
  return JSON.stringify(rows);
};

test("GitHub ancestry: #7 lands with our commit; #5 and #6 of the base history land nothing; #8 is the merge", () => {
  const at = (/** @type {string} */ n) => mainCommitOf(gh, "alpha-co/alpha-app", "work", n, "hash");
  assert.deepEqual(["7", "8", "5", "6"].map(at), [OURS, MERGE, null, null]);
});
