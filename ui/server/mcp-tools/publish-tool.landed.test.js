// #201: the publish tool at the landing point of a route with `live`, over the REAL deploy parts
// (makeParts, a fake runner) and fake git parts: what the one `deploy-check <n>` read decides on
// each way of working, that goLive none never asks it, and that How far `live` is not asked twice.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-publish-landed-");
process.env.GAME_DIR = scratch;
const { issueDeployLine } = await import("../cli/issuekit-plumb.deploy.js");
const { HEAD, OLD, fakeRun, never, ok, fail } = await import("./publish-parts.fixture.js");
const { makeParts } = await import("./publish-parts.js");
const store = await import("../features/tasks/tasks-store.js");
const { PART_ORDER } = await import("../features/tasks/publish-chain.js");
const { NEXT_DEPLOY_TEXT } = await import("./publish-tool.js");
const { publishTool } = await import("./publish-run-test-support.js");

const NOW = "2026-12-10T10:00:00.000Z";
const RUN = "https://github.com/o/r/actions/runs/5";
const dir = path.join(scratch, ".xenomoon");
const board = path.join(dir, "tasks.json");
/** Each way of working with the How far that is its landing point. */
const LANDING = /** @type {const} */ ([
  { way: "push-to-main", howFar: "push" },
  { way: "pr-into-main", howFar: "merged" },
  { way: "pr-into-develop", howFar: "merged-main" },
]);

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "159", at: "publish", triage: 0, fix: 0 };
  const task = { id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(board, JSON.stringify([task]));
});
const flowAt = () => store.readTasks()[0]?.flow?.at;
/** The board move without the store's git and GitHub preconditions (those are not under test): it
 * sets the flow's `at`, as the real op does on success. @param {{ to: string }} op */
const move = (op) => {
  const list = store.readTasks().map((t) => ({ ...t, flow: { ...t.flow, at: op.to } }));
  store.writeTasks(/** @type {never} */ (list));
  return { list };
};

/** The deploy-check answer a verdict makes. @param {import("../cli/deployed.js").IssueDeployVerdict | null} v */
const line = (v) => {
  const l = issueDeployLine("159", "deploy.yml", "main", v, HEAD);
  return l.ok ? ok(l.line) : fail(l.line);
};

/** The tool over fake git parts and the real deploy parts on a fake runner.
 * @param {{ way: "push-to-main" | "pr-into-main" | "pr-into-develop", howFar: string, goLive: "ci" | "none" }} o
 * @param {import("./publish-parts.io.js").RunOut} answer */
function rig(o, answer) {
  const f = fakeRun([["issuekit deploy-check 159", answer]]);
  const real = makeParts({ run: f.run, waitForRunId: never, review: never });
  /** @type {Record<string, unknown>} */
  const parts = Object.fromEntries(PART_ORDER.map((name) => [name, { name, run: async () => ({ ok: true }) }])); // prettier-ignore
  parts["deploy-landed"] = real["deploy-landed"];
  parts["deploy-check"] = real["deploy-check"];
  const ways = { way: o.way, main: "main", goLive: o.goLive, ...(o.way === "pr-into-develop" ? { develop: "develop" } : {}) }; // prettier-ignore
  const gh = (/** @type {string[]} */ a) =>
    a[0] === "issue"
      ? JSON.stringify({ body: `How far: ${o.howFar}` })
      : JSON.stringify([{ number: 7, title: "fix (#159)", body: "", state: "MERGED", baseRefName: "main", headRefName: "fix/159", headRefOid: HEAD, mergeCommit: { oid: "m".repeat(40) } }]); // prettier-ignore
  const deps = {
    projectDir: scratch,
    locate: () => ({ worktree: "/w/159", branch: "fix/159", head: HEAD, main: "/w/main" }),
    readWays: () => ways,
    readHowFar: () => o.howFar,
    parts,
    flow: move,
    publishDeps: { gh, git: () => "", ways: () => ways, repo: () => "o/r", config: () => null },
    now: () => NOW,
  };
  const t = publishTool(() => {}, /** @type {never} */ (deps));
  const call = async () => {
    const r = await t.handler({ retry: undefined, issue: 159 }, {});
    return /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";
  };
  return {
    call,
    calls: f.calls,
    deployCalls: () => f.calls.filter((c) => c.includes("deploy-check")),
  };
}

