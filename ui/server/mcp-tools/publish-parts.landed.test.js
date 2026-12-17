// The deploy verdict after a run to the landing point of a route with `live` (#201): one read of
// `issuekit deploy-check <issue#>`, never a dispatch or a wait; and the deploy part's wiring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { issueDeployLine } from "../cli/issuekit-plumb.deploy.js";
import { HEAD, OLD, ctxOf, fail, never, ok, parts } from "./publish-parts.fixture.js";

const RUN = "https://github.com/o/r/actions/runs/5";
const CTX = ctxOf({ repo: "o/r", howFar: "merged", ways: { way: "pr-into-main", main: "main", goLive: "ci" } }); // prettier-ignore
/** @param {import("../cli/deployed.js").IssueDeployVerdict | null} v @param {string} [landing] */
const line = (v, landing = HEAD) => {
  const l = issueDeployLine("159", "deploy.yml", "main", v, landing);
  return l.ok ? ok(l.line) : fail(l.line);
};
/** The landed part over one deploy-check answer. @param {import("./publish-parts.io.js").RunOut} answer */
async function landed(answer) {
  const { f, p } = parts([["issuekit deploy-check 159", answer]], { waitForRunId: never });
  const r = await /** @type {Record<string, import("./publish-parts.fixture.js").LoosePart>} */ (p)["deploy-landed"]?.run(CTX); // prettier-ignore
  return { r, calls: f.calls };
}

test("deploy-landed: deployed is ok, after one read", async () => {
  const { r, calls } = await landed(line({ state: "deployed", sha: HEAD, url: RUN }));
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(calls, ["issuekit deploy-check 159 @/p"]);
});

test("deploy-landed: waiting or not landed is blocked deploy-waiting; nothing started, nothing waited on", async () => {
  /** @type {(import("../cli/deployed.js").IssueDeployVerdict | null)[]} */
  const verdicts = [{ state: "waiting", url: RUN }, { state: "waiting" }, null];
  for (const v of verdicts) {
    const { r, calls } = await landed(line(v));
    assert.equal(r?.blocked, "deploy-waiting");
    assert.deepEqual(calls, ["issuekit deploy-check 159 @/p"]);
  }
});

test("deploy-landed: a failed deploy is the deploy part's rule — repair on the landing commit, else deploy-other-commit", async () => {
  const own = await landed(line({ state: "failed", sha: HEAD, url: RUN, failedJob: "deploy" }));
  assert.equal(own.r?.repair, true);
  const other = await landed(line({ state: "failed", sha: OLD, url: RUN, failedJob: "deploy" }));
  assert.equal(other.r?.blocked, "deploy-other-commit");
  const gh = await landed(line({ state: "undecided", reason: "gh-error", detail: "HTTP 502" }));
  assert.equal(gh.r?.blocked, "deploy-gh-error");
  assert.deepEqual(gh.calls, ["issuekit deploy-check 159 @/p"]);
});

test("makeParts wires the deploy part with waitForRunId (#201): the wait it is given is the one used", async () => {
  /** @type {unknown[]} */ const waited = [];
  const waiting = line({ state: "waiting", url: "https://github.com/o/r/actions/runs/77" });
  const deployed = line({ state: "deployed", sha: HEAD, url: RUN });
  const waitForRunId = async (/** @type {unknown} */ q) => (waited.push(q), { state: "success", url: RUN }); // prettier-ignore
  const { p } = parts([["issuekit deploy-check 159", [waiting, deployed]]], { waitForRunId });
  const live = { ...CTX, howFar: "live" };
  assert.deepEqual(await p["deploy-check"].run(live), { ok: true });
  assert.deepEqual(waited, [{ repo: "o/r", id: 77 }]);
});

test("deploy-landed and deploy-check: a history too long to read is blocked deploy-history-incomplete (retryable), never waiting or deployed", async () => {
  const v = /** @type {const} */ ({ state: "undecided", reason: "history-incomplete", detail: "300 runs read" }); // prettier-ignore
  const { r } = await landed(line(v));
  assert.deepEqual(r, { blocked: "deploy-history-incomplete", text: "300 runs read" });
  const { p } = parts([["issuekit deploy-check 159", line(v)]], { waitForRunId: never });
  assert.deepEqual(await p["deploy-check"]?.run(CTX), { blocked: "deploy-history-incomplete", text: "300 runs read" }); // prettier-ignore
  const { RETRYABLE } = await import("./publish-tool.js");
  assert.equal(RETRYABLE.has("deploy-history-incomplete"), true);
});
