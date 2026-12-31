// #159: the publish tool runs the Publish chain over fake parts and moves the real tasks store on
// a temp board (GAME_DIR set before the dynamic import): refusals write nothing; the route done →
// its exit; repair → Fix; blocked → a record, and the same refusal is not run again unchanged.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-publish-tool-");
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { clearPause, setPause } = await import("../features/tasks/pause.js");
const { blockedKey } = await import("../features/tasks/flow-blocked.js");
const { PART_ORDER } = await import("../features/tasks/publish-chain.js");
const { exitOf, NEXT_DEPLOY_TEXT } = await import("./publish-tool.js");
const { publishTool } = await import("./publish-run-test-support.js");
const { landingPoint } = await import("../../lib/stop-points.js");

/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
const NOW = "2026-12-10T10:00:00.000Z";
const HEAD = "a".repeat(40);
const dir = path.join(scratch, ".xenomoon");
const board = path.join(dir, "tasks.json");
const WAYS = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" });

/** The board with one flow task of #159. @param {Record<string, unknown>} [flow] */
function seed(flow = {}) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const f = { issue: "159", at: "publish", triage: 0, fix: 0, ...flow };
  const task = { id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: f }; // prettier-ignore
  writeFileSync(board, JSON.stringify([task]));
}
beforeEach(() => {
  seed();
});

/** The flow of the one task, read again from the board file. */
const fileFlow = () => /** @type {import("../../lib/types.js").FlowState} */ (store.readTasks()[0]?.flow); // prettier-ignore

/** Publish check readers (as tasks-store.publish.test.js): How far merged, the PR in `state`.
 * @param {"OPEN" | "MERGED"} state */
const readers = (state) => ({
  /** @param {string[]} args */
  gh: (args) => {
    if (args[0] === "issue") return JSON.stringify({ body: "How far: merged" });
    const mergeCommit = state === "MERGED" ? { oid: "m".repeat(40) } : null;
    return JSON.stringify([{ number: 7, title: "fix (#159)", body: "", state, baseRefName: "main", headRefName: "fix/159", headRefOid: HEAD, mergeCommit }]); // prettier-ignore
  },
  git: () => "",
  ways: () => WAYS,
  repo: () => "o/r",
  config: () => null,
});

/**
 * A tool over fake parts: every part goes through unless `fail` names it.
 * @param {{ fail?: Record<string, PartResult>, howFar?: string, head?: string, pr?: "OPEN" | "MERGED",
 *   locate?: typeof import("../cli/issue-tree.js").locateIssueTree, onRun?: (name: string) => void,
 *   ways?: import("../../lib/ways-of-working.js").WaysOfWorking, projectDir?: string,
 *   flow?: import("./publish-tool.js").PublishDeps["flow"], landed?: PartResult, notPassed?: boolean }} [o]
 * `notPassed` (#348): with no tree, no review passed on the merged commit (else the review's done check says one did). */
function rig(o = {}) {
  /** @type {string[]} */ const ran = [];
  /** @type {unknown[]} */ const sent = [];
  /** @type {Record<string, unknown>[]} */ const ctxs = [];
  const parts = Object.fromEntries(
    PART_ORDER.map((name) => [
      name,
      { name, run: (/** @type {Record<string, unknown>} */ ctx) => (ran.push(name), ctxs.push(ctx), o.onRun?.(name), o.fail?.[name] ?? { ok: true }) }, // prettier-ignore
    ]),
  );
  /** @type {any} */ (parts.review).done = (/** @type {Record<string, unknown>} */ ctx) => ctx.worktree === ctx.mainDir && !o.notPassed; // prettier-ignore
  // The deploy verdict after a run to the landing point (#201), when the test names one.
  if (o.landed) parts["deploy-landed"] = { name: "deploy-check", run: () => (ran.push("deploy-landed"), /** @type {PartResult} */ (o.landed)) }; // prettier-ignore
  /** @type {string[]} the git calls of a merged pull request's review with no tree (#348) */ const git = []; // prettier-ignore
  const deps = {
    adoptRun: async (/** @type {string} */ cmd, /** @type {string[]} */ args) => (git.push(`${cmd} ${args.join(" ")}`), { code: 0, stdout: "", stderr: "" }), // prettier-ignore
    projectDir: o.projectDir ?? scratch,
    ...(o.flow ? { flow: o.flow } : {}),
    locate: o.locate ?? (() => ({ worktree: "/w/159", branch: "fix/159", head: o.head ?? HEAD, main: "/w/main" })), // prettier-ignore
    readWays: () => o.ways ?? WAYS,
    readHowFar: () => /** @type {import("../cli/how-far.js").HowFar} */ (o.howFar ?? "merged"),
    parts,
    publishDeps: readers(o.pr ?? "MERGED"),
    now: () => NOW,
  };
  const t = publishTool((m) => void sent.push(m), deps);
  /** @param {{ issue: number | string, retry?: boolean }} input */
  const call = async (input) => {
    const r = await t.handler({ retry: undefined, ...input }, {});
    return /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";
  };
  return { ran, sent, ctxs, call, git };
}

