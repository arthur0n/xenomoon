// #221 slice 2: Publish of an adopted issue merges every open pull request that cites it, lowest
// number first, each in a detached worktree of its head (review, CI wait, merge), with no push and
// no new pull request; a fork or a draft is blocked; the exit check refuses while one is open; a
// fix review of one pull request is no re-check baseline of another. Fake parts and gh, real store
// on a temp board (GAME_DIR set before the dynamic import), as publish-tool.test.js.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-publish-adopt-");
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { PART_ORDER } = await import("../features/tasks/publish-chain.js");
const { move: applyMove } = await import("../features/tasks/flow-machine.js");
const { publishTool } = await import("./publish-run-test-support.js");
const { reviewPart, sentFor } = await import("./publish-parts.pr.js");
const { io } = await import("./publish-parts.io.js");
const { reviewOfRun } = await import("./publish-tool.stopped.js");
const { writeReview } = await import("../features/tasks/tasks-store.review.js");
const { stopPublish } = await import("../core/publish-runs.js");

const NOW = "2026-12-19T10:00:00.000Z";
const dir = path.join(scratch, ".xenomoon");
const WAYS = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" });
/** @param {number} n */
const sha = (n) => String(n % 10).repeat(40);

/** The board with one flow task of #159 at Publish. @param {Record<string, unknown>} [flow] */
function seed(flow = {}) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const f = { issue: "159", at: "publish", triage: 0, fix: 0, ...flow };
  const task = { id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: f }; // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([task]));
}
beforeEach(() => {
  seed({ adopted: [11, 12] });
});
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
const OK = { ok: /** @type {const} */ (true) };

/** A pull request row as gh lists it. @param {number} n @param {"OPEN" | "MERGED"} state */
const row = (n, state) => ({ number: n, title: `feat: part ${n} (#159)`, body: "", state, baseRefName: "main", headRefName: `feat/${n}`, headRefOid: sha(n), mergeCommit: state === "MERGED" ? { oid: "m".repeat(40) } : null }); // prettier-ignore

/** Publish check readers over `prs` (number → state): How far merged, `--state open` lists the
 * open ones only, `pr view <n>` one by number (`pr` over it); a pull request in `unlisted` (into
 * another branch now: gh lists by base) is only read by number, `view[n]` over it.
 * @param {Map<number, "OPEN" | "MERGED" | "CLOSED">} prs @param {Record<string, unknown>} [pr]
 * @param {{ unlisted?: number[], view?: Record<number, Record<string, unknown>> }} [o] */
const readers = (prs, pr = {}, o = {}) => ({
  /** @param {string[]} args */
  gh: (args) => {
    if (args[0] === "issue") return JSON.stringify({ body: "How far: merged" });
    const n = Number(args[2]);
    if (args[1] === "view") return JSON.stringify({ ...row(n, /** @type {"OPEN"} */ (prs.get(n))), isDraft: false, isCrossRepository: false, ...pr, ...o.view?.[n] }); // prettier-ignore
    const open = args.includes("open");
    const listed = [...prs].filter(([k, s]) => s !== "CLOSED" && !o.unlisted?.includes(k) && (!open || s === "OPEN")); // prettier-ignore
    return JSON.stringify(listed.map(([k, s]) => row(k, /** @type {"OPEN"} */ (s))));
  },
  git: () => "",
  ways: () => WAYS,
  repo: () => "o/r",
  config: () => null,
});

/** A tool over fake parts; adopted pull requests 12 and 11 open (listed in that order).
 * @param {{ prs?: Map<number, "OPEN" | "MERGED" | "CLOSED">, pr?: Record<string, unknown>,
 *   unlisted?: number[], view?: Record<number, Record<string, unknown>>,
 *   passed?: number[], findings?: number[], stopAt?: string }} [o] `passed`: a review passed on their commit (#348); `findings`: their review asks for Fix;
 *   `stopAt`: the owner's stop comes during the first adopt call with that word (#345), which then fails */
