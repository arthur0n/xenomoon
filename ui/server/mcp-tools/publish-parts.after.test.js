// The deploy check and the cleanup over fake runners: no gh, git or timers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { waitForRun as realWaitForRun } from "../cli/ci-run.js";
import { BRANCH, HEAD, OLD, ctxOf, fail, never, ok, parts } from "./publish-parts.fixture.js";

const CHECK = "issuekit deploy-check";
const RUNNING = `deploy-check ✗ deploy.yml on main (${HEAD.slice(0, 7)}): still running, not waited on — https://x/run/1`; // prettier-ignore
/** @param {unknown} v @param {unknown[]} seen */
const waitWith = (v, seen) => async (/** @type {unknown} */ q) => (seen.push(q), v);

test("deploy-check: a green run is ok, the verb runs once in the main checkout", async () => {
  const { p, f } = parts([[CHECK, ok("deploy-check ✓ deploy.yml on main (aaaaaaa): success — u")]]);
  assert.deepEqual(await p["deploy-check"].run(ctxOf()), { ok: true });
  assert.deepEqual(f.calls, ["issuekit deploy-check @/p"]);
});

const FAILED = `deploy-check ✗ deploy.yml on main (aaaaaaa): failed at "deploy / migrate" — https://x/run/1`; // prettier-ignore
/** The merge commit gh reads for pull request #7. @param {string} sha @returns {[string, import("./publish-parts.js").RunOut]} */
const LANDED = (sha) => ["gh pr view 7 --json mergeCommit", ok(JSON.stringify({ mergeCommit: { oid: sha } }))]; // prettier-ignore
const RED = { state: "failed", failedStep: "deploy / migrate", url: "https://x/run/1" };

test("deploy-check: a failed run of this issue's landing commit is repair naming the failed step", async () => {
  /** @type {unknown[]} */ const seen = [];
  const { p, f } = parts([[CHECK, fail(FAILED)], ["gh api repos/o/r/commits/aaaaaaa", ok(HEAD)], LANDED(HEAD)], { waitForRun: waitWith(RED, seen) }); // prettier-ignore
  const r = await p["deploy-check"].run(ctxOf({ repo: "o/r", pr: 7 }));
  assert.deepEqual(r, { repair: true, text: `The deploy run of ${HEAD.slice(0, 12)} failed at "deploy / migrate": https://x/run/1` }); // prettier-ignore
  assert.deepEqual(seen, [{ repo: "o/r", workflow: "deploy.yml", branch: "main", sha: HEAD }]);
  assert.ok(
    f.calls.every((c) => c.endsWith(" @/p")),
    f.calls.join("\n"),
  );
});

