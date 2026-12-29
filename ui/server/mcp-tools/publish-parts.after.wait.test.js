// The deploy part's waits and dispatch edges (#201), over a fake runner and the REAL waitForRunId
// with gh, clock and sleep injected: no gh, no timers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { issueDeployLine } from "../cli/issuekit-plumb.deploy.js";
import { waitForRun, waitForRunId } from "../cli/ci-run.js";
import { io } from "./publish-parts.io.js";
import { DISPATCH_API_VERSION, deployCheckPart } from "./publish-parts.after.js";
import { HEAD, OLD, ctxOf, fail, fakeRun, never, ok } from "./publish-parts.fixture.js";

const CHECK = "issuekit deploy-check 159";
const RUN = "https://github.com/o/r/actions/runs/5";
const CTX = /** @type {import("../features/tasks/publish-chain.js").ChainCtx} */ (/** @type {unknown} */ (ctxOf({ repo: "o/r", howFar: "live", ways: { way: "pr-into-main", main: "main", goLive: "ci" } }))); // prettier-ignore
/** @param {import("../cli/deployed.js").IssueDeployVerdict | null} v */
const line = (v) => {
  const l = issueDeployLine("159", "deploy.yml", "main", v, HEAD);
  return l.ok ? ok(l.line) : fail(l.line);
};
const RUNNING = line({ state: "waiting", url: RUN });
const IDLE = line({ state: "waiting" });
const DISPATCH = `gh api -X POST repos/o/r/actions/workflows/deploy.yml/dispatches -H X-GitHub-Api-Version: ${DISPATCH_API_VERSION} -f ref=main`; // prettier-ignore

/** gh of the run by id: each read answers the next of `reads` (last repeats); the clock moves by sleep.
 * @param {(object | Error)[]} reads */
function ghWorld(reads) {
  let t = 0;
  let n = 0;
  return {
    now: () => t,
    sleep: async (/** @type {number} */ ms) => void (t += ms),
    gh: (/** @type {string[]} */ a) => {
      if (a.includes("jobs")) return JSON.stringify({ jobs: [] });
      const next = reads[Math.min(n++, reads.length - 1)];
      if (next instanceof Error) throw next;
      return JSON.stringify(next);
    },
  };
}
const going = { databaseId: 5, status: "in_progress", conclusion: "", url: RUN };
/** A fake clock for the io helper: the part's grace wait sleeps through it, no real waiting. */
const fakeClock = () => {
  let t = 0;
  return { now: () => t, sleep: async (/** @type {number} */ ms) => void (t += ms) };
};
/** deployInputs `{}`: a dispatch with no inputs. */
const noInputs = () => ({ deployInputs: {} });

/** The part with the real wait on `reads`; `limits` reach it unchanged.
 * @param {[string, import("./publish-parts.io.js").RunOut | import("./publish-parts.io.js").RunOut[]][]} rules
 * @param {(object | Error)[]} reads @param {import("../cli/ci-run.js").WaitLimits} [limits] */
function withRealWait(rules, reads, limits = {}) {
  const f = fakeRun(rules);
  const w = ghWorld(reads);
  const part = deployCheckPart(io(f.run), { ciLimits: limits, config: () => null, waitForRunId: (q, l) => waitForRunId(q, l, w) }); // prettier-ignore
  return {
    f,
    run: async () =>
      /** @type {import("./publish-parts.fixture.js").AnyResult} */ (await part.run(CTX)),
    w,
  };
}

test("deploy part, real wait by id: cancelled, time limit and gh read error map to the blocked codes waitForRun gives", async () => {
  const cancelled = await withRealWait([[CHECK, RUNNING]], [{ ...going, status: "completed", conclusion: "cancelled" }], {}).run(); // prettier-ignore
  assert.deepEqual(cancelled, {
    blocked: "deploy-cancelled",
    text: `the run was cancelled: ${RUN}`,
  });
  const slow = await withRealWait([[CHECK, RUNNING]], [going], { pollMs: 10, limitMs: 30 }).run();
  assert.equal(slow.blocked, "deploy-time-limit");
  assert.match(slow.text ?? "", new RegExp(`still running after 0 s: ${RUN}$`));
  const broken = await withRealWait([[CHECK, RUNNING]], [new Error("HTTP 502")]).run();
  assert.equal(broken.blocked, "deploy-gh-error");
  assert.match(broken.text ?? "", /cannot read run 5 of o\/r: HTTP 502/);
  // the same reasons, by commit (the ci-wait way), are the same words after "deploy-" / "ci-"
  const gh = (/** @type {string[]} */ a) => (a[1] === "view" ? "{}" : JSON.stringify([{ databaseId: 5, headSha: HEAD, status: "completed", conclusion: "cancelled", createdAt: "t", url: RUN }])); // prettier-ignore
  const byCommit = await waitForRun(
    { repo: "o/r", workflow: "deploy.yml", branch: "main", sha: HEAD },
    {},
    { gh },
  );
  assert.equal(byCommit.state === "undecided" && byCommit.reason, "cancelled");
});

