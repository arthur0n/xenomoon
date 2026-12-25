// Codex kind "pr-review" on a pull request that brings a base repo update (#236): Codex is given
// our side only (the merge's remerge diff, the files both sides changed, our commits), never the
// base repo's own commits; a pull request with no update keeps its whole diff. A real temporary
// git repository (alpha-app) holds the history; gh is a fake.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { prReviewPrompt, prReviewStart } from "./codex-tool.pr-review.js";
import { withBaseMark } from "../cli/base-repo.js";

const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "codex-pr-update-")));
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Dev",
  GIT_AUTHOR_EMAIL: "dev@example.invalid",
  GIT_COMMITTER_NAME: "Dev",
  GIT_COMMITTER_EMAIL: "dev@example.invalid",
});

/** @param {string[]} args */
function git(args) {
  const r = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
/** @param {string} file @param {string} body @param {string} msg */
function commit(file, body, msg) {
  writeFileSync(path.join(ROOT, file), body);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", msg]);
  return git(["rev-parse", "HEAD"]);
}

// main: start; the base repo (alpha-site's history, branch `site`): its own commit; the issue's
// branch: our commit, then the update merge `issuekit commit` makes (the Base-commit mark).
git(["init", "-q", "-b", "main"]);
const START = commit("app.js", "v1\n", "feat: start (#900)");
git(["checkout", "-q", "-b", "site"]);
const SITE = commit("site.txt", "base only\n", "feat: theirs (#901)");
git(["checkout", "-q", "-b", "fix/236", "main"]);
const OURS = commit("ours.txt", "ours\n", "feat: ours (#236)");
git(["merge", "-q", "--no-ff", "-m", withBaseMark("chore: take the base repo update (#236)", SITE), SITE]); // prettier-ignore
const MERGE = git(["rev-parse", "HEAD"]);

/** The pin of a pull request from `base` to `head`, read through a fake gh. @param {string} head
 * @param {string} base @returns {import("./codex-tool.pr-review.js").PrPin} */
function pin(head, base) {
  const gh = () => ({ code: 0, stdout: JSON.stringify({ number: 7, headRefOid: head, baseRefOid: base }), stderr: "" }); // prettier-ignore
  const p = prReviewStart("pr-review", { issue: 236 }, gh, ROOT);
  assert.ok(p && typeof p === "object" && "pr" in p, JSON.stringify(p));
  return p;
}

test("a pull request that brings a base repo update: Codex is given our side only, not the base repo's commits", () => {
  const p = pin(MERGE, START);
  assert.deepEqual(p.update, [{ sha: MERGE, first: OURS, base: SITE }]);
  const prompt = prReviewPrompt(p);
  assert.ok(prompt.includes(`\`git show --remerge-diff ${MERGE}\``), prompt);
  assert.ok(prompt.includes(`\`git diff --name-only $(git merge-base ${OURS} ${SITE}) ${OURS}\``)); // prettier-ignore
  assert.ok(prompt.includes(`\`git diff --name-only $(git merge-base ${OURS} ${SITE}) ${SITE}\``)); // prettier-ignore
  assert.ok(prompt.includes(`\`git log -p --no-merges ${MERGE} ^${START} ^${SITE}\``));
  assert.ok(prompt.includes(`the base repo's own commits (reachable from ${SITE}) are not reviewed`)); // prettier-ignore
  assert.doesNotMatch(prompt, /the pull request's diff, `git diff /, "not the whole diff");
});

test("an ordinary merge of ours in an update pull request: its own edit is in the scope", () => {
  git(["checkout", "-q", "-b", "side", OURS]);
  commit("side.txt", "side\n", "feat: side");
  git(["checkout", "-q", "fix/236"]);
  git(["merge", "-q", "--no-ff", "--no-commit", "side"]);
  const HEAD = commit("evil.txt", "own edit\n", "merge: side");
  const prompt = prReviewPrompt(pin(HEAD, START));
  const cmd = /`git (log --merges --remerge-diff -p [^`]+)`/.exec(prompt)?.[1];
  assert.ok(cmd, prompt);
  // The command the scope names shows the merge's own edit, and nothing of the base repo.
  const shown = git(cmd.split(" "));
  assert.match(shown, /^\+own edit$/m);
  assert.doesNotMatch(shown, /base only/);
});

test("a pull request with no base repo update keeps the whole diff, as before", () => {
  const p = pin(OURS, START);
  assert.equal(p.update, undefined);
  const prompt = prReviewPrompt(p);
  assert.ok(prompt.includes(`the pull request's diff, \`git diff ${START}...${OURS}\`, judged at the head commit ${OURS}`)); // prettier-ignore
  assert.doesNotMatch(prompt, /base repo|remerge/);
});
