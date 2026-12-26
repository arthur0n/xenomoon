// #236 slice 4: a pull request that brings base repo commits (an update merge, base-repo.js) goes
// in only as a real merge, also when the project's mergeMethod is squash. GitHub's repo setting and
// branch rules are read first: a rule against a merge commit, or one that cannot be read, stops it
// and names the rule. After the merge the landed commit must have two parents, else no issue moves.
// A pull request with no base commits squashes as before and reads no rules. gh is a fake on PATH
// that logs its argv; nothing reaches a real remote.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import { withBaseMark } from "./base-repo.js";

const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));
const ROOT = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-real-merge-")));
const BIN = path.join(ROOT, "bin");
const LOG = path.join(ROOT, "gh.log");
const REPO = "alpha-co/alpha-app";
const HEAD = "a".repeat(40);
const FIRST = "f".repeat(40);
const BASE = "b".repeat(40);
const LANDED = "c".repeat(40);
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});
mkdirSync(BIN);
const api = `api repos/${REPO}`;
writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\necho "$*" >> "${LOG}"\ncase "$*" in\n` +
    `  "pr view 7 -R ${REPO} --json mergeCommit"*) echo "$IK_LANDED" ;;\n` +
    `  "pr view"*) printf '%s\\n' "$IK_PR" ;;\n` +
    `  "issue view"*) echo '{"body":"How far: merged"}' ;;\n` +
    `  "${api}/pulls/7/commits"*) printf '%s\\n' "$IK_COMMITS" ;;\n` +
    `  "${api}/rules/branches/"*) [ "$IK_RULES" = FAIL ] && { echo 'gh: Resource not accessible (HTTP 403)' >&2; exit 1; }; printf '%s\\n' "$IK_RULES" ;;\n` + // prettier-ignore
    `  "${api}/branches/"*) [ -z "$IK_PROT" ] && { echo 'gh: Branch not protected (HTTP 404)' >&2; exit 1; }; printf '%s\\n' "$IK_PROT" ;;\n` + // prettier-ignore
    `  "${api}/commits/"*) printf '%s\\n' "$IK_PARENTS" ;;\n` +
    `  "${api}/compare/"*) echo ahead ;;\n` +
    `  "${api}/labels/run-tests") echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;\n` + // #256: tests not held
    `  "${api}") printf '%s\\n' "$IK_REPO" ;;\n` +
    `  "pr merge"*) ;;\n  *) echo '{}' ;;\nesac\n`,
);
chmodSync(path.join(BIN, "gh"), 0o755);

// The project: PRs into main, and the project's merge method is squash.
const APP = path.join(ROOT, "alpha-app");
mkdirSync(path.join(APP, ".xenomoon"), { recursive: true });
const ways = { way: "pr-into-main", main: "main", goLive: "none" };
writeFileSync(path.join(APP, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "alpha-bot", commitEmail: "dev@example.invalid" }, waysOfWorking: ways })); // prettier-ignore
writeFileSync(path.join(APP, ".issuekit.json"), JSON.stringify({ mergeMethod: "squash" }));

const receipt = formatReviewReceipt({ sha: HEAD, verdict: "pass", counts: { p0: 0, p1: 0, p2: 0, p3: 0 } }); // prettier-ignore
const PR = JSON.stringify({ title: "Take the update (#5)", body: "Refs #5", baseRefName: "main", headRefName: "issue-5-update", headRefOid: HEAD, comments: [{ body: receipt }] }); // prettier-ignore
const ours = JSON.stringify({ sha: FIRST, parents: ["e".repeat(40)], message: "feat: ours (#5)" });
const update = JSON.stringify({ sha: HEAD, parents: [FIRST, BASE], message: withBaseMark("chore: take the update (#5)", BASE) }); // prettier-ignore
/** A rule line as `--jq '.[] | tojson'` prints it. @param {string} type @param {object} [parameters] */
const rule = (type, parameters) => JSON.stringify({ type, ...(parameters ? { parameters } : {}) });

/** The fake's answers for an update PR that may land; `over` changes some. */
const UPDATE = { IK_PR: PR, IK_COMMITS: `${ours}\n${update}`, IK_REPO: '{"allow_merge_commit":true}', IK_RULES: "", IK_PROT: "", IK_LANDED: LANDED, IK_PARENTS: JSON.stringify([FIRST, HEAD]) }; // prettier-ignore

/** Run `issuekit pr merge 7` with the fake's answers. @param {Record<string, string>} fake @param {string[]} [extra] */
function merge(fake, extra = []) {
  rmSync(LOG, { force: true });
  const env = { ...process.env, ...fake, PATH: `${BIN}${path.delimiter}${process.env.PATH}`, XENOMOON_GH_IDENTITY: "alpha-bot" }; // prettier-ignore
  const r = spawnSync(process.execPath, [CLI, "pr", "merge", "7", "--repo", REPO, ...extra], { cwd: APP, env, encoding: "utf8" }); // prettier-ignore
  return { status: r.status, out: r.stdout, err: r.stderr, gh: existsSync(LOG) ? readFileSync(LOG, "utf8") : "" }; // prettier-ignore
}
/** Refused before the merge: exit 1, the STOP naming `reason`, no merge call. @param {ReturnType<typeof merge>} r @param {RegExp} reason */
function refused(r, reason) {
  assert.equal(r.status, 1, r.out);
  assert.match(r.err, /^STOP ✗ — 1 blocker\(s\); not merged:/);
  assert.match(r.err, reason);
  assert.doesNotMatch(r.gh, /^pr merge/m);
}

test("an update PR under mergeMethod squash is merged with --merge; the landed two-parent commit lets the issue move", () => {
  const r = merge(UPDATE);
  assert.equal(r.status, 0, r.err);
  assert.match(r.gh, new RegExp(`^pr merge 7 -R ${REPO} --merge --delete-branch --match-head-commit ${HEAD} `, "m")); // prettier-ignore
  assert.match(r.gh, new RegExp(`^api repos/${REPO}/compare/${BASE}\\.\\.\\.${LANDED} `, "m"));
  assert.match(r.out, /merged ✓ PR #7 \(merge,/);
  assert.match(r.out, /next: move issue #5 on the board/);
});

test("an update PR: --method squash or rebase is refused, nothing merged", () => {
  refused(merge(UPDATE, ["--method", "squash"]), /brings base repo commits \(an update\), which go in only as a real merge: --method squash is refused/); // prettier-ignore
  refused(merge(UPDATE, ["--method", "rebase"]), /--method rebase is refused/);
});

test("an update PR: a repo or branch rule against a merge commit stops it and names the rule", () => {
  const cases = [
    [
      { IK_REPO: '{"allow_merge_commit":false}' },
      /allow_merge_commit of alpha-co\/alpha-app is false/,
    ],
    [{ IK_RULES: rule("merge_queue", { merge_method: "SQUASH" }) }, /merge queue whose merge method is SQUASH, not MERGE/], // prettier-ignore
    [{ IK_RULES: rule("pull_request", { allowed_merge_methods: ["squash", "rebase"] }) }, /allows only the merge methods squash, rebase, not merge/], // prettier-ignore
    [{ IK_RULES: rule("required_linear_history") }, /the branch rule required_linear_history on main requires a linear history/], // prettier-ignore
    [{ IK_PROT: '{"required_linear_history":{"enabled":true}}' }, /the branch protection of main requires a linear history/], // prettier-ignore
  ];
  for (const [over, reason] of /** @type {[Record<string, string>, RegExp][]} */ (cases))
    refused(merge({ ...UPDATE, ...over }), reason);
  // A merge queue that merges, and rules that allow merge, let it through.
  const ok = merge({ ...UPDATE, IK_RULES: `${rule("merge_queue", { merge_method: "MERGE" })}\n${rule("pull_request", { allowed_merge_methods: ["merge"] })}` }); // prettier-ignore
  assert.equal(ok.status, 0, ok.err);
});

test("an update PR: rules that cannot be read stop it, named", () => {
  refused(merge({ ...UPDATE, IK_RULES: "FAIL" }), /the branch rules of main .* cannot be read \(gh: Resource not accessible/); // prettier-ignore
  refused(merge({ ...UPDATE, IK_REPO: "{}" }), /allow_merge_commit of alpha-co\/alpha-app cannot be read/); // prettier-ignore
  refused(merge({ ...UPDATE, IK_COMMITS: "{}" }), /the commits of PR #7 cannot be read/);
});

test("an update PR that landed as one parent: says so, exits 1, no issue moves", () => {
  const r = merge({ ...UPDATE, IK_PARENTS: JSON.stringify([FIRST]) });
  assert.equal(r.status, 1, r.out);
  assert.match(r.gh, /^pr merge 7 /m);
  assert.match(r.err, /was merged, but the update did not land as a real merge; no issue moves/);
  assert.match(r.err, /has 1 parent\(s\), not two/);
  assert.doesNotMatch(r.out, /next: move issue/);
});

test("a PR with no base commits still squashes and reads no rules", () => {
  const r = merge({ ...UPDATE, IK_COMMITS: ours, IK_RULES: "FAIL", IK_REPO: "{}" });
  assert.equal(r.status, 0, r.err);
  assert.match(r.gh, new RegExp(`^pr merge 7 -R ${REPO} --squash --delete-branch `, "m"));
  assert.doesNotMatch(r.gh, /rules\/branches|\/protection|^api repos\/alpha-co\/alpha-app$|mergeCommit/m); // prettier-ignore
});