test("deploy part: ciLimits reach the wait unchanged, and the wait is asked for the run id the verdict line names", async () => {
  /** @type {unknown[]} */ const seen = [];
  const f = fakeRun([[CHECK, [RUNNING, line({ state: "deployed", sha: HEAD, url: RUN })]]]);
  const limits = { pollMs: 1, graceMs: 2, limitMs: 3 };
  const p = deployCheckPart(io(f.run), { ciLimits: limits, config: () => null, waitForRunId: async (q, l) => (seen.push(q, l), { state: "success", url: RUN }) }); // prettier-ignore
  assert.deepEqual(await p.run(CTX), { ok: true });
  assert.deepEqual(seen, [{ repo: "o/r", id: 5 }, limits]);
});

test("deploy part: after the wait, a failed deploy of another commit is deploy-other-commit; a gh error line is deploy-gh-error", async () => {
  const other = line({ state: "failed", sha: OLD, url: RUN, failedJob: "deploy" });
  const p = (/** @type {typeof other} */ second) => deployCheckPart(io(fakeRun([[CHECK, [RUNNING, second]]]).run), { ciLimits: {}, config: () => null, waitForRunId: async () => ({ state: "success", url: RUN }) }); // prettier-ignore
  assert.equal(/** @type {{ blocked?: string }} */ (await p(other).run(CTX)).blocked, "deploy-other-commit"); // prettier-ignore
  const down = await p(line({ state: "undecided", reason: "gh-error", detail: "HTTP 502" })).run(
    CTX,
  );
  assert.deepEqual(down, { blocked: "deploy-gh-error", text: "HTTP 502" });
});

test("deploy part dispatch: a run id that is not a positive integer, or a body that is not JSON, is deploy-dispatch-no-run; HTTP 429 is deploy-gh-error", async () => {
  for (const body of [
    '{"workflow_run_id":"77"}',
    '{"workflow_run_id":0}',
    '{"workflow_run_id":1.5}',
    "not json",
    "null",
  ]) {
    const p = deployCheckPart(io(fakeRun([[CHECK, IDLE], [DISPATCH, ok(body)]]).run, fakeClock()), { ciLimits: {}, config: noInputs, waitForRunId: never }); // prettier-ignore
    assert.equal(/** @type {{ blocked?: string }} */ (await p.run(CTX)).blocked, "deploy-dispatch-no-run", body); // prettier-ignore
  }
  const busy = deployCheckPart(io(fakeRun([[CHECK, IDLE], [DISPATCH, fail("gh: rate limited (HTTP 429)")]]).run, fakeClock()), { ciLimits: {}, config: noInputs, waitForRunId: never }); // prettier-ignore
  assert.equal(
    /** @type {{ blocked?: string }} */ (await busy.run(CTX)).blocked,
    "deploy-gh-error",
  );
});

test("deploy part dispatch: an unreadable .issuekit.json is deploy-check-refused and nothing is dispatched", async () => {
  const f = fakeRun([
    [CHECK, IDLE],
    [DISPATCH, ok("{}")],
  ]);
  const config = () => {
    throw new Error("Unexpected token } in JSON");
  };
  const p = deployCheckPart(io(f.run, fakeClock()), { ciLimits: {}, config, waitForRunId: never });
  const r = /** @type {{ blocked?: string, text?: string }} */ (await p.run(CTX));
  assert.equal(r.blocked, "deploy-check-refused");
  assert.match(r.text ?? "", /Unexpected token/);
  assert.deepEqual(
    f.calls.filter((c) => !c.startsWith(CHECK)),
    [],
    "no dispatch",
  );
});

test("deploy part: the done check is true only for deployed; waiting, failed, not landed, gh error and a refusal are false", async () => {
  /** @param {import("./publish-parts.io.js").RunOut} out */
  const done = (out) => deployCheckPart(io(fakeRun([[CHECK, out]]).run), { ciLimits: {}, config: () => null, waitForRunId: never }).done?.(CTX); // prettier-ignore
  assert.equal(await done(line({ state: "deployed", sha: HEAD, url: RUN })), true);
  for (const out of [
    RUNNING,
    IDLE,
    line(null),
    line({ state: "failed", sha: HEAD, url: RUN, failedJob: "d" }),
    line({ state: "undecided", reason: "gh-error", detail: "x" }),
    fail("deploy-check needs --workflow"),
  ])
    // prettier-ignore
    assert.equal(await done(out), false, out.stderr);
});
