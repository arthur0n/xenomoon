// Issues in one repo, code in another (#140): every branch, pull-request and CI call goes to the
// code repo, every issue read to the issues repo. The fake gh answers issue 5 in BOTH repos with a
// different title and "How far" line, so the logged argv and the output show which one was read.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prCitedIssues } from "./issuekit-plumb.js";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import { git, promoteRepo } from "./base-repo.fixture.js";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-tworepos-")));
const BIN = path.join(ROOT, "bin");
const LOG = path.join(ROOT, "gh.log");
const CODE = "acme-co/acme-api";
const ISSUES = "acme-co/acme-issues";
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
mkdirSync(BIN);
/** The PR's head commit, with a passing Codex review receipt for it on the PR (#105). */
const HEAD = "a".repeat(40);
const RECEIPT = formatReviewReceipt({ sha: HEAD, verdict: "pass", counts: { p0: 0, p1: 0, p2: 0, p3: 0 } }); // prettier-ignore
const PR = (/** @type {string} */ title, /** @type {string} */ body) =>
  JSON.stringify({ title, body, baseRefName: "main", state: "OPEN", mergeable: "MERGEABLE", statusCheckRollup: [], headRefOid: HEAD, comments: [{ body: RECEIPT }] }); // prettier-ignore
const COMMITS = JSON.stringify({ total_commits: 1, commits: [{ commit: { message: "Add thing (issue 5)" } }] }); // prettier-ignore
writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\necho "$*" >> "${LOG}"\ncase "$*" in\n` +
    `  "issue view 5 -R ${ISSUES} "*) echo '{"title":"Tracker title","body":"How far: go live"}' ;;\n` +
    `  "issue view 5 -R ${CODE} "*) echo '{"title":"Code title","body":"How far: pull request opened"}' ;;\n` +
    `  "pr view 7 "*) printf '%s\\n' '${PR("Add thing (issue 5)", "Refs (issue 5) — deploy-gated")}' ;;\n` +
    `  "pr view 8 "*) printf '%s\\n' '${PR("Add thing (#5)", "Refs #5")}' ;;\n` +
    `  "api repos/"*"/git/ref/heads/"*) echo abcdef1234567 ;;\n` +
    `  "api repos/"*"/compare/main...develop") echo '${COMMITS}' ;;\n` +
    `  "api repos/"*"/compare/"*) echo 3 ;;\n` +
    `  "api repos/"*"/merges "*) echo '{"sha":"1234567890"}' ;;\n` +
    `  "api repos/"*"/commits/"*) echo 0123456789abcdef0123456789abcdef01234567 ;;\n` +
    `  "api repos/"*"/pulls/"*"/commits "*) ;;\n` + // #236: a PR with no base commits
    // #256: the label run-tests is absent (404) unless IK_LABEL says "on" or "broken".
    `  "api repos/"*"/labels/run-tests") case "$IK_LABEL" in on) echo '{}' ;; broken) echo 'gh: Bad credentials (HTTP 401)' >&2; exit 1 ;; *) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;; esac ;;\n` +
    `  "run list -R ${CODE} --commit "*) printf '%s\\n' "$IK_RUNS" ;;\n  "run view "*) printf '%s\\n' "$IK_VIEW" ;;\n` +
    `  "run list "*) echo '[{"databaseId":1,"headSha":"0123456789abcdef0123456789abcdef01234567","status":"completed","conclusion":"success","createdAt":"t","url":"https://example.invalid/run/1"}]' ;;\n` +
    `  "repo view "*) echo main ;;\n  "pr create "*) echo https://example.invalid/pull/7 ;;\n  *) echo '{}' ;;\nesac\n`,
);
chmodSync(path.join(BIN, "gh"), 0o755);

/** A project whose code repo is `.issuekit.json` `repo` and whose `github` block sets
 * `issuesRepo` (null: no issuesRepo). @param {string} name @param {string | null} issuesRepo
 * @param {string} [way] */
function project(name, issuesRepo, way = "pr-into-main") {
  const dir = path.join(ROOT, name);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(dir, ".issuekit.json"), JSON.stringify({ repo: CODE }));
  const github = { user: "acme-bot", commitEmail: "dev@example.invalid", ...(issuesRepo ? { issuesRepo } : {}) }; // prettier-ignore
  const waysOfWorking = { way, main: "main", goLive: "none", ...(way === "pr-into-develop" ? { develop: "develop" } : {}) }; // prettier-ignore
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github, waysOfWorking })); // prettier-ignore
  return dir;
}
const TWO = project("two", ISSUES);
const ONE = project("one", null);
const TWO_DEV = project("two-dev", ISSUES, "pr-into-develop");

