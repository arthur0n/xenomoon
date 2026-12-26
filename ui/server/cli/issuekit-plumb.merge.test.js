// `pr merge` asks the one merge decision (#105, #99; ui/lib/merge-decision.js) before it merges:
// the issue's "How far" AND a Codex PR review receipt for the PR's current head SHA. An allow
// merges pinned with `--match-head-commit <reviewed sha>`; a deny prints the STOP and sends no
// merge. gh is a fake on PATH that logs its argv; nothing reaches a real remote.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import { frameworkRepo } from "../../lib/framework-remote.js";
import { FRAMEWORK_DIR } from "./issuekit-framework.js";
import { keepHeadBranch, mergeMessageArgs, prMergeDecision } from "./issuekit-plumb.js";
import { citedIssues } from "./issuekit-push.js";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-merge-")));
const BIN = path.join(ROOT, "bin");
const LOG = path.join(ROOT, "gh.log");
const REPO = "acme-co/acme-api";
const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
/** The squash message argv (#161), as the fake gh logs it: subject `<title> (PR #7)`, `Refs` body. */
const MESSAGE = String.raw`--subject Add thing \(#5\) \(PR #7\) --body Refs #5`;
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
mkdirSync(BIN);
writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\necho "$*" >> "${LOG}"\ncase "$1 $2" in\n` +
    `  "pr view") printf '%s\\n' "$IK_PR" ;;\n` +
    `  "issue view") printf '{"title":"Add thing","body":"%s"}\\n' "$IK_BODY" ;;\n` +
    // #256: the label run-tests is off (gh's REST 404) unless IK_LABEL is set; no run-tests run.
    `  "api repos/"*"/labels/"*) [ -n "$IK_LABEL" ] && { echo '{}'; exit 0; }; echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;\n` + // prettier-ignore
    `  "run list") echo '[]' ;;\n` +
    `  "api repos/"*"/pulls/"*) ;;\n  *) echo '{}' ;;\nesac\n`, // #236: a PR with no base commits
);
chmodSync(path.join(BIN, "gh"), 0o755);

/** A receipt comment for `sha`. @param {string} sha @param {number} [p1] */
const receipt = (sha, p1 = 0) => ({
  body: formatReviewReceipt({ sha, verdict: p1 ? "fix" : "pass", counts: { p0: 0, p1, p2: 1, p3: 0 } }), // prettier-ignore
});
/** The PR the fake gh answers. @param {{ body: string }[]} comments @param {string} [base] @param {string} [head] @param {string} [branch] */
const pr = (comments, base = "main", head = HEAD, branch = "issue-7-fix") =>
  JSON.stringify({ title: "Add thing (#5)", body: "Refs #5", baseRefName: base, headRefName: branch, headRefOid: head, comments }); // prettier-ignore

/** A project with this way of working. @param {string} name @param {object} waysOfWorking */
function project(name, waysOfWorking) {
  const dir = path.join(ROOT, name);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  const github = { user: "acme-bot", commitEmail: "dev@example.invalid" };
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github, waysOfWorking })); // prettier-ignore
  return dir;
}
const MAIN = project("main", { way: "pr-into-main", main: "main", goLive: "none" });
const DEV = project("dev", { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" }); // prettier-ignore

/** Run `issuekit pr merge 7` in `cwd`; its exit code, output and the gh argv it logged.
 * @param {string} cwd @param {{ pr: string, body: string, repo?: string, label?: boolean }} fake @param {string[]} [extra] */
function merge(cwd, fake, extra = []) {
  rmSync(LOG, { force: true });
  const env = { ...process.env, PATH: `${BIN}${path.delimiter}${process.env.PATH}`, XENOMOON_GH_IDENTITY: "acme-bot", IK_PR: fake.pr, IK_BODY: fake.body, IK_LABEL: fake.label ? "1" : "" }; // prettier-ignore
  const r = spawnSync(process.execPath, [CLI, "pr", "merge", "7", "--repo", fake.repo ?? REPO, ...extra], { cwd, env, encoding: "utf8" }); // prettier-ignore
  return { status: r.status, out: r.stdout, err: r.stderr, gh: existsSync(LOG) ? readFileSync(LOG, "utf8") : "" }; // prettier-ignore
}
/** A refusal: exit 1, the STOP naming `reason`, and no merge sent. @param {ReturnType<typeof merge>} r @param {RegExp} reason */
function refused(r, reason) {
  assert.equal(r.status, 1, r.out);
  assert.match(r.err, /^STOP ✗ — 1 blocker\(s\); not merged:\n {2}• /);
  assert.match(r.err, reason);
  assert.doesNotMatch(r.gh, /^pr merge/m);
}

test("pr merge: How far allows and a passing receipt is on the head commit → merges pinned to that commit", () => {
  const r = merge(MAIN, { pr: pr([receipt(HEAD)]), body: "How far: merged" });
  assert.equal(r.status, 0, r.err);
  assert.match(r.gh, /^pr view 7 -R acme-co\/acme-api --json title,body,baseRefName,headRefName,headRefOid,comments$/m); // prettier-ignore
  assert.match(r.gh, new RegExp(`^pr merge 7 -R acme-co/acme-api --squash --delete-branch --match-head-commit ${HEAD} ${MESSAGE}$`, "m")); // prettier-ignore
  assert.match(r.out, /merged ✓ PR #7 \(squash, head branch issue-7-fix deleted\)/);
});

test("pr merge (plain, #256): a repo without the label run-tests (404) merges as before after one label read", () => {
  const r = merge(MAIN, { pr: pr([receipt(HEAD)]), body: "How far: merged" });
  assert.equal(r.status, 0, r.err);
  assert.match(r.gh, /^api repos\/acme-co\/acme-api\/labels\/run-tests$/m);
  assert.doesNotMatch(r.gh, /^run list/m);
  assert.match(r.gh, /^pr merge 7 /m);
});

test("pr merge (plain, #256): the label run-tests on and no run-tests run on the reviewed commit → refused, nothing merged", () => {
  const r = merge(MAIN, { pr: pr([receipt(HEAD)]), body: "How far: merged", label: true });
  assert.equal(r.status, 1, r.out);
  assert.match(r.err, /held tests ✗ PR #7 — NOT merged:/);
  assert.match(r.err, new RegExp(`no run-tests run on the reviewed commit ${HEAD}`));
  assert.match(r.err, /gh pr edit 7 --add-label run-tests/);
  assert.doesNotMatch(r.gh, /^pr merge/m);
});

test("pr merge: a head branch named main, develop or the project's develop name is kept: no --delete-branch, the message says kept", () => {
  const DEVX = project("devx", { way: "pr-into-develop", main: "main", develop: "dev", goLive: "none" }); // prettier-ignore
  const cases = [
    { cwd: DEV, branch: "develop", how: "How far: merged to main" },
    { cwd: MAIN, branch: "main", how: "How far: merged" },
    { cwd: DEVX, branch: "dev", how: "How far: merged to main" },
  ];
  for (const { cwd, branch, how } of cases) {
    const r = merge(cwd, { pr: pr([receipt(HEAD)], "main", HEAD, branch), body: how });
    assert.equal(r.status, 0, r.err);
    assert.match(r.gh, new RegExp(`^pr merge 7 -R acme-co/acme-api --squash --match-head-commit ${HEAD} ${MESSAGE}$`, "m")); // prettier-ignore
    assert.match(r.out, new RegExp(`merged ✓ PR #7 \\(squash, head branch ${branch} kept\\)`));
  }
});

