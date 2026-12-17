// The deploy check and the cleanup over fake runners: no gh, git or timers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { issueDeployLine } from "../cli/issuekit-plumb.deploy.js";
import { io } from "./publish-parts.io.js";
import { DISPATCH_API_VERSION, deployCheckPart } from "./publish-parts.after.js";
import {
  BRANCH,
  HEAD,
  OLD,
  ctxOf,
  fail,
  fakeRun,
  never,
  ok,
  parts,
} from "./publish-parts.fixture.js";

const CHECK = "issuekit deploy-check 159";
const RUN = "https://github.com/o/r/actions/runs/5";
const LIVE = ctxOf({ repo: "o/r", howFar: "live", ways: { way: "pr-into-main", main: "main", goLive: "ci" } }); // prettier-ignore
/** deploy-check <issue#>'s own lines (issuekit-plumb.deploy.js), as the verb prints them.
 * @param {import("../cli/deployed.js").IssueDeployVerdict | null} v @param {string} [landing] */
const line = (v, landing = HEAD) => {
  const l = issueDeployLine("159", "deploy.yml", "main", v, landing);
  return l.ok ? ok(l.line) : fail(l.line);
};
const DEPLOYED = line({ state: "deployed", sha: HEAD, url: RUN });
const RUNNING = line({ state: "waiting", url: RUN });
const IDLE = line({ state: "waiting" });
const DISPATCH = `gh api -X POST repos/o/r/actions/workflows/deploy.yml/dispatches -H X-GitHub-Api-Version: ${DISPATCH_API_VERSION} -f ref=main`; // prettier-ignore
const STARTED = ok(JSON.stringify({ workflow_run_id: 77, run_url: "https://api.github.com/repos/o/r/actions/runs/77", html_url: "https://github.com/o/r/actions/runs/77" })); // prettier-ignore

/** The deploy part over a fake runner; `waitForRunId` records what it waited on.
 * @param {[string, import("./publish-parts.io.js").RunOut | import("./publish-parts.io.js").RunOut[]][]} rules
 * @param {Partial<import("./publish-parts.after.js").DeployDeps>} [d] @param {unknown} [waited] */
function deploy(rules, d = {}, waited = { state: "success", url: RUN }) {
  const f = fakeRun(rules);
  /** @type {unknown[]} */ const seen = [];
  /** @type {NonNullable<import("./publish-parts.after.js").DeployDeps["waitForRunId"]>} */
  const waitForRunId = async (q) => (seen.push(q), /** @type {import("../cli/ci-run.js").WaitVerdict} */ (waited)); // prettier-ignore
  const p = deployCheckPart(io(f.run), { ciLimits: {}, waitForRunId, config: () => null, ownerRefusal: () => null, ...d }); // prettier-ignore
  const ctx = /** @type {import("../features/tasks/publish-chain.js").ChainCtx} */ (/** @type {unknown} */ (LIVE)); // prettier-ignore
  /** @type {() => Promise<import("./publish-parts.fixture.js").AnyResult>} */
  const run = async () => await p.run(ctx);
  return { f, seen, run, done: () => p.done?.(ctx) };
}

test("deploy-check (1a): deployed by the issue's verdict is ok, one deploy-check <issue#> call; it is also the done check", async () => {
  const d = deploy([[CHECK, DEPLOYED]]);
  assert.deepEqual(await d.run(), { ok: true });
  assert.deepEqual(d.f.calls, ["issuekit deploy-check 159 @/p"]);
  assert.equal(await d.done(), true);
  assert.equal(await deploy([[CHECK, RUNNING]]).done(), false);
});

test("deploy-check (1b): waiting with a run in progress that carries the landing: that run is waited on, nothing is dispatched, then judged again", async () => {
  const w = deploy([[CHECK, [RUNNING, DEPLOYED]]]);
  assert.deepEqual(await w.run(), { ok: true });
  assert.deepEqual(w.seen, [{ repo: "o/r", id: 5 }]);
  assert.deepEqual(w.f.calls, ["issuekit deploy-check 159 @/p", "issuekit deploy-check 159 @/p"]);
});

