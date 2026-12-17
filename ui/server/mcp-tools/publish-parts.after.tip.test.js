// The deploy check of a project with no recorded way of working (#201): the tip check
// (`issuekit deploy-check`, publish-parts.after.tip.js) with its one wait, over fake runners.
import { test } from "node:test";
import assert from "node:assert/strict";
import { waitForRun as realWaitForRun } from "../cli/ci-run.js";
import { chainFor, runChain } from "../features/tasks/publish-chain.js";
import { makeParts } from "./publish-parts.js";
import { stopRoute } from "../../lib/stop-points.js";
import { HEAD, OLD, ctxOf, fail, fakeRun, never, ok, parts } from "./publish-parts.fixture.js";

const CHECK = "issuekit deploy-check";
const RUNNING = `deploy-check ✗ deploy.yml on main (${HEAD.slice(0, 7)}): still running, not waited on — https://x/run/1`; // prettier-ignore
/** @param {unknown} v @param {unknown[]} seen */
const waitWith = (v, seen) => async (/** @type {unknown} */ q) => (seen.push(q), v);

test("with no recorded way, the chain at the route's last point runs the tip check: issuekit deploy-check without a number, one wait", async () => {
  /** @type {unknown[]} */ const seen = [];
  const f = fakeRun([[CHECK, [fail(RUNNING), fail(RUNNING), ok("deploy-check ✓ deploy.yml on main: success")]], ["gh api repos/o/r/commits/aaaaaaa", ok(HEAD)]]); // prettier-ignore
  const made = makeParts(/** @type {import("./publish-parts.js").PartDeps} */ (/** @type {unknown} */ ({ run: f.run, review: never, waitForRunId: never, waitForRun: waitWith({ state: "success", url: "u" }, seen) }))); // prettier-ignore
  const names = chainFor(null, stopRoute(null).at(-1)).filter((n) => n === "deploy-check");
  const chain = /** @type {import("../features/tasks/publish-chain.js").ChainPart[]} */ (names.map((n) => made[n])); // prettier-ignore
  const r = await runChain(chain, /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (ctxOf({ repo: "o/r" })))); // prettier-ignore
  assert.deepEqual(r.steps, [{ name: "deploy-check", outcome: "done" }]);
  // done asks the tip check once, the run asks it, waits once on the run, asks again
  assert.deepEqual(f.calls, ["issuekit deploy-check @/p", "issuekit deploy-check @/p", "gh api repos/o/r/commits/aaaaaaa --jq .sha @/p", "issuekit deploy-check @/p"]); // prettier-ignore
  assert.deepEqual(seen, [{ repo: "o/r", workflow: "deploy.yml", branch: "main", sha: HEAD }]);
});

test("deploy-check, no recorded way: a green run is ok, the verb runs once in the main checkout", async () => {
  const { p, f } = parts([[CHECK, ok("deploy-check ✓ deploy.yml on main (aaaaaaa): success — u")]]);
  assert.deepEqual(await p["deploy-check"].run(ctxOf()), { ok: true });
  assert.deepEqual(f.calls, ["issuekit deploy-check @/p"]);
});

const FAILED = `deploy-check ✗ deploy.yml on main (aaaaaaa): failed at "deploy / migrate" — https://x/run/1`; // prettier-ignore
/** The merge commit gh reads for pull request #7. @param {string} sha @returns {[string, import("./publish-parts.js").RunOut]} */
const LANDED = (sha) => ["gh pr view 7 --json mergeCommit", ok(JSON.stringify({ mergeCommit: { oid: sha } }))]; // prettier-ignore
const RED = { state: "failed", failedStep: "deploy / migrate", url: "https://x/run/1" };