/** Run issuekit in `cwd`; its exit code, output and the logged gh argv lines (auth calls dropped).
 * @param {string} cwd @param {string[]} args @param {Record<string, string>} [fake] env for the fake gh */
function issuekit(cwd, args, fake = {}) {
  rmSync(LOG, { force: true });
  const env = {
    ...process.env,
    PATH: `${BIN}${path.delimiter}${process.env.PATH}`,
    XENOMOON_GH_IDENTITY: "acme-bot",
    ...fake,
  };
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: "utf8" });
  const gh = (existsSync(LOG) ? readFileSync(LOG, "utf8") : "").split("\n").filter((l) => l && !l.startsWith("auth ")); // prettier-ignore
  return { status: r.status, out: r.stdout, err: r.stderr, gh };
}

test("branch <#>: the title comes from the issues repo, the ref is read and made in the code repo", () => {
  const r = issuekit(TWO, ["branch", "5"]);
  assert.equal(r.status, 0, r.err);
  assert.ok(r.gh.includes(`issue view 5 -R ${ISSUES} --json title`), r.gh.join("\n"));
  assert.ok(r.gh.includes(`api repos/${CODE}/git/ref/heads/main -q .object.sha`), r.gh.join("\n"));
  assert.ok(r.gh.includes(`api repos/${CODE}/git/refs -f ref=refs/heads/fix/5-tracker-title -f sha=abcdef1234567`), r.gh.join("\n")); // prettier-ignore
  assert.equal(r.gh.filter((l) => l.includes(ISSUES)).length, 1, "only the issue read names the issues repo"); // prettier-ignore
});

test("pr <#>: issue read from the issues repo; compare and pr create on the code repo, citing (issue N)", () => {
  const r = issuekit(TWO, ["pr", "5"]);
  assert.equal(r.status, 0, r.err);
  assert.ok(r.gh.includes(`issue view 5 -R ${ISSUES} --json title`), r.gh.join("\n"));
  assert.ok(r.gh.includes(`api repos/${CODE}/compare/main...fix/5-tracker-title -q .ahead_by`), r.gh.join("\n")); // prettier-ignore
  assert.ok(r.gh.includes(`pr create -R ${CODE} --base main --head fix/5-tracker-title --title Tracker title (issue 5) --body Refs (issue 5) — deploy-gated; do not auto-close the issue on merge.`), r.gh.join("\n")); // prettier-ignore
  assert.ok(!r.gh.some((l) => l.startsWith("pr create") && l.includes("#5")), "no #5 that GitHub would link in the code repo"); // prettier-ignore
});

test("pr <#>, no issuesRepo: one repo for everything and the (#N) / Refs #N text, as before", () => {
  const r = issuekit(ONE, ["pr", "5"]);
  assert.equal(r.status, 0, r.err);
  assert.ok(r.gh.includes(`issue view 5 -R ${CODE} --json title`), r.gh.join("\n"));
  assert.ok(r.gh.includes(`pr create -R ${CODE} --base main --head fix/5-code-title --title Code title (#5) --body Refs #5 — deploy-gated; do not auto-close the issue on merge.`), r.gh.join("\n")); // prettier-ignore
});