function rig(o = {}) {
  const prs = o.prs ?? new Map([[12, "OPEN"], [11, "OPEN"]]); // prettier-ignore
  /** @type {string[]} */ const ran = [];
  /** @type {string[][]} */ const calls = [];
  /** @type {Map<number, unknown>} the kept review each pull request's review part was handed */
  const reviews = new Map();
  /** @type {Record<string, ChainPart>} */
  const parts = Object.fromEntries(
    PART_ORDER.map((name) => [name, { name, run: (ctx) => {
      const pr = /** @type {number | undefined} */ (ctx.pr);
      if (name === "review" && pr) reviews.set(pr, ctx.review);
      ran.push(pr && name !== "cleanup" ? `${name}#${pr}` : name);
      if (name === "merge" && pr) prs.set(pr, "MERGED");
      if (name === "review" && pr && o.findings?.includes(pr)) return { repair: /** @type {const} */ (true), text: "P1: leak" }; // prettier-ignore
      return OK;
    }, ...(name === "review" ? { done: (/** @type {Record<string, unknown>} */ ctx) => !!o.passed?.includes(Number(ctx.pr)) } : {}) }]), // prettier-ignore
  );
  /** @type {import("./publish-parts.io.js").Run} */
  const adoptRun = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (o.stopAt && args.includes(o.stopAt)) {
      stopPublish("159"); // the owner's stop button
      return { code: 1, stdout: "", stderr: "stopped" };
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  const deps = {
    projectDir: scratch,
    locate: () => {
      throw new Error("the work folder was looked up");
    },
    readWays: () => WAYS,
    readHowFar: () => /** @type {import("../cli/how-far.js").HowFar} */ ("merged"),
    parts,
    publishDeps: readers(prs, o.pr, o),
    mainOf: () => "/w/main",
    adoptRun,
    now: () => NOW,
  };
  const t = publishTool(() => {}, deps);
  const call = async () => {
    const r = await t.handler({ issue: 159, retry: undefined }, {});
    return /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";
  };
  return { ran, calls, call, prs, reviews };
}

const flowNow = () => store.readTasks()[0]?.flow;

test("without the mark Publish is unchanged: it pushes from the work folder", async () => {
  seed();
  /** @type {string[]} */ const ran = [];
  /** @type {Record<string, ChainPart>} */
  const parts = Object.fromEntries(PART_ORDER.map((n) => [n, { name: n, run: () => (ran.push(n), OK) }])); // prettier-ignore
  const readAdopted = () => {
    throw new Error("the adopted pull requests were read");
  };
  const tool = publishTool(() => {}, { projectDir: scratch, locate: () => ({ worktree: "/w/159", branch: "fix/159", head: sha(7), main: "/w/main" }), readWays: () => WAYS, readHowFar: () => /** @type {const} */ ("merged"), parts, publishDeps: readers(new Map([[7, "MERGED"]])), readAdopted, now: () => NOW }); // prettier-ignore
  const out = /** @type {{ content: { text: string }[] }} */ (await tool.handler({ issue: 159, retry: undefined }, {})).content[0]?.text; // prettier-ignore
  assert.match(String(out), /^PUBLISHED: #159 is now at Waiting for the proof\./);
  assert.deepEqual(ran, ["push", "pull-request", "review", "ci-wait", "merge", "cleanup"]);
});

test("with the mark, 2 open pull requests, no work folder: merged lowest first, no push, no new PR", async () => {
  const r = rig();
  const out = await r.call();
  assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\.\n- review #11: done\n- ci-wait #11: done\n- merge #11: done\n- review #12: done/); // prettier-ignore
  assert.deepEqual(r.ran, ["review#11", "ci-wait#11", "merge#11", "review#12", "ci-wait#12", "merge#12", "cleanup"]); // prettier-ignore
  // Each in a worktree detached at its own head, removed after.
  const adds = r.calls.filter((c) => c[1] === "worktree" && c[2] === "add").map((c) => c.at(-1));
  assert.deepEqual(adds, [sha(11), sha(12)]);
  assert.equal(r.calls.filter((c) => c[1] === "worktree" && c[2] === "remove").length, 2);
  assert.equal(flowNow()?.at, "waiting-proof");
});

test("#345 C3: a stop during an adopted pull request's fetch ends halted: nothing saved, the issue stays at Publish", async () => {
  const r = rig({ stopAt: "fetch" });
  const out = await r.call();
  assert.match(out, /^The publish was stopped; the parts done stay done\./);
  assert.equal(flowNow()?.at, "publish");
  assert.equal(flowNow()?.blocked, undefined);
});

test("the exit check refuses while an adopted pull request is open; without the mark it passes", () => {
  // #12 merged (the newest citing one, which the check reads), #11 still open.
  const prs = new Map([[12, /** @type {const} */ ("MERGED")], [11, /** @type {const} */ ("OPEN")]]); // prettier-ignore
  const op = /** @type {const} */ ({
    op: "flow",
    issue: "159",
    to: "waiting-proof",
    _by: "publish",
  });
  const refused = store.applyTaskOp(op, NOW, {}, readers(prs));
  assert.match(String(refused.error), /the adopted pull request #11 into main is still open/);
  assert.equal(flowNow()?.at, "publish");
  seed();
  assert.equal(store.applyTaskOp(op, NOW, {}, readers(prs)).error, undefined);
  assert.equal(flowNow()?.at, "waiting-proof");
});

test("a fork or a draft pull request is blocked with a sentence; nothing runs", async () => {
  const fork = rig({ pr: { isCrossRepository: true } });
  assert.match(await fork.call(), /^BLOCKED at adopt #11: Pull request #11 comes from a fork, and Publish merges only a pull request whose branch is in this repo/); // prettier-ignore
  assert.deepEqual(fork.ran, []);
  seed({ adopted: [11, 12] });
  const draft = rig({ pr: { isDraft: true } });
  assert.match(await draft.call(), /^BLOCKED at adopt #11: Pull request #11 is a draft, so nothing was reviewed or merged/); // prettier-ignore
  assert.deepEqual(draft.ran, []);
  assert.equal(flowNow()?.at, "publish");
});

test("a fix review of PR A is no re-check baseline of PR B: B gets a full review", async () => {
  // The review of an adopted run carries its PR; the move to Fix keeps it in sentToFix.
  const review = { head: sha(11), counts: { p0: 1, p1: 0, p2: 0, p3: 0 }, text: "## [P0] x" };
  const kept = reviewOfRun({ ok: false, steps: [], failed: null, ctx: { adopted: true, pr: 11, review } }); // prettier-ignore
  assert.equal(kept?.pr, 11);
  const fixed = applyMove({ issue: "159", at: "publish", triage: 0, fix: 0, review: kept }, "fix");
  const sent = "state" in fixed ? fixed.state?.sentToFix : undefined;
  assert.equal(sent?.pr, 11);
  /** @type {unknown[]} */ const asked = [];
  /** @typedef {Awaited<ReturnType<typeof import("./codex-tool.js").runPrReview>>} ReviewOut */
  const part = reviewPart(
    io(async () => ({ code: 1, stdout: "", stderr: "" })),
    {
      review: async (input) => (asked.push(input.sentToFix), /** @type {ReviewOut} */ (/** @type {unknown} */ ({ posted: true, verdict: "pass", head: String(input.head), text: "", receipt: "", findings: "" }))), // prettier-ignore
      send: () => {},
      sentToFix: () => sent,
    },
  );
  const ctx = (/** @type {number} */ pr) => ({ issue: "159", projectDir: "/p", mainDir: "/w/main", worktree: "/tmp/x", branch: `feat/${pr}`, ways: WAYS, howFar: "merged", pr, head: sha(pr), adopted: true }); // prettier-ignore
  await part.run(ctx(12));
  await part.run(ctx(11));
  assert.deepEqual(asked, [undefined, sent]);
  assert.equal(sentFor(sent, { ...ctx(12), adopted: false }), undefined);
  assert.equal(sentFor({ head: sha(1), findings: "" }, { ...ctx(12), adopted: false })?.head, sha(1)); // prettier-ignore
});

test("only the pull requests the owner saw are merged; a later citing one is named, not merged, and does not block the exit", async () => {
  // The card listed #12; #11 cites the issue too but was not on it.
  seed({ adopted: [12] });
  const r = rig();
  const out = await r.call();
  assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\./);
  assert.match(out, /\nPR #11 cites the issue and was not on the adopt card; adopt again to include it\.$/); // prettier-ignore
  assert.deepEqual(r.ran, ["review#12", "ci-wait#12", "merge#12", "cleanup"]);
  assert.equal(r.prs.get(11), "OPEN");
  assert.equal(flowNow()?.at, "waiting-proof");
});

test("a pull request retargeted away from the way's branch is blocked with a sentence; nothing runs", async () => {
  const r = rig({ pr: { baseRefName: "develop" } });
  assert.match(await r.call(), /^BLOCKED at adopt #11: Pull request #11 goes into develop, not main, the branch this project's pull requests go into, so nothing was reviewed or merged/); // prettier-ignore
  assert.deepEqual(r.ran, []);
});

test("an approved pull request retargeted since the card is read by its number: Publish blocks on it, the exit refuses", async () => {
  // #11 now goes into develop, so no list into main shows it; #12 is merged.
  const prs = new Map([[11, /** @type {const} */ ("OPEN")], [12, /** @type {const} */ ("MERGED")]]); // prettier-ignore
  const away = { unlisted: [11], view: { 11: { baseRefName: "develop" } } };
  const r = rig({ prs, ...away });
  assert.match(await r.call(), /^BLOCKED at adopt #11: Pull request #11 goes into develop, not main/); // prettier-ignore
  assert.deepEqual(r.ran, []);
  const op = /** @type {const} */ ({ op: "flow", issue: "159", to: "waiting-proof", _by: "publish" }); // prettier-ignore
  assert.match(String(store.applyTaskOp(op, NOW, {}, readers(prs, {}, away)).error), /the adopted pull request #11 into main is still open/); // prettier-ignore
  assert.equal(flowNow()?.at, "publish");
});

test("an unlisted newer open pull request blocks nothing: the approved one is merged, the exit passes, the newer one is named", async () => {
  seed({ adopted: [11] });
  const r = rig();
  const out = await r.call();
  assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\./);
  assert.match(out, /\nPR #12 cites the issue and was not on the adopt card; adopt again to include it\.$/); // prettier-ignore
  assert.deepEqual(r.ran, ["review#11", "ci-wait#11", "merge#11", "cleanup"]);
  assert.equal(r.prs.get(12), "OPEN");
});

test("#348: an adopted pull request merged by hand is reviewed in a temporary folder of its commit; its checks and merge count as done", async () => {
  const prs = new Map([[11, /** @type {const} */ ("MERGED")], [12, /** @type {const} */ ("OPEN")]]); // prettier-ignore
  const r = rig({ prs });
  const out = await r.call();
  assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\.\n- review #11: done\n- ci-wait #11: done\n- merge #11: done\n- review #12: done/); // prettier-ignore
  assert.deepEqual(r.ran, ["review#11", "ci-wait#11", "merge#11", "review#12", "ci-wait#12", "merge#12", "cleanup"]); // prettier-ignore
  const adds = r.calls.filter((c) => c[1] === "worktree" && c[2] === "add").map((c) => c.at(-1));
  assert.deepEqual(adds, [sha(11), sha(12)]);
  // Fetched by its pull request's ref with the target branch, never by its branch name.
  assert.ok(r.calls.some((c) => c.join(" ") === "git fetch -q origin refs/pull/11/head main"));
});

test("#348: a merged adopted pull request with a passed review is not reviewed again; a closed one is still dropped", async () => {
  seed({ adopted: [10, 11, 12] });
  const prs = new Map([[10, /** @type {const} */ ("CLOSED")], [11, /** @type {const} */ ("MERGED")], [12, /** @type {const} */ ("MERGED")]]); // prettier-ignore
  const r = rig({ prs, passed: [11] });
  const out = await r.call();
  assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\.\n- ci-wait #11: done\n- merge #11: done\n- review #12: done\n/); // prettier-ignore
  assert.deepEqual(r.ran, ["ci-wait#11", "merge#11", "review#12", "ci-wait#12", "merge#12", "cleanup"]); // prettier-ignore
});

test("#348: a refusal saved on a merged adopted pull request's head stands unchanged: nothing runs", async () => {
  const { blockedKey } = await import("../features/tasks/flow-blocked.js");
  const blocked = { key: blockedKey({ head: sha(11), code: "review-missing-commit" }), code: "review-missing-commit", text: "missing", part: "review #11", at: NOW }; // prettier-ignore
  seed({ adopted: [11], blocked });
  const r = rig({ prs: new Map([[11, /** @type {const} */ ("MERGED")]]) });
  assert.match(await r.call(), /^Nothing changed since the last refusal/);
  assert.deepEqual(r.ran, []);
});

test("#348: findings on a merged adopted pull request go to Fix", async () => {
  const prs = new Map([[11, /** @type {const} */ ("MERGED")], [12, /** @type {const} */ ("OPEN")]]); // prettier-ignore
  const r = rig({ prs, findings: [11] });
  assert.match(await r.call(), /^BACK TO FIX: review — P1: leak\./);
  assert.deepEqual(r.ran, ["review#11"]);
  assert.equal(flowNow()?.at, "fix");
});

test("a finished adoption ends: the exit of Publish drops `adopted`; a repair keeps it", () => {
  const at = { issue: "159", at: "publish", triage: 0, fix: 0, adopted: [11] };
  const out = applyMove(at, "waiting-proof");
  assert.equal("state" in out && out.state ? "adopted" in out.state : true, false);
  const fixed = applyMove(at, "fix");
  assert.deepEqual("state" in fixed ? fixed.state?.adopted : undefined, [11]);
});

test("a kept review is stored with its pull request and handed only to that one", async () => {
  const review = { head: sha(11), counts: { p0: 1, p1: 0, p2: 0, p3: 0 }, text: "## [P0] x", pr: 11 }; // prettier-ignore
  assert.equal("error" in writeReview("159", review), false);
  const kept = flowNow()?.review;
  assert.equal(kept?.pr, 11);
  const r = rig();
  await r.call();
  assert.equal(/** @type {{ pr?: number } | undefined} */ (r.reviews.get(11))?.pr, 11);
  assert.equal(r.reviews.get(12), undefined);
});