test("keepHeadBranch: main, develop and the project's own names are kept; every other branch is deleted", () => {
  const ways = { way: "pr-into-develop", main: "trunk", develop: "dev", goLive: "none" };
  /** @type {[string, import("../../lib/ways-of-working.js").WaysOfWorking | null, boolean][]} */
  const table = [
    ["main", null, true],
    ["develop", null, true],
    ["issue-7-fix", null, false],
    ["dev", null, false],
    ["dev", /** @type {any} */ (ways), true],
    ["trunk", /** @type {any} */ (ways), true],
    ["main", /** @type {any} */ (ways), true],
    ["develop", /** @type {any} */ (ways), true],
    ["fix/7-thing", /** @type {any} */ (ways), false],
    ["", null, false],
  ];
  for (const [name, w, keep] of table) assert.equal(keepHeadBranch(name, w), keep, `${name}`);
});

test("pr merge: no receipt, a receipt of an older commit, or a P1 finding → refused, nothing merged", () => {
  refused(merge(MAIN, { pr: pr([]), body: "How far: merged" }), /No Codex PR review receipt/);
  refused(merge(MAIN, { pr: pr([receipt(OLD)]), body: "How far: merged" }), /for another commit, not the PR's head aaaaaaaaaaaa/); // prettier-ignore
  refused(merge(MAIN, { pr: pr([receipt(HEAD, 1)]), body: "How far: merged" }), /found P0 0 · P1 1\. The issue goes back to Fix/); // prettier-ignore
});

test("pr merge: How far short of the merge refuses even with a passing receipt; the reason names the issue", () => {
  const r = merge(MAIN, { pr: pr([receipt(HEAD)]), body: "How far: pull request opened" });
  refused(r, /• #5: The issue has "How far: pull request opened", which stops before this merge/);
});

test("pr merge, the develop → main pull request under pr-into-develop is move merge-main: merged refuses, merged to main merges", () => {
  const no = merge(DEV, { pr: pr([receipt(HEAD)]), body: "How far: merged" });
  refused(no, /#5: The issue has "How far: merged", which stops before this merge/);
  const yes = merge(DEV, { pr: pr([receipt(HEAD)]), body: "How far: merged to main" });
  assert.equal(yes.status, 0, yes.err);
  assert.match(yes.gh, new RegExp(`^pr merge 7 -R acme-co/acme-api --squash --delete-branch --match-head-commit ${HEAD} ${MESSAGE}$`, "m")); // prettier-ignore
  // A feature pull request into develop is a plain merge: merged is enough.
  const feature = merge(DEV, { pr: pr([receipt(HEAD)], "develop"), body: "How far: merged" });
  assert.equal(feature.status, 0, feature.err);
});

test("pr merge --expect-head: the head moved after the review (GitHub shows another commit with its own pass) → refused, nothing merged", () => {
  const r = merge(MAIN, { pr: pr([receipt(OLD), receipt(HEAD)]), body: "How far: merged" }, ["--expect-head", OLD]); // prettier-ignore
  refused(r, new RegExp(`expects head commit ${OLD}, but GitHub shows ${HEAD} for PR #7`));
});

test("pr merge --expect-head: the expected commit is the head with its passing receipt → merged pinned to that commit", () => {
  const r = merge(MAIN, { pr: pr([receipt(HEAD)]), body: "How far: merged" }, ["--expect-head", HEAD.toUpperCase()]); // prettier-ignore
  assert.equal(r.status, 0, r.err);
  assert.match(r.gh, new RegExp(`^pr merge 7 -R acme-co/acme-api --squash --delete-branch --match-head-commit ${HEAD} ${MESSAGE}$`, "m")); // prettier-ignore
});

test("pr merge --expect-head: the passing receipt is for another commit than the expected head → refused; a short sha is not the head", () => {
  refused(merge(MAIN, { pr: pr([receipt(OLD)]), body: "How far: merged" }, ["--expect-head", HEAD]), /for another commit, not the PR's head aaaaaaaaaaaa/); // prettier-ignore
  refused(merge(MAIN, { pr: pr([receipt(HEAD)]), body: "How far: merged" }, ["--expect-head", HEAD.slice(0, 12)]), /expects head commit aaaaaaaaaaaa, but GitHub shows/); // prettier-ignore
});

const FW = frameworkRepo(FRAMEWORK_DIR);
test(
  "pr merge of a framework PR: the issue is read on the framework repo and judged on the full stop list, not the project's route",
  { skip: FW ? false : "this checkout has no framework remote" },
  () => {
    const fw = /** @type {string} */ (FW);
    // Under push-to-main a merge is not on the project's route, so a project PR is refused there…
    const push = project("push", { way: "push-to-main", main: "main", goLive: "none" });
    refused(merge(push, { pr: pr([receipt(HEAD)]), body: "How far: merged" }), /stops before this merge/); // prettier-ignore
    // …while the framework PR, run from the same folder, follows its framework issue's How far.
    const r = merge(push, { pr: pr([receipt(HEAD)]), body: "How far: merged", repo: fw });
    assert.equal(r.status, 0, r.err);
    assert.ok(r.gh.includes(`issue view 5 -R ${fw} --json body`), r.gh);
    assert.ok(r.gh.includes(`pr merge 7 -R ${fw} --squash --delete-branch --match-head-commit ${HEAD}`), r.gh); // prettier-ignore
    // The same decision refuses a framework PR with no review.
    refused(merge(push, { pr: pr([]), body: "How far: merged", repo: fw }), /No Codex PR review receipt/); // prettier-ignore
  },
);

test("prMergeDecision: no cited issue and an unreadable issue deny; every issue must allow; the allow carries the head SHA", () => {
  const base = { headSha: HEAD, comments: [receipt(HEAD).body], ways: null, move: /** @type {const} */ ("merge") }; // prettier-ignore
  /** @param {string} num @param {import("./how-far.js").HowFar} howFar @param {boolean} [readable] */
  const issue = (num, howFar, readable = true) => ({ num, readable, howFar });
  const none = prMergeDecision({ ...base, issues: [] });
  assert.deepEqual([none.allow, none.allow ? "" : none.code], [false, "how-far"]);
  assert.match(none.reason, /^The issue has no "How far" line/);
  const unread = prMergeDecision({ ...base, issues: [issue("4", "merged", false)] });
  assert.match(unread.reason, /^#4: The issue's "How far" line cannot be read/);
  const second = prMergeDecision({ ...base, issues: [issue("1", "merged"), issue("2", "push")] });
  assert.match(second.reason, /^#2: The issue has "How far: push"/);
  assert.deepEqual(prMergeDecision({ ...base, issues: [issue("1", "merged"), issue("2", "live")] }), { allow: true, sha: HEAD, reason: "" }); // prettier-ignore
});

test("pr merge --method rebase: no message argv, the rebase call is unchanged", () => {
  const r = merge(MAIN, { pr: pr([receipt(HEAD)]), body: "How far: merged" }, ["--method", "rebase"]); // prettier-ignore
  assert.equal(r.status, 0, r.err);
  assert.match(r.gh, new RegExp(`^pr merge 7 -R acme-co/acme-api --rebase --delete-branch --match-head-commit ${HEAD}$`, "m")); // prettier-ignore
});

test("mergeMessageArgs: squash and merge get subject `<title> (PR #n)` and one Refs line, an empty body with no issue; rebase gets nothing", () => {
  const pr7 = { title: "Add thing (#5)", num: 7, issues: ["5", "9"], form: /** @type {const} */ ("hash") }; // prettier-ignore
  const args = ["--subject", "Add thing (#5) (PR #7)", "--body", "Refs #5, #9"];
  assert.deepEqual(mergeMessageArgs({ ...pr7, method: "squash" }), args);
  assert.deepEqual(mergeMessageArgs({ ...pr7, method: "merge" }), args);
  assert.deepEqual(mergeMessageArgs({ ...pr7, method: "rebase" }), []);
  const multi = mergeMessageArgs({
    ...pr7,
    method: "squash",
    title: "Add thing\n\none\ntwo\nthree",
  });
  assert.equal(multi[1], "Add thing (PR #7)");
  assert.deepEqual(mergeMessageArgs({ ...pr7, method: "rebase", issues: [] }), []);
  assert.deepEqual(mergeMessageArgs({ ...pr7, method: "squash", title: "Add thing", issues: [] }), ["--subject", "Add thing (PR #7)", "--body", ""]); // prettier-ignore
  assert.deepEqual(mergeMessageArgs({ ...pr7, method: "merge", title: "Add (issue 5)", issues: ["5"], form: "words" }), ["--subject", "Add (issue 5) (PR #7)", "--body", "Refs (issue 5)"]); // prettier-ignore
});

test("mergeMessageArgs: citedIssues of the built subject returns the issue numbers only, never the PR number", () => {
  const [, subject = ""] = mergeMessageArgs({ method: "squash", title: "Add thing (#5)", num: 7, issues: ["5"], form: "hash" }); // prettier-ignore
  assert.deepEqual(citedIssues([{ subject }]), ["5"]);
  const [, bare = ""] = mergeMessageArgs({ method: "squash", title: "Add thing", num: 7, issues: [], form: "hash" }); // prettier-ignore
  assert.deepEqual(citedIssues([{ subject: bare }]), []);
  const [, words = ""] = mergeMessageArgs({ method: "squash", title: "Add (issue 5)", num: 7, issues: ["5"], form: "words" }); // prettier-ignore
  assert.deepEqual(citedIssues([{ subject: words }], "words"), ["5"]);
});