test("deploy-check (1c): waiting with no run: the deploy workflow is dispatched on main (API 2026-03-10, deployInputs as inputs) and the run it names is waited on", async () => {
  const config = () => ({ deployInputs: { env: "prod", why: "issue 159" } });
  const d = deploy(
    [
      [CHECK, [IDLE, DEPLOYED]],
      [DISPATCH, STARTED],
    ],
    { config },
  );
  assert.deepEqual(await d.run(), { ok: true });
  assert.equal(d.f.calls[1], `${DISPATCH} -f inputs[env]=prod -f inputs[why]=issue 159 @/p`);
  assert.deepEqual(d.seen, [{ repo: "o/r", id: 77 }]);
  const bare = deploy([
    [CHECK, [IDLE, DEPLOYED]],
    [DISPATCH, STARTED],
  ]);
  assert.deepEqual(await bare.run(), { ok: true });
  assert.equal(bare.f.calls[1], `${DISPATCH} @/p`);
});

test("deploy-check (1c): a dispatch answer without a run id is blocked deploy-dispatch-no-run and nothing is waited on (no run guessed)", async () => {
  const d = deploy(
    [
      [CHECK, IDLE],
      [DISPATCH, ok("")],
    ],
    { waitForRunId: never },
  );
  const r = await d.run();
  assert.equal(r.blocked, "deploy-dispatch-no-run");
  assert.match(r.text ?? "", /named no run/);
});

test("deploy-check (1e): a refused dispatch (403/404/422) is blocked deploy-dispatch-refused with gh's text; another gh failure deploy-gh-error", async () => {
  for (const code of ["403", "404", "422"]) {
    const text = `gh: Workflow does not have 'workflow_dispatch' trigger (HTTP ${code})`;
    const d = deploy(
      [
        [CHECK, IDLE],
        [DISPATCH, fail(text)],
      ],
      { waitForRunId: never },
    );
    assert.deepEqual(await d.run(), { blocked: "deploy-dispatch-refused", text }, code);
  }
  const down = deploy([[CHECK, IDLE], [DISPATCH, fail("gh: Bad Gateway (HTTP 502)")]], { waitForRunId: never }); // prettier-ignore
  assert.deepEqual(await down.run(), { blocked: "deploy-gh-error", text: "gh: Bad Gateway (HTTP 502)" }); // prettier-ignore
});

test("deploy-check (1d): after the waited run, still waiting (deploy jobs skipped) is blocked deploy-unsettled; a wait that ends undecided is deploy-<reason>", async () => {
  const skipped = deploy([[CHECK, [RUNNING, RUNNING]]]);
  const r = await skipped.run();
  assert.equal(r.blocked, "deploy-unsettled");
  assert.match(r.text ?? "", /waiting for the next deploy/);
  const late = deploy([[CHECK, RUNNING]], {}, { state: "undecided", reason: "time-limit", detail: "still running after 1200 s", url: RUN }); // prettier-ignore
  assert.deepEqual(await late.run(), { blocked: "deploy-time-limit", text: `still running after 1200 s: ${RUN}` }); // prettier-ignore
  const red = deploy([[CHECK, [RUNNING, line({ state: "failed", sha: HEAD, url: RUN, failedJob: "deploy" })]]], {}, { state: "failed", url: RUN, failedStep: "deploy" }); // prettier-ignore
  assert.equal((await red.run()).repair, true);
});