test("deploy-check: a failed run of another commit at the tip is blocked deploy-other-commit, not repair", async () => {
  const { p } = parts([[CHECK, fail(FAILED)], ["gh api", ok(HEAD)], LANDED(OLD)], { waitForRun: waitWith(RED, []) }); // prettier-ignore
  const r = await p["deploy-check"].run(ctxOf({ repo: "o/r", pr: 7 }));
  assert.equal(r.blocked, "deploy-other-commit");
  assert.match(r.text ?? "", /failed at "deploy \/ migrate".*not the commit #159 landed with \(bbbbbbbbbbbb\)/); // prettier-ignore
  const pushed = parts([[CHECK, fail(FAILED)], ["gh api", ok(HEAD)]], { waitForRun: waitWith(RED, []) }); // prettier-ignore
  const way = /** @type {const} */ ({ way: "push-to-main", main: "main", goLive: "ci" });
  assert.equal((await pushed.p["deploy-check"].run(ctxOf({ repo: "o/r", ways: way, treeHead: OLD }))).blocked, "deploy-other-commit"); // prettier-ignore
  assert.equal((await pushed.p["deploy-check"].run(ctxOf({ repo: "o/r", ways: way, treeHead: HEAD }))).repair, true); // prettier-ignore
});

test("deploy-check: a run already cancelled at the first check is blocked deploy-cancelled (the CI wait's rule)", async () => {
  const runs = JSON.stringify([{ databaseId: 1, headSha: HEAD, status: "completed", conclusion: "cancelled", url: "https://x/run/1" }]); // prettier-ignore
  const gh = (/** @type {string[]} */ args) => (args[1] === "list" ? runs : JSON.stringify({ jobs: [{ name: "deploy", conclusion: "cancelled" }] })); // prettier-ignore
  /** @type {typeof realWaitForRun} */
  const waitForRun = (q, l) => realWaitForRun(q, l, { gh, sleep: never });
  const { p } = parts([[CHECK, fail(`deploy-check ✗ deploy.yml on main (aaaaaaa): failed at "deploy" — https://x/run/1`)], ["gh api", ok(HEAD)], LANDED(HEAD)], { waitForRun }); // prettier-ignore
  assert.deepEqual(await p["deploy-check"].run(ctxOf({ repo: "o/r", pr: 7 })), { blocked: "deploy-cancelled", text: "the run was cancelled: https://x/run/1" }); // prettier-ignore
});

test("deploy-check: a run still going is waited on at that commit, then the verb runs again", async () => {
  /** @type {unknown[]} */ const seen = [];
  const { p, f } = parts(
    [[CHECK, [fail(RUNNING), ok("deploy-check ✓ deploy.yml on main: success")]], ["gh api repos/o/r/commits/aaaaaaa", ok(`${HEAD}\n`)]], // prettier-ignore
    { waitForRun: waitWith({ state: "success", url: "u" }, seen) },
  );
  assert.deepEqual(await p["deploy-check"].run(ctxOf({ repo: "o/r" })), { ok: true });
  assert.deepEqual(seen, [{ repo: "o/r", workflow: "deploy.yml", branch: "main", sha: HEAD }]);
  assert.deepEqual(f.calls, ["issuekit deploy-check @/p", "gh api repos/o/r/commits/aaaaaaa --jq .sha @/p", "issuekit deploy-check @/p"]); // prettier-ignore
});

test("deploy-check: after the wait, a failed run is repair and an undecided one is blocked deploy-<reason>", async () => {
  const noRun = `deploy-check ✗ deploy.yml on main: no run for the tip commit ${OLD}`;
  /** @type {unknown[]} */ const seen = [];
  const late = parts([[CHECK, fail(noRun)]], { waitForRun: waitWith({ state: "undecided", reason: "no-run", detail: "no run started within 90 s" }, seen) }); // prettier-ignore
  assert.deepEqual(await late.p["deploy-check"].run(ctxOf({ repo: "o/r" })), { blocked: "deploy-no-run", text: "no run started within 90 s" }); // prettier-ignore
  assert.deepEqual(seen, [{ repo: "o/r", workflow: "deploy.yml", branch: "main", sha: OLD }]);
  const red = parts([[CHECK, fail(RUNNING)], ["gh api", ok(HEAD)], LANDED(HEAD)], { waitForRun: waitWith({ state: "failed", failedStep: "build", url: "u" }, []) }); // prettier-ignore
  assert.deepEqual(await red.p["deploy-check"].run(ctxOf({ repo: "o/r", pr: 7 })), { repair: true, text: `The deploy run of ${HEAD.slice(0, 12)} failed at "build": u` }); // prettier-ignore
});

test("deploy-check: a refusal of the verb is blocked deploy-check-refused with its text", async () => {
  const r = await parts([[CHECK, fail("deploy-check needs --workflow <file.yml>")]]).p["deploy-check"].run(ctxOf()); // prettier-ignore
  assert.deepEqual(r, { blocked: "deploy-check-refused", text: "deploy-check needs --workflow <file.yml>" }); // prettier-ignore
});

test("deploy-check: a failed gh read while judging the run is blocked deploy-gh-error (retried), not the verb's refusal", async () => {
  const noRepo = parts([
    [CHECK, fail(RUNNING)],
    ["gh repo view", fail("HTTP 502: Bad Gateway")],
  ]);
  assert.deepEqual(await noRepo.p["deploy-check"].run(ctxOf()), { blocked: "deploy-gh-error", text: "HTTP 502: Bad Gateway" }); // prettier-ignore
  const noSha = parts([[CHECK, fail(RUNNING)], ["gh api repos/o/r/commits/aaaaaaa", fail("HTTP 502: Bad Gateway")]]); // prettier-ignore
  assert.deepEqual(await noSha.p["deploy-check"].run(ctxOf({ repo: "o/r" })), { blocked: "deploy-gh-error", text: "HTTP 502: Bad Gateway" }); // prettier-ignore
});

/** git answers of a clean main checkout after the cleanup. @returns {[string, import("./publish-parts.js").RunOut][]} */
const clean = () => [
  ["git branch --list", ok("")],
  ["git ls-remote", ok("")],
  ["git worktree list", ok("worktree /p\nHEAD x\nbranch refs/heads/main\n")],
  ["git rev-parse refs/heads/main", ok(HEAD)],
  ["git rev-parse refs/remotes/origin/main", ok(HEAD)],
];

test("cleanup: runs cleanup --apply in the main checkout and is judged by the result, not the exit code", async () => {
  const { p, f } = parts([["issuekit cleanup --apply", fail("kept: something")], ...clean()]);
  assert.deepEqual(await p.cleanup.run(ctxOf()), { ok: true });
  assert.equal(f.calls[0], "issuekit cleanup --apply @/p");
  assert.ok(f.calls.every((c) => c.endsWith(" @/p")));
});

test("cleanup: anything left is blocked cleanup-left with the list, even after exit 0", async () => {
  const tree = `worktree /p\nbranch refs/heads/main\n\nworktree /p-159\nbranch refs/heads/${BRANCH}\n`;
  const { p } = parts([
    ["issuekit cleanup --apply", ok("removed 0 local item(s).")],
    ["git branch --list", ok(`  ${BRANCH}`)],
    ["git ls-remote", ok(`${HEAD}\trefs/heads/${BRANCH}`)],
    ["git worktree list", ok(tree)],
    ["git rev-parse refs/heads/main", ok(OLD)],
    ["git rev-parse refs/remotes/origin/main", ok(HEAD)],
  ]);
  const r = await p.cleanup.run(ctxOf());
  assert.equal(r.blocked, "cleanup-left");
  for (const want of [
    `local branch ${BRANCH} is still there`,
    `branch ${BRANCH} is still on origin`,
    "worktree /p-159 is still there",
    "is not level with origin/main",
  ])
    // prettier-ignore
    assert.ok(r.text?.includes(want), want);
});

test("cleanup with no issue tree (worktree = main checkout, branch from the pull request): a branch still on origin is left", async () => {
  const { p, f } = parts([["issuekit cleanup --apply", ok("")], ["git ls-remote", ok(`${HEAD}\trefs/heads/${BRANCH}`)], ...clean()]); // prettier-ignore
  const r = await p.cleanup.run(ctxOf({ worktree: "/p" }));
  assert.equal(r.blocked, "cleanup-left");
  assert.match(r.text ?? "", new RegExp(`^Left after issuekit cleanup --apply:\n  • branch ${BRANCH} is still on origin$`)); // prettier-ignore
  assert.ok(f.calls.includes(`git ls-remote --heads origin refs/heads/${BRANCH} @/p`), f.calls.join("\n")); // prettier-ignore
});

test("cleanup: done is the same result check; on the develop way at merged the branch is kept", async () => {
  assert.equal(await parts(clean()).p.cleanup.done(ctxOf()), true);
  const develop = /** @type {const} */ ({ way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" }); // prettier-ignore
  const kept = parts([
    ["git rev-parse", ok(HEAD)],
    ["git", ok("left")],
  ]);
  assert.equal(await kept.p.cleanup.done(ctxOf({ ways: develop, howFar: "merged" })), true);
  assert.equal(await parts([["git rev-parse", ok(HEAD)], ["git", ok("left")]]).p.cleanup.done(ctxOf({ ways: develop, howFar: "merged-main" })), false); // prettier-ignore
});