const BLOCK = { blocked: "merge-refused", text: "merge refused: base branch policy" };

test("refused before anything runs: no flow task, not at Publish, no worktree; nothing written", async () => {
  const before = readFileSync(board, "utf8");
  const a = rig();
  assert.match(await a.call({ issue: 160 }), /^publish refused: #160 has no open flow task\. Nothing was run\./); // prettier-ignore
  const b = rig({ locate: () => ({ error: "there is no worktree at /w/159" }), pr: "OPEN" });
  assert.match(await b.call({ issue: 159 }), /^publish refused: the work of #159 cannot be found: there is no worktree at \/w\/159\. Nothing was run\.$/); // prettier-ignore
  seed({ at: "build" });
  const atBuild = readFileSync(board, "utf8");
  const c = rig();
  assert.match(
    await c.call({ issue: 159 }),
    /^publish refused: #159 is at Build, not at Publish\./,
  );
  assert.equal(readFileSync(board, "utf8"), atBuild);
  assert.deepEqual([...a.ran, ...b.ran, ...c.ran], []);
  assert.deepEqual([...a.sent, ...b.sent, ...c.sent], []);
  assert.notEqual(before, atBuild);
});

test("#265: two open flows with the number, or a repo key outside a multi-repo project: refused with the resolver's reason, nothing runs", async () => {
  const flow = (/** @type {string} */ id, /** @type {string} */ issue) => ({ id, title: `${issue} · Publish`, owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: { issue, at: "publish", triage: 0, fix: 0 } }); // prettier-ignore
  writeFileSync(board, JSON.stringify([flow("t1", "x#159"), flow("t2", "y#159")]));
  const a = rig();
  assert.match(await a.call({ issue: "#159" }), /^publish refused: issue #159 names 2 open flows \(x#159, y#159\)\..* Nothing was run\.$/); // prettier-ignore
  assert.match(await a.call({ issue: "x#159" }), /^publish refused: issue "x#159" names a repo, and this project is not a multi-repo project\..* Nothing was run\.$/); // prettier-ignore
  assert.deepEqual(a.ran, []);
});

test("paused: refused with the pause line, nothing runs, nothing written", async () => {
  setPause(scratch, NOW);
  const before = readFileSync(board, "utf8");
  const r = rig();
  assert.match(await r.call({ issue: 159 }), /^the publish tool refused: the owner's pause is on since 2026-12-10T10:00:00\.000Z/); // prettier-ignore
  assert.deepEqual(r.ran, []);
  assert.deepEqual(r.sent, []);
  assert.equal(readFileSync(board, "utf8"), before);
});

test("route done to its last point → Waiting for the proof, broadcast, steps listed", async () => {
  const r = rig();
  const out = await r.call({ issue: 159 });
  assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\.\n- push: done\n- pull-request: done/); // prettier-ignore
  assert.equal(fileFlow().at, "waiting-proof");
  assert.deepEqual(r.ran, ["push", "pull-request", "review", "ci-wait", "merge", "cleanup"]);
  // The publish "done" line comes after the broadcast (#200).
  const sent = /** @type {{ type: string, tasks: { flow?: { at: string } }[] }[]} */ (r.sent);
  const last = sent.filter((m) => m.type === "tasks").at(-1);
  assert.ok(last);
  assert.equal(last.type, "tasks");
  assert.equal(last.tasks[0]?.flow?.at, "waiting-proof");
});

test("How far stops before the route's end (pull request) → Ready, not published", async () => {
  const r = rig({ howFar: "pr" });
  const out = await r.call({ issue: 159 });
  assert.match(out, /^PUBLISHED: #159 is now at Ready, not published\./);
  assert.deepEqual(r.ran, ["push", "pull-request"]);
  assert.equal(fileFlow().at, "ready-not-published");
  assert.equal(exitOf(WAYS, "merged"), "waiting-proof");
  assert.equal(exitOf(null, "merged"), "ready-not-published");
  const ci = /** @type {const} */ ({ ...WAYS, goLive: "ci" });
  assert.equal(exitOf(ci, "live"), "waiting-proof");
  assert.equal(exitOf(ci, "merged"), "ready-not-published");
});

test("goLive ci (#201): How far at the landing point → Ready, not published, no deploy check, next-deploy sentence", async () => {
  const r = rig({ ways: { ...WAYS, goLive: "ci" }, howFar: "merged" });
  const out = await r.call({ issue: 159 });
  assert.ok(out.startsWith(`PUBLISHED: #159 is now at Ready, not published. ${NEXT_DEPLOY_TEXT}\n`), out); // prettier-ignore
  assert.deepEqual(r.ran, ["push", "pull-request", "review", "ci-wait", "merge", "cleanup"]);
  assert.equal(fileFlow().at, "ready-not-published");
  const none = await rig({ howFar: "pr" }).call({ issue: 159 });
  assert.doesNotMatch(none, /next scheduled deploy/);
});

test("goLive ci (#201): at the landing point the deploy verdict decides the exit", async () => {
  const ci = { ways: { ...WAYS, goLive: /** @type {const} */ ("ci") }, howFar: "merged" };
  const done = rig({ ...ci, landed: { ok: true } });
  assert.match(await done.call({ issue: 159 }), /^PUBLISHED: #159 is now at Waiting for the proof\.\n/); // prettier-ignore
  assert.equal(done.ran.at(-1), "deploy-landed");
  assert.equal(fileFlow().at, "waiting-proof");
  seed();
  const waiting = rig({ ...ci, landed: { blocked: "deploy-waiting", text: "#159 is not deployed yet" } }); // prettier-ignore
  assert.ok((await waiting.call({ issue: 159 })).startsWith(`PUBLISHED: #159 is now at Ready, not published. ${NEXT_DEPLOY_TEXT}\n`)); // prettier-ignore
  assert.equal(fileFlow().at, "ready-not-published");
  seed();
  const other = "The deploy run of bbbbbbb failed at \"deploy\": https://x/runs/9. It is not the commit #159 landed with (aaaaaaa)"; // prettier-ignore
  const elsewhere = await rig({ ...ci, landed: { blocked: "deploy-other-commit", text: other } }).call({ issue: 159 }); // prettier-ignore
  assert.ok(elsewhere.startsWith(`PUBLISHED: #159 is now at Ready, not published. ${other}. ${NEXT_DEPLOY_TEXT}\n`), elsewhere); // prettier-ignore
  assert.equal(fileFlow().blocked, undefined);
  seed();
  const red = await rig({ ...ci, landed: { repair: true, text: "The deploy run of aaaaaaa failed" } }).call({ issue: 159 }); // prettier-ignore
  assert.match(red, /^BACK TO FIX: deploy-check — The deploy run of aaaaaaa failed\./);
  assert.equal(fileFlow().at, "fix");
});

test("goLive ci (#201): back from Ready, not published with its tree gone, a deployed issue goes to Waiting for the proof", async () => {
  seed({ at: "ready-not-published" });
  const moved = store.applyTaskOp({ op: "flow", issue: "159", to: "publish" }, NOW);
  assert.equal(moved.error, undefined);
  const r = rig({ ways: { ...WAYS, goLive: "ci" }, howFar: "merged", landed: { ok: true }, locate: () => ({ error: "there is no worktree at /w/159", main: "/w/main" }) }); // prettier-ignore
  assert.match(await r.call({ issue: 159 }), /^PUBLISHED: #159 is now at Waiting for the proof\./);
  assert.deepEqual(r.ran, ["cleanup", "deploy-landed"]);
  assert.equal(fileFlow().at, "waiting-proof");
});

test("the store refuses the exit → blocked exit-refused, still at Publish", async () => {
  const r = rig({ pr: "OPEN" });
  const out = await r.call({ issue: 159 });
  assert.match(out, /^BLOCKED at move to Waiting for the proof: op "flow" refused: .*not merged.*Do not retry/s); // prettier-ignore
  assert.equal(fileFlow().at, "publish");
  assert.equal(fileFlow().blocked?.code, "exit-refused");
  assert.equal(fileFlow().blocked?.key, blockedKey({ head: HEAD, code: "exit-refused" }));
});

test("a recorded exit-refused is tried again on the same head without retry", async () => {
  await rig({ pr: "OPEN" }).call({ issue: 159 });
  assert.equal(fileFlow().blocked?.code, "exit-refused");
  const r = rig();
  assert.match(await r.call({ issue: 159 }), /^PUBLISHED: #159 is now at Waiting for the proof\./);
  assert.deepEqual(r.ran, ["push", "pull-request", "review", "ci-wait", "merge", "cleanup"]);
  assert.equal(fileFlow().blocked, undefined);
});

test("develop way: the second merge refused → an ordinary BLOCKED with the verb's text", async () => {
  const ways = /** @type {const} */ ({ way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" }); // prettier-ignore
  const text = "merge refused: no Codex review receipt on pull request #8 (develop → main)";
  const r = rig({ ways, howFar: "merged-main", fail: { "merge-main": { blocked: "merge-main-refused", text } } }); // prettier-ignore
  const out = await r.call({ issue: 159 });
  assert.match(out, /^BLOCKED at merge-main: merge refused: no Codex review receipt on pull request #8 \(develop → main\)\. Tell the owner this once/); // prettier-ignore
  assert.match(
    out,
    /\n- merge: done\n- pull-request-main: done\n- review-main: done\n- merge-main: failed$/,
  );
  assert.equal(fileFlow().at, "publish");
  assert.equal(fileFlow().blocked?.code, "merge-main-refused");
  assert.equal(fileFlow().blocked?.part, "merge-main");
});

test("repair → one free move to Fix, no count spent, no blocked record", async () => {
  seed({ blocked: { key: `${"b".repeat(40)}:merge-refused`, code: "merge-refused", text: "old", part: "merge", at: NOW } }); // prettier-ignore
  const r = rig({ fail: { review: { repair: true, text: "P1: data leak" } } });
  const out = await r.call({ issue: 159 });
  assert.match(out, /^BACK TO FIX: review — P1: data leak\. Dispatch the fix, then call publish again\.\n- push: done\n- pull-request: done\n- review: failed$/); // prettier-ignore
  assert.equal(fileFlow().at, "fix");
  assert.deepEqual({ fix: fileFlow().fix, prFix: fileFlow().prFix, fixBy: fileFlow().fixBy }, { fix: 0, prFix: 0, fixBy: "free" }); // prettier-ignore
  assert.equal(fileFlow().blocked, undefined);
});

test("repair with both fix counts used → still a free move to Fix: not counted, never refused", async () => {
  seed({ fix: 3, prFix: 3 });
  const r = rig({ fail: { "ci-wait": { repair: true, text: "checks failed: test" } } });
  const out = await r.call({ issue: 159 });
  assert.match(
    out,
    /^BACK TO FIX: ci-wait — checks failed: test\. Dispatch the fix, then call publish again\./,
  );
  assert.deepEqual({ at: fileFlow().at, fix: fileFlow().fix, prFix: fileFlow().prFix, fixBy: fileFlow().fixBy }, { at: "fix", fix: 3, prFix: 3, fixBy: "free" }); // prettier-ignore
});

test("blocked → record saved, still at Publish; same head again → no part runs", async () => {
  const r = rig({ fail: { merge: BLOCK } });
  const out = await r.call({ issue: 159 });
  assert.match(out, /^BLOCKED at merge: merge refused: base branch policy\. Tell the owner this once, in these words\. Do not retry/); // prettier-ignore
  assert.match(out, /\n- merge: failed$/);
  assert.equal(fileFlow().at, "publish");
  assert.deepEqual(fileFlow().blocked, { key: blockedKey({ head: HEAD, code: "merge-refused" }), code: "merge-refused", text: BLOCK.text, part: "merge", at: NOW }); // prettier-ignore
  const again = rig({ fail: { merge: BLOCK } });
  assert.match(await again.call({ issue: 159 }), /^Nothing changed since the last refusal \(merge\): merge refused: base branch policy\n/); // prettier-ignore
  assert.deepEqual(again.ran, []);
  assert.deepEqual(again.sent, []);
});

test("blocked, then retry: true → the parts run again", async () => {
  await rig({ fail: { merge: BLOCK } }).call({ issue: 159 });
  const r = rig({ fail: { merge: BLOCK } });
  await r.call({ issue: 159, retry: true });
  assert.ok(r.ran.includes("merge"), r.ran.join(","));
});

test("blocked, then a new head → the parts run; the record is replaced, then dropped by the exit", async () => {
  await rig({ fail: { merge: BLOCK } }).call({ issue: 159 });
  const head2 = "c".repeat(40);
  const r = rig({ fail: { merge: BLOCK }, head: head2 });
  await r.call({ issue: 159 });
  assert.ok(r.ran.includes("merge"));
  assert.equal(fileFlow().blocked?.key, blockedKey({ head: head2, code: "merge-refused" }));
  const passes = rig({ head: "d".repeat(40) });
  assert.match(await passes.call({ issue: 159 }), /^PUBLISHED/);
  assert.equal(fileFlow().blocked, undefined);
});

test("a recorded ci- wait that ran out is tried again without retry", async () => {
  const ci = { blocked: "ci-time-limit", text: "checks still running after 1200 s" };
  await rig({ fail: { "ci-wait": ci } }).call({ issue: 159 });
  assert.equal(fileFlow().blocked?.code, "ci-time-limit");
  const r = rig({ fail: { "ci-wait": ci } });
  await r.call({ issue: 159 });
  assert.ok(r.ran.includes("ci-wait"), r.ran.join(","));
});

test("the wait for the pushed commit ran out: the answer says call publish again, no owner retry; the next call runs (#163)", async () => {
  const late = { blocked: "pr-head-time-limit", text: "GitHub still shows commit bbbbbbbbbbbb as the head of the pull request of fix/159, not the pushed commit aaaaaaaaaaaa, after the 120 s wait. Nothing was reviewed or merged; the session may call publish again" }; // prettier-ignore
  const said = await rig({ fail: { "pull-request": late } }).call({ issue: 159 });
  assert.match(said, /^BLOCKED at pull-request: GitHub still shows commit bbbbbbbbbbbb/);
  assert.match(said, /Call publish again/);
  assert.doesNotMatch(said, /Do not retry|Tell the owner/);
  const r = rig();
  assert.match(await r.call({ issue: 159 }), /^PUBLISHED/);
  assert.ok(r.ran.includes("pull-request"), r.ran.join(","));
});

test("a How far that allows no step is refused, nothing written", async () => {
  const before = readFileSync(board, "utf8");
  const r = rig({ howFar: "none" });
  assert.match(await r.call({ issue: 159 }), /^publish refused: How far of #159 is "none", which allows no publish step/); // prettier-ignore
  assert.deepEqual(r.ran, []);
  assert.equal(readFileSync(board, "utf8"), before);
});

const GONE = { error: "there is no worktree at /w/159", main: "/w/main" };
const LIVE = /** @type {const} */ ({ ...WAYS, goLive: "ci" });

test("tree gone, branch still on origin: deploy check and cleanup run in the main checkout; cleanup blocks, not moved", async () => {
  await rig({ pr: "OPEN" }).call({ issue: 159 });
  assert.equal(fileFlow().blocked?.code, "exit-refused");
  const left = { blocked: "cleanup-left", text: "Left after issuekit cleanup --apply:\n  • branch fix/159 is still on origin" }; // prettier-ignore
  const gone = rig({ locate: () => GONE, ways: LIVE, howFar: "live", fail: { cleanup: left } });
  assert.match(await gone.call({ issue: 159 }), /^BLOCKED at cleanup: Left after issuekit cleanup --apply:\n {2}• branch fix\/159 is still on origin\./); // prettier-ignore
  assert.deepEqual(gone.ran, ["deploy-check", "cleanup"]);
  // The head of the verified pull request goes along, so cleanup can mark the issue landed (#334).
  assert.deepEqual(gone.ctxs.map((c) => [c.mainDir, c.worktree, c.branch, c.pr, c.head]), [["/w/main", "/w/main", "fix/159", 7, HEAD], ["/w/main", "/w/main", "fix/159", 7, HEAD]]); // prettier-ignore
  assert.equal(fileFlow().at, "publish");
  assert.deepEqual(fileFlow().blocked, { key: blockedKey({ head: HEAD, code: "cleanup-left" }), code: "cleanup-left", text: left.text, part: "cleanup", at: NOW }); // prettier-ignore
});

test("tree gone, the deploy failed: BACK TO FIX; deploy green and cleanup clean: moved to its exit", async () => {
  const red = rig({ locate: () => GONE, ways: LIVE, howFar: "live", fail: { "deploy-check": { repair: true, text: "the deploy failed" } } }); // prettier-ignore
  assert.match(await red.call({ issue: 159 }), /^BACK TO FIX: deploy-check — the deploy failed\./);
  assert.deepEqual(red.ran, ["deploy-check"]);
  assert.equal(fileFlow().at, "fix");
  seed();
  const ok = rig({ locate: () => GONE, ways: LIVE, howFar: "live" });
  assert.match(await ok.call({ issue: 159 }), /^PUBLISHED: #159 is now at Waiting for the proof\.\n- deploy-check: done\n- cleanup: done\nStart the proof now: #159 /); // prettier-ignore
  assert.equal(fileFlow().at, "waiting-proof");
});

test("#348: tree gone, no passed review on the merged commit: the review runs first; its findings answer FINDINGS, then go to Fix; no cleanup", async () => {
  const f1 = { id: "F1", severity: /** @type {const} */ ("P1"), title: "token leak", text: "## [P1] token leak\n- what: it leaks.\n" }; // prettier-ignore
  const review = { head: HEAD, counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: f1.text, findings: [f1] }; // prettier-ignore
  const fix = {
    review: { repair: /** @type {const} */ (true), text: "P1: leak", facts: { review } },
  };
  const first = rig({ locate: () => GONE, notPassed: true, fail: fix });
  assert.match(await first.call({ issue: 159 }), /^FINDINGS: the review of commit aaaaaaaaaaaa found P0 0 · P1 1\./); // prettier-ignore
  assert.deepEqual(first.ran, ["review"]);
  assert.ok(first.git.includes("git fetch -q origin refs/pull/7/head main"), first.git.join("\n"));
  assert.equal(fileFlow().at, "publish");
  // The next call: the review part answers with the kept review (its "fix" receipt), as reviewPart does.
  const kept = fileFlow().review;
  assert.equal(kept?.asked, true);
  const second = rig({ locate: () => GONE, notPassed: true, fail: { review: { repair: true, text: "P1: leak", facts: { review: kept } } } }); // prettier-ignore
  assert.match(await second.call({ issue: 159 }), /^BACK TO FIX: review — /);
  assert.deepEqual(second.ran, ["review"]);
  assert.equal(fileFlow().at, "fix");
});

test("tree gone and the pull request still open: refused, nothing runs or is written", async () => {
  const before = readFileSync(board, "utf8");
  const r = rig({ locate: () => GONE, ways: LIVE, pr: "OPEN" });
  assert.match(await r.call({ issue: 159 }), /^publish refused: the work of #159 cannot be found: there is no worktree at \/w\/159; its pull request #7 is not merged\. Nothing was run\./); // prettier-ignore
  assert.deepEqual(r.ran, []);
  assert.equal(readFileSync(board, "utf8"), before);
});

test("tree gone and the main checkout unknown: the plain refusal, nothing runs or is written", async () => {
  const before = readFileSync(board, "utf8");
  const r = rig({ locate: () => ({ error: "there is no worktree at /w/159" }), ways: LIVE });
  assert.equal(await r.call({ issue: 159 }), "publish refused: the work of #159 cannot be found: there is no worktree at /w/159. Nothing was run."); // prettier-ignore
  assert.deepEqual(r.ran, []);
  assert.equal(readFileSync(board, "utf8"), before);
});

test("retry: true clears the old refusal before the chain; paused between parts, continue goes on", async () => {
  await rig({ fail: { merge: BLOCK } }).call({ issue: 159 });
  assert.equal(fileFlow().blocked?.code, "merge-refused");
  const r = rig({ onRun: (name) => void (name === "ci-wait" && setPause(scratch, NOW)) });
  assert.match(await r.call({ issue: 159, retry: true }), /^the publish tool refused: the owner's pause is on/); // prettier-ignore
  assert.equal(fileFlow().blocked, undefined);
  clearPause(scratch);
  const again = rig();
  assert.match(await again.call({ issue: 159 }), /^PUBLISHED/);
  assert.ok(again.ran.includes("merge"));
});

test("a pause set while the chain runs stops it before the next part; nothing written; continue goes on", async () => {
  const before = readFileSync(board, "utf8");
  const r = rig({ onRun: (name) => void (name === "ci-wait" && setPause(scratch, NOW)) });
  const out = await r.call({ issue: 159 });
  assert.match(out, /^the publish tool refused: the owner's pause is on since 2026-12-10T10:00:00\.000Z.*\nThe parts done stay done; after the owner's "continue", call publish again\.\n/s); // prettier-ignore
  assert.match(out, /- ci-wait: done\n- merge: failed$/);
  assert.deepEqual(r.ran, ["push", "pull-request", "review", "ci-wait"]);
  assert.equal(readFileSync(board, "utf8"), before);
  clearPause(scratch);
  const again = rig();
  assert.match(await again.call({ issue: 159 }), /^PUBLISHED/);
  assert.ok(again.ran.includes("merge"));
});

test("a permanent deploy refusal is not run again unchanged; only a listed wait or read is", async () => {
  const refusedCheck = { blocked: "deploy-check-refused", text: "deploy-check needs --workflow <file.yml>" }; // prettier-ignore
  const ways = /** @type {const} */ ({ ...WAYS, goLive: "ci" });
  const howFar = "live";
  await rig({ ways, howFar, fail: { "deploy-check": refusedCheck } }).call({ issue: 159 });
  assert.equal(fileFlow().blocked?.code, "deploy-check-refused");
  const again = rig({ ways, howFar, fail: { "deploy-check": refusedCheck } });
  assert.match(await again.call({ issue: 159 }), /^Nothing changed since the last refusal \(deploy-check\): deploy-check needs --workflow/); // prettier-ignore
  assert.deepEqual(again.ran, []);
  const other = { blocked: "deploy-other-commit", text: "another commit's deploy failed" };
  await rig({ ways, howFar, fail: { "deploy-check": other } }).call({ issue: 159, retry: true });
  const wait = rig({ ways, howFar, fail: { "deploy-check": other } });
  await wait.call({ issue: 159 });
  assert.ok(wait.ran.includes("deploy-check"), wait.ran.join(","));
});

/** The install's sync hold in `root` (repo-sync.js recordSyncHold's file). @param {string} root */
function setHold(root) {
  mkdirSync(path.join(root, ".xenomoon"), { recursive: true });
  const file = path.join(root, ".xenomoon", "sync-hold.json");
  writeFileSync(file, JSON.stringify({ version: 1, entries: [] }));
  return file;
}
const HELD = /^the publish tool refused: the install's sync hold is set \(([^)]+)\)/;
const NOT_SAVED =
  /The parts done stay done; when the owner has cleared the hold, call publish again\./;

test("sync hold: refused naming the hold file, nothing runs, no move, nothing written", async () => {
  const file = setHold(scratch);
  const before = readFileSync(board, "utf8");
  const r = rig();
  const out = await r.call({ issue: 159 });
  assert.equal(HELD.exec(out)?.[1], file);
  assert.match(out, /Nothing was run\.$/);
  assert.deepEqual(r.ran, []);
  assert.deepEqual(r.sent, []);
  assert.equal(readFileSync(board, "utf8"), before);
});

test("sync hold only at the workspace root, server bound to a child repo: refused", async () => {
  const root = testTempDir("xeno-publish-ws-");
  const child = path.join(root, "app");
  mkdirSync(child, { recursive: true });
  setHold(root);
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: [{ name: "app", path: "app", remote: "git@example.com:o/app.git" }] })); // prettier-ignore
  const r = rig({ projectDir: child });
  const out = await r.call({ issue: 159 });
  assert.equal(HELD.exec(out)?.[1], path.join(root, ".xenomoon", "sync-hold.json"));
  assert.deepEqual(r.ran, []);
});

test("a sync hold set between parts stops before the next part; no blocked record, no move", async () => {
  const before = readFileSync(board, "utf8");
  const r = rig({ onRun: (name) => void (name === "review" && setHold(scratch)) });
  const out = await r.call({ issue: 159 });
  assert.match(out, HELD);
  assert.match(out, NOT_SAVED);
  assert.match(out, /- review: done\n- ci-wait: failed$/);
  assert.deepEqual(r.ran, ["push", "pull-request", "review"]);
  assert.equal(readFileSync(board, "utf8"), before);
});

test("a sync hold set during the last part: sync-hold before the exit move, no blocked record", async () => {
  const before = readFileSync(board, "utf8");
  const r = rig({ onRun: (name) => void (name === "cleanup" && setHold(scratch)) });
  const out = await r.call({ issue: 159 });
  assert.match(out, HELD);
  assert.match(out, NOT_SAVED);
  assert.match(out, /- cleanup: done$/);
  assert.equal(readFileSync(board, "utf8"), before);
  assert.equal(fileFlow().at, "publish");
});

test("the exit move refused because the hold appeared during it: sync-hold, no blocked record", async () => {
  const before = readFileSync(board, "utf8");
  const flow = () => (setHold(scratch), { list: store.readTasks(), error: "move refused: the install's sync hold is set" }); // prettier-ignore
  const r = rig({ flow });
  const out = await r.call({ issue: 159 });
  assert.match(out, HELD);
  assert.match(out, NOT_SAVED);
  assert.equal(readFileSync(board, "utf8"), before);
  assert.equal(fileFlow().blocked, undefined);
});

test("a sync hold set during the last part: the exit move is not even asked", async () => {
  let asked = 0;
  const flow = () => (asked++, { list: store.readTasks() });
  const r = rig({ flow, onRun: (name) => void (name === "cleanup" && setHold(scratch)) });
  const out = await r.call({ issue: 159 });
  assert.match(out, HELD);
  assert.equal(asked, 0);
});

test("a part that fails while the sync hold appears: sync-hold, no move to Fix, no blocked record", async () => {
  const before = readFileSync(board, "utf8");
  const onRun = (/** @type {string} */ name) => void (name === "ci-wait" && setHold(scratch));
  const red = rig({ onRun, fail: { "ci-wait": { repair: true, text: "checks failed: test" } } });
  const out = await red.call({ issue: 159 });
  assert.match(out, HELD);
  assert.match(out, NOT_SAVED);
  assert.equal(readFileSync(board, "utf8"), before);
  const stuck = rig({ fail: { merge: BLOCK } });
  assert.match(await stuck.call({ issue: 159 }), HELD);
  assert.equal(fileFlow().blocked, undefined);
});

test("exitOf (#201): under goLive ci only live is Waiting for the proof; under none the landing point still is, on every way", () => {
  for (const way of /** @type {const} */ (["push-to-main", "pr-into-main", "pr-into-develop"])) {
    const base = {
      way,
      main: "main",
      ...(way === "pr-into-develop" ? { develop: "develop" } : {}),
    };
    const ci = /** @type {import("../../lib/ways-of-working.js").WaysOfWorking} */ ({ ...base, goLive: "ci" }); // prettier-ignore
    const none = /** @type {import("../../lib/ways-of-working.js").WaysOfWorking} */ ({ ...base, goLive: "none" }); // prettier-ignore
    const land = landingPoint(ci);
    assert.equal(exitOf(ci, "live"), "waiting-proof", way);
    assert.equal(exitOf(ci, land), "ready-not-published", way);
    assert.equal(exitOf(none, land), "waiting-proof", way);
    assert.equal(exitOf(none, "live"), "waiting-proof", `${way} legacy live`);
    assert.equal(exitOf(none, "commit"), "ready-not-published", way);
  }
});

test("(#320) a cleanup that only warns: the issue goes on, the answer and the task's note carry the warning; a later publish without one clears it", async () => {
  const note = "removed local branch fix/159";
  const warn = "worktree /w/159 stays: it is locked\nbranch fix/159 is still on origin: x";
  const said = await rig({ fail: { cleanup: { ok: true, note, warn } } }).call({ issue: 159 });
  assert.match(said, /^PUBLISHED: #159 is now at Waiting for the proof\./);
  assert.ok(said.includes("- cleanup: done\n  removed local branch fix/159\n  WARNING: worktree /w/159 stays: it is locked\n  WARNING: branch fix/159 is still on origin: x"), said); // prettier-ignore
  assert.equal(fileFlow().at, "waiting-proof");
  assert.equal(fileFlow().blocked, undefined);
  const [task] = store.readTasks();
  assert.equal(task?.note, "Cleanup left: worktree /w/159 stays: it is locked; branch fix/159 is still on origin: x"); // prettier-ignore
  writeFileSync(board, JSON.stringify([{ ...task, flow: { ...task?.flow, at: "publish" } }]));
  assert.match(await rig().call({ issue: 159 }), /^PUBLISHED/);
  assert.equal(store.readTasks()[0]?.note, "");
});