const READY = `PUBLISHED: #159 is now at Ready, not published.`;

test("goLive ci, on every way: deployed → Waiting for the proof; waiting, not landed or a gh error → Ready, not published with the next-deploy sentence; one read each", async () => {
  /** @type {[string, import("../cli/deployed.js").IssueDeployVerdict | null][]} */
  const cases = [
    ["deployed", { state: "deployed", sha: HEAD, url: RUN }],
    ["waiting", { state: "waiting", url: RUN }],
    ["not landed", null],
    ["gh error", { state: "undecided", reason: "gh-error", detail: "HTTP 502" }],
  ];
  for (const { way, howFar } of LANDING) {
    for (const [name, v] of cases) {
      const r = rig({ way, howFar, goLive: "ci" }, line(v));
      const out = await r.call();
      const label = `${way} ${name}: ${out}`;
      if (v?.state === "deployed") {
        assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\./, label);
        assert.equal(flowAt(), "waiting-proof", label);
      } else {
        assert.ok(out.startsWith(`${READY} ${NEXT_DEPLOY_TEXT}\n`), label);
        assert.equal(flowAt(), "ready-not-published", label);
      }
      assert.equal(r.deployCalls().length, 1, label);
      assert.equal(r.calls.length, 1, `nothing started, nothing waited on: ${r.calls.join(" | ")}`);
      move({ to: "publish" });
    }
  }
});

test("goLive ci, on every way: a failed deploy of the issue's own landing commit goes back to Fix; of another commit it stays Ready, saying so before the next-deploy sentence", async () => {
  for (const { way, howFar } of LANDING) {
    const own = rig({ way, howFar, goLive: "ci" }, line({ state: "failed", sha: HEAD, url: RUN, failedJob: "deploy" })); // prettier-ignore
    assert.match(await own.call(), /^BACK TO FIX: deploy-check — /, way);
    assert.equal(flowAt(), "fix", way);
    move({ to: "publish" });
    const other = rig({ way, howFar, goLive: "ci" }, line({ state: "failed", sha: OLD, url: RUN, failedJob: "deploy" })); // prettier-ignore
    const out = await other.call();
    assert.ok(out.startsWith(READY), `${way}: ${out}`);
    const head = out.split("\n")[0] ?? "";
    assert.ok(head.indexOf("failed") > 0 && head.indexOf("failed") < head.indexOf(NEXT_DEPLOY_TEXT), `${way}: ${head}`); // prettier-ignore
    assert.equal(flowAt(), "ready-not-published", way);
    move({ to: "publish" });
  }
});

test("goLive none: the landing point is Waiting for the proof and the verdict is never asked, on every way", async () => {
  for (const { way, howFar } of LANDING) {
    const r = rig({ way, howFar, goLive: "none" }, line({ state: "failed", sha: HEAD, url: RUN, failedJob: "deploy" })); // prettier-ignore
    const out = await r.call();
    assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\./, `${way}: ${out}`);
    assert.deepEqual(r.deployCalls(), [], way);
    move({ to: "publish" });
  }
});

test("How far live on goLive ci: the deploy part's one read decides; the landing verdict is not asked a second time", async () => {
  for (const { way } of LANDING) {
    const r = rig({ way, howFar: "live", goLive: "ci" }, line({ state: "deployed", sha: HEAD, url: RUN })); // prettier-ignore
    const out = await r.call();
    assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\./, `${way}: ${out}`);
    assert.equal(r.deployCalls().length, 1, `${way}: ${r.deployCalls().join(" | ")}`);
    move({ to: "publish" });
  }
});