test("pr merge: PR read and merged in the code repo, the cited (issue 5) contract read from the issues repo", () => {
  const r = issuekit(TWO, ["pr", "merge", "7"]);
  assert.equal(r.status, 0, r.err);
  assert.ok(r.gh.includes(`pr view 7 -R ${CODE} --json title,body,baseRefName,headRefName,headRefOid,comments`), r.gh.join("\n")); // prettier-ignore
  assert.ok(r.gh.includes(`issue view 5 -R ${ISSUES} --json body`), r.gh.join("\n"));
  assert.ok(r.gh.includes(`pr merge 7 -R ${CODE} --squash --delete-branch --match-head-commit ${HEAD} --subject Add thing (issue 5) (PR #7) --body Refs (issue 5)`), r.gh.join("\n")); // prettier-ignore
  assert.match(r.out, /^next: move issue #5 on the board/m);
});

test("pr merge --when-green: the merge gate reads the PR in the code repo", () => {
  const r = issuekit(TWO, ["pr", "merge", "7", "--when-green"]);
  assert.equal(r.status, 0, r.err);
  assert.ok(r.gh.includes(`pr view 7 -R ${CODE} --json state,mergeable,mergeStateStatus,statusCheckRollup,headRefOid,baseRefName`), r.gh.join("\n")); // prettier-ignore
  assert.ok(r.gh.includes(`api repos/${CODE}/labels/run-tests`), r.gh.join("\n"));
  assert.ok(!r.gh.some((l) => l.startsWith("run view")), "no label: no run is read, as today");
});

const HELD_RUNS = JSON.stringify([{ databaseId: 41, displayTitle: "run-tests", name: "ci", status: "completed" }]); // prettier-ignore
/** A run view whose jobs ended so. @param {...string} conclusions */
const heldView = (...conclusions) => JSON.stringify({ status: "completed", jobs: conclusions.map((conclusion) => ({ status: "completed", conclusion })) }); // prettier-ignore

test("pr merge --when-green, label run-tests on: a run on the reviewed commit with a job that really succeeded → merged", () => {
  const r = issuekit(TWO, ["pr", "merge", "7", "--when-green"], { IK_LABEL: "on", IK_RUNS: HELD_RUNS, IK_VIEW: heldView("success") }); // prettier-ignore
  assert.equal(r.status, 0, r.err);
  assert.ok(r.gh.includes(`run list -R ${CODE} --commit ${HEAD} --event pull_request -L 100 --json databaseId,displayTitle,status`), r.gh.join("\n")); // prettier-ignore
  assert.ok(
    r.gh.some((l) => l.startsWith(`pr merge 7 -R ${CODE}`)),
    r.gh.join("\n"),
  );
});

test("pr merge --when-green, label run-tests on: only a skipped job, or the label unreadable → refused, naming the label command", () => {
  const cases = [
    { IK_LABEL: "on", IK_RUNS: HELD_RUNS, IK_VIEW: heldView("skipped") },
    { IK_LABEL: "broken", IK_RUNS: "[]", IK_VIEW: "{}" },
  ];
  for (const fake of cases) {
    const r = issuekit(TWO, ["pr", "merge", "7", "--when-green"], fake);
    assert.equal(r.status, 1, r.out);
    assert.match(r.err, /^not green ✗ PR #7 — NOT merged:/);
    assert.match(r.err, /`gh pr edit 7 --add-label run-tests`/);
    assert.ok(!r.gh.some((l) => l.startsWith("pr merge")), r.gh.join("\n"));
  }
});

test("pr merge, a PR citing plain #5 in a two-repo project: #5 is the code repo's, no issue is read, so no How far allows the merge", () => {
  const r = issuekit(TWO, ["pr", "merge", "8"]);
  assert.equal(r.status, 1, r.out);
  assert.ok(!r.gh.some((l) => l.startsWith("issue view")), r.gh.join("\n"));
  assert.ok(!r.gh.some((l) => l.startsWith("pr merge")), r.gh.join("\n"));
  assert.match(r.err, /^ {2}• The issue has no "How far" line, which stops before this merge/m);
});

test("promote: the merge in the code repo, the (issue 5) contract from the issues repo", () => {
  // promote reads the commits locally from a fresh fetch (#236) and merges the develop it checked.
  const head = git(promoteRepo(TWO_DEV, ["Add thing (issue 5)"], CODE), ["rev-parse", "develop"]);
  const r = issuekit(TWO_DEV, ["promote"]);
  assert.equal(r.status, 0, r.err);
  assert.ok(r.gh.includes(`issue view 5 -R ${ISSUES} --json body`), r.gh.join("\n"));
  assert.ok(r.gh.includes(`api repos/${CODE}/merges -f base=main -f head=${head}`), r.gh.join("\n")); // prettier-ignore
});

test("pr update, pr retarget and deploy-check: the code repo only, the issues repo never named", () => {
  /** @type {[string[], string][]} */
  const cases = [
    [["pr", "update", "7"], `pr update-branch 7 -R ${CODE}`],
    [["pr", "retarget", "7", "--base", "main"], `pr edit 7 -R ${CODE} --base main`],
    [["deploy-check", "--workflow", "deploy.yml", "--branch", "main"], `run list -R ${CODE} --workflow=deploy.yml --branch=main --commit=0123456789abcdef0123456789abcdef01234567 --limit 20 --json databaseId,headSha,status,conclusion,createdAt,url`], // prettier-ignore
  ];
  for (const [args, line] of cases) {
    const r = issuekit(TWO, args);
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.err}`);
    assert.ok(r.gh.includes(line), `${args.join(" ")}:\n${r.gh.join("\n")}`);
    assert.ok(!r.gh.some((l) => l.includes(ISSUES)), `${args.join(" ")}: issues repo named`);
  }
});

test("prCitedIssues, words form: (issue N) in the title and Refs (issue N) in the body; a plain #N is not read", () => {
  assert.deepEqual(prCitedIssues("Add thing (issue 5)", "Refs (issue 6), (issue 7) and (issue 8). See #9", "words"), ["5", "6", "7", "8"]); // prettier-ignore
  assert.deepEqual(prCitedIssues("Add thing (#5)", "Refs #6", "words"), []);
  assert.deepEqual(
    prCitedIssues("Add thing (issue 5)", "Refs (issue 6)"),
    [],
    "hash form reads neither",
  );
});
