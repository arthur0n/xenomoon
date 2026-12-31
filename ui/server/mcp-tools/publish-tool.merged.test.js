// #348: Publish of a pull request merged by hand. The real CI wait and merge parts over a stand-in
// gh, the other parts fakes; a real store on a temp board (GAME_DIR set before the dynamic import).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-publish-merged-");
process.env.GAME_DIR = scratch;
const { HELD_LABEL_READ, NO_HELD_LABEL, fail, fakeRun, never, ok } = await import("./publish-parts.fixture.js"); // prettier-ignore
const store = await import("../features/tasks/tasks-store.js");
const { PART_ORDER } = await import("../features/tasks/publish-chain.js");
const { makeParts } = await import("./publish-parts.js");
const { publishTool } = await import("./publish-run-test-support.js");

/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
const NOW = "2026-12-31T10:00:00.000Z";
const HEAD = "a".repeat(40);
const WAYS = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" });
const MERGED_READ =
  "gh pr view 7 --json state,headRefOid,headRefName,baseRefName,isCrossRepository";
const RED = /** @type {[string, import("./publish-parts.io.js").RunOut][]} */ ([["gh pr checks 7 --watch", fail("", "X pages")], ["gh pr checks 7 --json name,bucket,link", ok(JSON.stringify([{ name: "pages", bucket: "fail" }]))]]); // prettier-ignore
const GONE = { error: "there is no worktree at /w/159", main: "/w/main" };

beforeEach(() => {
  const dir = path.join(scratch, ".xenomoon");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "159", at: "publish", triage: 0, fix: 0 };
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([{ id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }])); // prettier-ignore
});
const at = () => store.readTasks()[0]?.flow?.at;

/** Publish check readers: How far merged, pull request #7 in `state` at HEAD. @param {"OPEN" | "MERGED"} state */
const readers = (state) => ({
  /** @param {string[]} args */
  gh: (args) => (args[0] === "issue" ? JSON.stringify({ body: "How far: merged" }) : JSON.stringify([{ number: 7, title: "fix (#159)", body: "", state, baseRefName: "main", headRefName: "fix/159", headRefOid: HEAD, mergeCommit: state === "MERGED" ? { oid: "m".repeat(40) } : null }])), // prettier-ignore
  git: () => "",
  ways: () => WAYS,
  repo: () => "o/r",
  config: () => null,
});

/** The tool: fake parts that go through (pull-request names #7 at HEAD), over them `parts`; `git`
 * answers the git calls of a review with no tree. @param {{ parts?: Record<string, ChainPart>,
 *   state?: "OPEN" | "MERGED", tree?: boolean, git?: (args: string[]) => number }} [o] */
function rig(o = {}) {
  /** @type {string[]} */ const ran = [];
  /** @type {string[]} */ const git = [];
  /** @type {Record<string, unknown>[]} */ const ctxs = [];
  const facts = (/** @type {string} */ n) => (n === "pull-request" ? { facts: { pr: 7, head: HEAD } } : {}); // prettier-ignore
  /** @type {Record<string, ChainPart>} */
  const parts = Object.fromEntries(PART_ORDER.map((n) => [n, { name: n, run: (ctx) => (ran.push(n), ctxs.push(ctx), { ok: /** @type {const} */ (true), ...facts(n) }) }])); // prettier-ignore
  Object.assign(parts, o.parts);
  /** @type {import("./publish-parts.io.js").Run} */
  const adoptRun = async (cmd, args) => (git.push(`${cmd} ${args.join(" ")}`), { code: o.git?.(args) ?? 0, stdout: "", stderr: "" }); // prettier-ignore
  const tree = { worktree: "/w/159", branch: "fix/159", head: HEAD, main: "/w/main" };
  const deps = { projectDir: scratch, locate: () => (o.tree === false ? GONE : tree), readWays: () => WAYS, readHowFar: () => /** @type {const} */ ("merged"), parts, publishDeps: readers(o.state ?? "MERGED"), adoptRun, now: () => NOW }; // prettier-ignore
  const t = publishTool(() => {}, deps);
  const call = async () => /** @type {{ content: { text: string }[] }} */ (await t.handler({ issue: 159, retry: undefined }, {})).content[0]?.text ?? ""; // prettier-ignore
  return { ran, git, ctxs, call };
}

/** The real ci-wait and merge parts over a stand-in gh. @param {[string, import("./publish-parts.io.js").RunOut | import("./publish-parts.io.js").RunOut[]][]} rules */
function realTail(rules) {
  const f = fakeRun([...rules, [HELD_LABEL_READ, NO_HELD_LABEL]]);
  const made = makeParts(/** @type {any} */ ({ run: f.run, review: never, waitForRunId: never }));
  const reviewed = { name: "review", run: () => ({ ok: /** @type {const} */ (true), facts: { reviewed: { head: HEAD, verdict: "pass" } } }) }; // prettier-ignore
  return { f, parts: { review: reviewed, "ci-wait": /** @type {ChainPart} */ (made["ci-wait"]), merge: /** @type {ChainPart} */ (made.merge) } }; // prettier-ignore
}
const merged = ok(JSON.stringify({ state: "MERGED", headRefOid: HEAD }));
const open = ok(JSON.stringify({ state: "OPEN", headRefOid: HEAD }));