test("deploy-check, no recorded way: a failed run of this issue's landing commit is repair naming the failed step", async () => {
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

test("deploy-check, no recorded way: a failed run of another commit at the tip is blocked deploy-other-commit, not repair", async () => {
  const { p } = parts([[CHECK, fail(FAILED)], ["gh api", ok(HEAD)], LANDED(OLD)], { waitForRun: waitWith(RED, []) }); // prettier-ignore
  const r = await p["deploy-check"].run(ctxOf({ repo: "o/r", pr: 7 }));
  assert.equal(r.blocked, "deploy-other-commit");
  assert.match(r.text ?? "", /failed at "deploy \/ migrate".*not the commit #159 landed with \(bbbbbbbbbbbb\)/); // prettier-ignore
});

test("deploy-check, no recorded way: a run already cancelled at the first check is blocked deploy-cancelled (the CI wait's rule)", async () => {
  const runs = JSON.stringify([{ databaseId: 1, headSha: HEAD, status: "completed", conclusion: "cancelled", url: "https://x/run/1" }]); // prettier-ignore
  const gh = (/** @type {string[]} */ args) => (args[1] === "list" ? runs : JSON.stringify({ jobs: [{ name: "deploy", conclusion: "cancelled" }] })); // prettier-ignore
  /** @type {typeof realWaitForRun} */
  const waitForRun = (q, l) => realWaitForRun(q, l, { gh, sleep: never });
  const { p } = parts([[CHECK, fail(`deploy-check ✗ deploy.yml on main (aaaaaaa): failed at "deploy" — https://x/run/1`)], ["gh api", ok(HEAD)], LANDED(HEAD)], { waitForRun }); // prettier-ignore
  assert.deepEqual(await p["deploy-check"].run(ctxOf({ repo: "o/r", pr: 7 })), { blocked: "deploy-cancelled", text: "the run was cancelled: https://x/run/1" }); // prettier-ignore
});

test("deploy-check, no recorded way: a run still going is waited on at that commit, then the verb runs again", async () => {
  /** @type {unknown[]} */ const seen = [];
  const { p, f } = parts(
    [[CHECK, [fail(RUNNING), ok("deploy-check ✓ deploy.yml on main: success")]], ["gh api repos/o/r/commits/aaaaaaa", ok(`${HEAD}\n`)]], // prettier-ignore
    { waitForRun: waitWith({ state: "success", url: "u" }, seen) },
  );
  assert.deepEqual(await p["deploy-check"].run(ctxOf({ repo: "o/r" })), { ok: true });
  assert.deepEqual(seen, [{ repo: "o/r", workflow: "deploy.yml", branch: "main", sha: HEAD }]);
  assert.deepEqual(f.calls, ["issuekit deploy-check @/p", "gh api repos/o/r/commits/aaaaaaa --jq .sha @/p", "issuekit deploy-check @/p"]); // prettier-ignore
});

test("deploy-check, no recorded way: after the wait, a failed run is repair and an undecided one is blocked deploy-<reason>", async () => {
  const noRun = `deploy-check ✗ deploy.yml on main: no run for the tip commit ${OLD}`;
  /** @type {unknown[]} */ const seen = [];
  const late = parts([[CHECK, fail(noRun)]], { waitForRun: waitWith({ state: "undecided", reason: "no-run", detail: "no run started within 90 s" }, seen) }); // prettier-ignore
  assert.deepEqual(await late.p["deploy-check"].run(ctxOf({ repo: "o/r" })), { blocked: "deploy-no-run", text: "no run started within 90 s" }); // prettier-ignore
  assert.deepEqual(seen, [{ repo: "o/r", workflow: "deploy.yml", branch: "main", sha: OLD }]);
  const red = parts([[CHECK, fail(RUNNING)], ["gh api", ok(HEAD)], LANDED(HEAD)], { waitForRun: waitWith({ state: "failed", failedStep: "build", url: "u" }, []) }); // prettier-ignore
  assert.deepEqual(await red.p["deploy-check"].run(ctxOf({ repo: "o/r", pr: 7 })), { repair: true, text: `The deploy run of ${HEAD.slice(0, 12)} failed at "build": u` }); // prettier-ignore
});

test("deploy-check, no recorded way: a refusal of the verb is blocked deploy-check-refused with its text", async () => {
  const r = await parts([[CHECK, fail("deploy-check needs --workflow <file.yml>")]]).p["deploy-check"].run(ctxOf()); // prettier-ignore
  assert.deepEqual(r, { blocked: "deploy-check-refused", text: "deploy-check needs --workflow <file.yml>" }); // prettier-ignore
});

test("deploy-check, no recorded way: a failed gh read while judging the run is blocked deploy-gh-error (retried), not the verb's refusal", async () => {
  const noRepo = parts([
    [CHECK, fail(RUNNING)],
    ["gh repo view", fail("HTTP 502: Bad Gateway")],
  ]);
  assert.deepEqual(await noRepo.p["deploy-check"].run(ctxOf()), { blocked: "deploy-gh-error", text: "HTTP 502: Bad Gateway" }); // prettier-ignore
  const noSha = parts([[CHECK, fail(RUNNING)], ["gh api repos/o/r/commits/aaaaaaa", fail("HTTP 502: Bad Gateway")]]); // prettier-ignore
  assert.deepEqual(await noSha.p["deploy-check"].run(ctxOf({ repo: "o/r" })), { blocked: "deploy-gh-error", text: "HTTP 502: Bad Gateway" }); // prettier-ignore
});

test("deploy-check, no recorded way: done is the tip check's exit, never the per-issue verb", async () => {
  const { p, f } = parts([[CHECK, ok("deploy-check ✓ deploy.yml on main (aaaaaaa): success — u")]]);
  assert.equal(await p["deploy-check"].done(ctxOf()), true);
  assert.deepEqual(f.calls, ["issuekit deploy-check @/p"]);
});