test("deploy-check (1e): a failed deploy of this issue's landing commit is repair; of a later commit blocked deploy-other-commit; a gh error deploy-gh-error", async () => {
  const mine = deploy([[CHECK, line({ state: "failed", sha: HEAD, url: RUN, failedJob: "deploy / migrate" })]]); // prettier-ignore
  assert.deepEqual(await mine.run(), { repair: true, text: `The deploy run of aaaaaaa failed at "deploy / migrate": ${RUN}` }); // prettier-ignore
  const other = deploy([[CHECK, line({ state: "failed", sha: OLD, url: RUN, failedJob: "deploy" })]]); // prettier-ignore
  const r = await other.run();
  assert.equal(r.blocked, "deploy-other-commit");
  assert.match(r.text ?? "", /run of bbbbbbb failed at "deploy".*not the commit #159 landed with \(aaaaaaa\)/); // prettier-ignore
  const gh = deploy([
    [CHECK, line({ state: "undecided", reason: "gh-error", detail: "HTTP 502" })],
  ]);
  assert.deepEqual(await gh.run(), { blocked: "deploy-gh-error", text: "HTTP 502" });
});

test("deploy-check (2): the landing comes from the shared verdict's line; the part reads no pull request or commit itself", async () => {
  const d = deploy([[CHECK, line({ state: "failed", sha: OLD, url: RUN, failedJob: "deploy" })]]);
  assert.equal((await d.run()).blocked, "deploy-other-commit");
  assert.deepEqual(d.f.calls, ["issuekit deploy-check 159 @/p"]);
  const src = readFileSync(new URL("./publish-parts.after.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /landingOf|mergeCommit/);
});

test("deploy-check: a refusal of the verb is blocked deploy-check-refused with its text; no landing yet is deploy-unsettled", async () => {
  const r = await deploy([[CHECK, fail("deploy-check needs --workflow <file.yml>")]]).run();
  assert.deepEqual(r, { blocked: "deploy-check-refused", text: "deploy-check needs --workflow <file.yml>" }); // prettier-ignore
  assert.equal((await deploy([[CHECK, line(null)]]).run()).blocked, "deploy-unsettled");
  const noRepo = deploy([
    [CHECK, RUNNING],
    ["gh repo view", fail("HTTP 502: Bad Gateway")],
  ]);
  const ctx = /** @type {import("../features/tasks/publish-chain.js").ChainCtx} */ (/** @type {unknown} */ ({ ...LIVE, repo: undefined })); // prettier-ignore
  const part = deployCheckPart(io(noRepo.f.run), { ciLimits: {}, waitForRunId: never, config: () => null }); // prettier-ignore
  assert.deepEqual(/** @type {unknown} */ (await part.run(ctx)), { blocked: "deploy-gh-error", text: "HTTP 502: Bad Gateway" }); // prettier-ignore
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

test("deploy-check (1f): with the owner-only check refusing, nothing is dispatched or waited on: blocked deploy-owner with the shared refusal", async () => {
  /** @type {string[]} */ const asked = [];
  const ownerRefusal = (/** @type {string | undefined} */ dir, /** @type {string | undefined} */ what) => (asked.push(`${dir}|${what}`), `${what} writes to the remote and is refused.`); // prettier-ignore
  const d = deploy([[CHECK, IDLE], [DISPATCH, STARTED]], { ownerRefusal, waitForRunId: never }); // prettier-ignore
  const r = await d.run();
  assert.equal(r.blocked, "deploy-owner");
  assert.match(r.text ?? "", /^Starting the deploy \(the workflow dispatch of deploy\.yml\) writes to the remote and is refused\. The deploy start is the owner's/); // prettier-ignore
  assert.deepEqual(asked, ["/p|Starting the deploy (the workflow dispatch of deploy.yml)"]);
  assert.deepEqual(d.f.calls, ["issuekit deploy-check 159 @/p"], "no gh api dispatches call");
  assert.deepEqual(d.seen, []);
  const allowed = deploy([[CHECK, [IDLE, DEPLOYED]], [DISPATCH, STARTED]], { ownerRefusal: () => null }); // prettier-ignore
  assert.deepEqual(await allowed.run(), { ok: true });
  assert.equal(allowed.f.calls[1], `${DISPATCH} @/p`);
  const running = deploy([[CHECK, [RUNNING, DEPLOYED]]], { ownerRefusal: () => { throw new Error("not asked"); } }); // prettier-ignore
  assert.deepEqual(
    await running.run(),
    { ok: true },
    "a run already going is waited on with no owner check",
  );
});