test("merged by hand at the published commit with a red check: one call reaches Waiting for the proof", async () => {
  const tail = realTail([[MERGED_READ, merged], ...RED]);
  const out = await rig({ parts: tail.parts }).call();
  assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\./);
  assert.match(out, /\n- ci-wait: done\n {2}pull request #7 is already merged at this commit; its checks do not count\n- merge: already done\n/); // prettier-ignore
  assert.equal(
    tail.f.calls.some((c) => c.startsWith("gh pr checks")),
    false,
    "no check is read",
  );
  assert.equal(at(), "waiting-proof");
});

test("still open with a red check: back to Fix, nothing merged", async () => {
  const tail = realTail([[MERGED_READ, open], ...RED, ["issuekit pr merge", ok("merged")]]);
  const out = await rig({ parts: tail.parts, state: "OPEN" }).call();
  assert.match(out, /^BACK TO FIX: ci-wait — The checks of pull request #7 failed: pages\./);
  assert.equal(
    tail.f.calls.some((c) => c.startsWith("issuekit pr merge")),
    false,
  );
  assert.equal(at(), "fix");
});

test("merged at another commit: BLOCKED at merge, nothing merged; the session may call again after bringing that commit in", async () => {
  const other = ok(JSON.stringify({ state: "MERGED", headRefOid: "b".repeat(40) }));
  const green = /** @type {[string, import("./publish-parts.io.js").RunOut]} */ (["gh pr checks 7 --watch", ok("✓ pages")]); // prettier-ignore
  const tail = realTail([[MERGED_READ, other], green, ["issuekit pr merge", ok("merged")]]);
  const out = await rig({ parts: tail.parts }).call();
  assert.match(out, /^BLOCKED at merge: Pull request #7 was merged at commit bbbbbbbbbbbb, not at the reviewed commit aaaaaaaaaaaa\. .*`git fetch origin refs\/pull\/7\/head`.* Call publish again when you are ready; the owner's retry is not needed\./); // prettier-ignore
  assert.equal(
    tail.f.calls.some((c) => c.startsWith("issuekit pr merge")),
    false,
  );
  assert.equal(at(), "publish");
});

test("tree gone, a passed review on the merged commit drops the kept review, as with a tree", async () => {
  const { writeReview } = await import("../features/tasks/tasks-store.review.js");
  writeReview("159", { head: HEAD, counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "## [P1] x\n- what: y.\n" }); // prettier-ignore
  assert.ok(store.readTasks()[0]?.flow?.review);
  // Like reviewPart's done check, a pass on the head sets `reviewed`.
  const review = { name: "review", done: (/** @type {Record<string, unknown>} */ c) => ((c.reviewed = { head: HEAD, verdict: "pass" }), true), run: () => assert.fail("the review ran") }; // prettier-ignore
  const cleanup = { name: "cleanup", run: () => ({ blocked: "cleanup-left", text: "left" }) };
  const r = rig({ tree: false, parts: { review, cleanup } });
  assert.match(await r.call(), /^BLOCKED at cleanup/);
  assert.equal(store.readTasks()[0]?.flow?.review, undefined);
});

test("tree gone, a passed review on the merged commit: no review runs, deploy check and cleanup go on", async () => {
  const review = { name: "review", done: () => true, run: () => assert.fail("the review ran") };
  const r = rig({ tree: false, parts: { review } });
  assert.match(await r.call(), /^PUBLISHED: #159 is now at Waiting for the proof\.\n- cleanup: done/); // prettier-ignore
  assert.deepEqual(r.git, []);
});

test("tree gone, no passed review: the merged commit and the target are fetched, the review runs in a temporary folder; its findings go to Fix", async () => {
  /** @type {string[]} */ const dirs = [];
  const review = { name: "review", run: (/** @type {Record<string, unknown>} */ ctx) => (dirs.push(String(ctx.worktree)), /** @type {PartResult} */ ({ repair: true, text: "P1: data leak" })) }; // prettier-ignore
  const r = rig({ tree: false, parts: { review } });
  assert.match(await r.call(), /^BACK TO FIX: review — P1: data leak\./);
  assert.deepEqual(r.git.slice(0, 2), ["git fetch -q origin refs/pull/7/head main", `git cat-file -e ${HEAD}^{commit}`]); // prettier-ignore
  assert.equal(r.git[2], `git worktree add --detach ${dirs[0]} ${HEAD}`);
  assert.notEqual(dirs[0], "/w/main");
  assert.deepEqual(r.ran, [], "nothing after the review ran");
  assert.equal(at(), "fix");
});
