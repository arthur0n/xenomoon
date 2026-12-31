// The real Publish parts over fake runners: no git, gh, Codex or timers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import { runChain } from "../features/tasks/publish-chain.js";
import { io } from "./publish-parts.io.js";
import { headLeft } from "./publish-parts.pr.js";
import { conflictBlocker } from "../cli/issuekit-plumb.js";
import { prReviewStart } from "./codex-tool.pr-review.js";
import { HEAD_POLL_MS, HEAD_WAIT_MS, RUN_TIMEOUT_MS, defaultRun, makeParts, pushArgs, TEXT_CAP } from "./publish-parts.js"; // prettier-ignore
import { BRANCH, HEAD, OLD, ctxOf, fail, fakeClock, fakeRun, never, ok, parts, prRow } from "./publish-parts.fixture.js"; // prettier-ignore

/** @typedef {import("./publish-parts.js").PublishCtx} PublishCtx */

/** @param {string} sha @param {number} [p1] */
const receipt = (sha, p1 = 0) => formatReviewReceipt({ sha, verdict: p1 ? "fix" : "pass", counts: { p0: 0, p1, p2: 0, p3: 0 } }); // prettier-ignore

test("push: done when origin's branch holds the local head", async () => {
  const { p } = parts([["git rev-parse", ok(`${HEAD}\n`)], ["git ls-remote", ok(`${HEAD}\trefs/heads/${BRANCH}\n`)]]); // prettier-ignore
  assert.equal(await p.push.done(ctxOf()), true);
});

test("push: not done when origin's branch is at another commit", async () => {
  const { p } = parts([["git rev-parse", ok(HEAD)], ["git ls-remote", ok(`${OLD}\trefs/heads/${BRANCH}`)]]); // prettier-ignore
  assert.equal(await p.push.done(ctxOf()), false);
});

test("push: done when the branch is gone because its pull request merged at the local head", async () => {
  const { p } = parts([["git rev-parse", ok(HEAD)], ["git ls-remote", ok("")], ["gh pr list", prRow("MERGED")]]); // prettier-ignore
  assert.equal(await p.push.done(ctxOf()), true);
});

test("push: runs the one push push-check printed, in the worktree", async () => {
  const out = `# push-check\nPASS ✓ — publish with exactly this, nothing chained:\n  git push -u origin ${BRANCH}\n`;
  const { p, f } = parts([
    ["issuekit push-check", ok(out)],
    ["git push", ok()],
  ]);
  assert.deepEqual(await p.push.run(ctxOf()), {
    ok: true,
    facts: { pushed: { branch: BRANCH, remote: "origin" } },
  });
  assert.deepEqual(f.calls, [`issuekit security-review ${BRANCH} @/p-159`, `issuekit push-check ${BRANCH} --issue 159 @/p-159`, `git push -u origin ${BRANCH} @/p-159`]); // prettier-ignore
  // The security review has no time window (#276): Publish waits for the command to end.
  assert.equal(f.limits[0], 0);
});

test("push (#255): a security review that did not finish or has an open high blocks at push, retryable, nothing checked or pushed, never back to Fix", async () => {
  const stop = "STOP — 1 open high finding(s) (ids 1). Fix them, or give each a reason";
  const { p, f } = parts([["issuekit security-review", fail(stop)]]);
  const r = await p.push.run(ctxOf());
  assert.deepEqual(r, { blocked: "security-review", text: stop });
  assert.equal("repair" in r, false);
  assert.deepEqual(f.calls, [`issuekit security-review ${BRANCH} @/p-159`]);
  const { RETRYABLE } = await import("./publish-tool.js");
  assert.equal(RETRYABLE.has("security-review"), true);
});

test("push: push-check gets the issue number without its #", async () => {
  const { p, f } = parts([["issuekit push-check", fail("STOP ✗ — no upstream")]]);
  await p.push.run(ctxOf({ issue: "#42" }));
  assert.equal(f.calls[1], `issuekit push-check ${BRANCH} --issue 42 @/p-159`);
});

test("push: a push-check refusal is blocked push-refused with the verb's stderr, nothing pushed", async () => {
  const { p, f } = parts([["issuekit push-check", fail("STOP ✗ — 1 blocker(s)\n  • tree is dirty", "# receipt")]]); // prettier-ignore
  assert.deepEqual(await p.push.run(ctxOf()), { blocked: "push-refused", text: "STOP ✗ — 1 blocker(s)\n  • tree is dirty" }); // prettier-ignore
  assert.equal(f.calls.length, 2);
});

test("push (#201): a push-check STOP on a conflicting pull request is repair naming the resolve command, nothing pushed", async () => {
  const stop = `STOP ✗ — 1 blocker(s); nothing to push until the owning stage clears them:\n  • ${conflictBlocker(7)} on PR #7 — the developer resolves it in a worktree; not the push lane`; // prettier-ignore
  const { p, f } = parts([["issuekit push-check", fail(stop, "# receipt")]]);
  const r = await p.push.run(ctxOf());
  assert.equal("blocked" in r, false);
  assert.ok("repair" in r && r.repair === true);
  assert.match(String(r.text), /^Pull request #7 conflicts[^\n]*Run `issuekit pr update 7 --resolve`[^\n]*then call publish again\./); // prettier-ignore
  assert.ok(String(r.text).endsWith(stop));
  assert.equal(f.calls.length, 2);
});

test("push/merge (#201): the PR number is the blocker line's; push says pushed, merge says merged", async () => {
  const stderr = `not green ✗ PR #5 — NOT merged:\n  ${conflictBlocker(5)}`;
  const push = await parts([["issuekit push-check", fail(stderr)]]).p.push.run(ctxOf({ pr: 5 }));
  assert.ok("repair" in push && push.repair === true);
  assert.match(String(push.text), /^Pull request #5 conflicts with its base branch, so nothing was pushed\. Run `issuekit pr update 5 --resolve` in the issue's worktree[^\n]*then call publish again\./); // prettier-ignore
  const ctx = ctxOf({ pr: 5, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } });
  const merge = await parts([["issuekit pr merge", fail(stderr)]]).p.merge.run(ctx);
  assert.ok("repair" in merge && merge.repair === true);
  assert.match(String(merge.text), /^Pull request #5 conflicts with its base branch, so nothing was merged\. Run `issuekit pr update 5 --resolve`/); // prettier-ignore
});

test("push (#201): the bare mark with no blocker shape is no conflict: push-refused", async () => {
  const stop = "STOP ✗ — mergeable=CONFLICTING (needs conflict resolution)";
  assert.deepEqual(await parts([["issuekit push-check", fail(stop)]]).p.push.run(ctxOf()), { blocked: "push-refused", text: stop }); // prettier-ignore
});

test("merge (#201): only stderr carries a blocker: the blocker on stdout alone is merge-refused", async () => {
  const ctx = ctxOf({ pr: 7, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } });
  const marked = `PR #7 — NOT merged:\n  ${conflictBlocker(7)}`;
  const plain = "not green ✗ PR #7 — NOT merged:\n  ci: FAILURE";
  assert.deepEqual(await parts([["issuekit pr merge", fail(plain, marked)]]).p.merge.run(ctx), { blocked: "merge-refused", text: plain }); // prettier-ignore
  const r = await parts([["issuekit pr merge", fail(marked)]]).p.merge.run(ctx);
  assert.ok("repair" in r && r.repair === true);
  assert.ok(String(r.text).endsWith(marked));
});

test("push/merge (#201): a refusal without the marker stays blocked <part>-refused with its text unchanged, also with no output", async () => {
  const ctx = ctxOf({ pr: 7, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } });
  const stop = "STOP ✗ — 1 blocker(s):\n  • ci: FAILURE on PR #7";
  const push = await parts([["issuekit push-check", fail(stop)]]).p.push.run(ctx);
  assert.equal("repair" in push, false);
  assert.deepEqual(push, { blocked: "push-refused", text: stop });
  const merge = await parts([["issuekit pr merge", fail(stop)]]).p.merge.run(ctx);
  assert.equal("repair" in merge, false);
  assert.deepEqual(merge, { blocked: "merge-refused", text: stop });
  const silent = await parts([["issuekit pr merge", fail("", "", 3)]]).p.merge.run(ctx);
  assert.equal("repair" in silent, false);
  assert.deepEqual(silent, { blocked: "merge-refused", text: "exit 3, no output" });
});

test("push: an owner-only push is blocked push-owner, ending with the owner's command", async () => {
  const out = `# receipt\nPASS ✓ — ready for the owner. The push is refused.\n  owner runs: git push origin ${BRANCH}`;
  const r = await parts([["issuekit push-check", ok(out)]]).p.push.run(ctxOf());
  assert.equal(r.blocked, "push-owner");
  assert.match(r.text ?? "", /owner runs: git push origin fix\/159-publish$/);
});

test("pushArgs: refuses a printed push of another branch", () => {
  assert.equal(pushArgs("publish with exactly this:\n  git push origin main\n", BRANCH), null);
});

test("pull-request: done puts the open pull request's number and head into the ctx", async () => {
  const ctx = ctxOf();
  const { p } = parts([["gh pr list --head", prRow("OPEN")]]);
  assert.equal(await p["pull-request"].done(ctx), true);
  assert.deepEqual([ctx.pr, ctx.head, ctx.prState], [7, HEAD, "OPEN"]);
});

test("pull-request: runs issuekit pr with the branch, returns its number and head", async () => {
  const { p, f } = parts([["issuekit pr 159", ok("https://x/pull/7")], ["gh pr list", prRow("OPEN")]]); // prettier-ignore
  assert.deepEqual(await p["pull-request"].run(ctxOf({ issue: "#159" })), { ok: true, facts: { pr: 7, head: HEAD, prState: "OPEN" } }); // prettier-ignore
  assert.equal(f.calls[0], `issuekit pr 159 --head ${BRANCH} @/p-159`);
});

test("a refused verb's text is cut to the first 1,200 characters", async () => {
  const long = `STOP ✗ — ${"x".repeat(2000)}`;
  const r = await parts([["issuekit pr 159", fail(long)]]).p["pull-request"].run(ctxOf());
  assert.equal(r.blocked, "pull-request-refused");
  assert.equal(r.text, long.slice(0, TEXT_CAP));
});

test("review: done only with a passing receipt for the current head", async () => {
  /** @param {string[]} bodies */
  const view = (bodies) => ok(JSON.stringify({ headRefOid: HEAD, comments: bodies.map((body) => ({ body })) })); // prettier-ignore
  const ctx = ctxOf({ pr: 7 });
  assert.equal(await parts([["gh pr view 7", view([receipt(HEAD)])]]).p.review.done(ctx), true);
  assert.deepEqual(ctx.reviewed, { head: HEAD, verdict: "pass" });
  assert.equal(await parts([["gh pr view 7", view([receipt(OLD)])]]).p.review.done(ctxOf({ pr: 7 })), false); // prettier-ignore
  assert.equal(await parts([["gh pr view 7", view([receipt(HEAD, 1)])]]).p.review.done(ctxOf({ pr: 7 })), false); // prettier-ignore
  const stale = ok(JSON.stringify({ headRefOid: OLD, comments: [{ body: receipt(OLD) }] }));
  assert.equal(await parts([["gh pr view 7", stale]]).p.review.done(ctxOf({ pr: 7, head: HEAD })), false, "a pass on a head the chain does not hold is not done (#163)"); // prettier-ignore
});

test("review: verdict fix is repair with the review's text; pass is ok with the reviewed head", async () => {
  const base = { posted: true, counts: null, head: HEAD.toUpperCase(), pr: 7, issue: "159", text: "posted" }; // prettier-ignore
  /** @type {unknown[]} */ const seen = [];
  /** @param {unknown} input @param {unknown} send */
  const review = async (input, send) => (seen.push(input, typeof send), { ...base, verdict: "fix", receipt: "P1: login bypass" }); // prettier-ignore
  assert.deepEqual(await parts([], { review }).p.review.run(ctxOf()), { repair: true, text: "P1: login bypass" }); // prettier-ignore
  assert.deepEqual(seen, [{ issue: "159", cwd: "/p-159" }, "function"]);
  seen.length = 0;
  await parts([], { review }).p.review.run(ctxOf({ head: HEAD }));
  assert.deepEqual(seen[0], { issue: "159", cwd: "/p-159", head: HEAD }, "pinned to the chain's head (#163)"); // prettier-ignore
  const pass = async () => ({ ...base, verdict: "pass", receipt: "" });
  assert.deepEqual(await parts([], { review: pass }).p.review.run(ctxOf()), { ok: true, facts: { reviewed: { head: HEAD, verdict: "pass" } } }); // prettier-ignore
});

test("review: a review not posted or not judged is blocked review-not-posted", async () => {
  const notPosted = async () => ({ posted: false, verdict: "fix", counts: null, head: HEAD, pr: 7, issue: "159", text: "the comment failed: 502", receipt: "" }); // prettier-ignore
  assert.deepEqual(await parts([], { review: notPosted }).p.review.run(ctxOf()), { blocked: "review-not-posted", text: "the comment failed: 502" }); // prettier-ignore
  const unjudged = async () => ({ posted: false, verdict: null, counts: null, head: "", pr: 0, issue: "159", text: "DEGRADED run", receipt: "" }); // prettier-ignore
  assert.equal((await parts([], { review: unjudged }).p.review.run(ctxOf())).blocked, "review-not-posted"); // prettier-ignore
});

test("merge: without a passing review at the head it is blocked merge-no-receipt and spawns nothing", async () => {
  for (const extra of /** @type {Partial<PublishCtx>[]} */ ([
    {},
    { reviewed: { head: OLD, verdict: "pass" } },
  ])) {
    const { p, f } = parts([["issuekit", ok()]]);
    const r = await p.merge.run(ctxOf({ pr: 7, head: HEAD, ...extra }));
    assert.equal(r.blocked, "merge-no-receipt");
    assert.deepEqual(f.calls, []);
  }
});

test("merge: after a pass at the head it runs issuekit pr merge --when-green; a refusal keeps its text", async () => {
  const ctx = ctxOf({ pr: 7, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } });
  const good = parts([["issuekit pr merge", ok("merged ✓ PR #7")]]);
  assert.deepEqual(await good.p.merge.run(ctx), { ok: true, facts: { merged: { branch: BRANCH, sha: HEAD } } }); // prettier-ignore
  // The state read inside the repo's turn first (#348); nothing answers it here, so the merge runs.
  assert.deepEqual(good.f.calls, [`gh pr view 7 --json state,headRefOid,headRefName,baseRefName,isCrossRepository @/p-159`, `issuekit pr merge 7 --when-green --expect-head ${HEAD} @/p-159`]); // prettier-ignore
  const red = await parts([["issuekit pr merge", fail("not green ✗ PR #7 — NOT merged:\n  ci: FAILURE")]]).p.merge.run(ctx); // prettier-ignore
  assert.deepEqual(red, { blocked: "merge-refused", text: "not green ✗ PR #7 — NOT merged:\n  ci: FAILURE" }); // prettier-ignore
});

test("merge (#201): a conflicting pull request is repair naming issuekit pr update <PR#> --resolve", async () => {
  const ctx = ctxOf({ pr: 7, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } });
  const stderr = `not green ✗ PR #7 — NOT merged:\n  ${conflictBlocker(7)}`;
  const r = await parts([["issuekit pr merge", fail(stderr)]]).p.merge.run(ctx);
  assert.equal("blocked" in r, false);
  assert.ok("repair" in r && r.repair === true);
  assert.match(String(r.text), /^Pull request #7 conflicts[^\n]*Run `issuekit pr update 7 --resolve`[^\n]*then call publish again\./); // prettier-ignore
});

test("merge (#201): through runChain a conflict is a failure of kind repair (no code); another refusal is blocked merge-refused", async () => {
  const ctx = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (ctxOf({ pr: 7, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } }))); // prettier-ignore
  const chainOf = (/** @type {string} */ stderr) => /** @type {import("../features/tasks/publish-chain.js").ChainPart[]} */ ([makeParts(/** @type {import("./publish-parts.js").PartDeps} */ (/** @type {unknown} */ ({ run: fakeRun([["issuekit pr merge", fail(stderr)]]).run, review: never, waitForRun: never }))).merge]); // prettier-ignore
  const conflict = await runChain(chainOf(`NOT merged:\n  ${conflictBlocker(7)}`), ctx);
  assert.equal(conflict.ok, false);
  assert.equal(conflict.failed?.kind, "repair");
  assert.equal(conflict.failed?.code, null);
  assert.equal(conflict.failed?.part, "merge");
  assert.match(String(conflict.failed?.text), /issuekit pr update 7 --resolve/);
  assert.deepEqual(conflict.steps, [{ name: "merge", outcome: "failed" }]);
  const other = await runChain(chainOf("NOT merged:\n  ci: FAILURE"), ctx);
  assert.equal(other.failed?.kind, "blocked");
  assert.equal(other.failed?.code, "merge-refused");
});

test("merge: done only when the pull request is merged at the chain's head (#348)", async () => {
  const at = (/** @type {string} */ state, /** @type {string} */ head) => ok(JSON.stringify({ state, headRefOid: head })); // prettier-ignore
  assert.equal(await parts([["gh pr view 7", at("MERGED", HEAD)]]).p.merge.done(ctxOf({ pr: 7, head: HEAD })), true); // prettier-ignore
  assert.equal(await parts([["gh pr view 7", at("OPEN", HEAD)]]).p.merge.done(ctxOf({ pr: 7, head: HEAD })), false); // prettier-ignore
  assert.equal(await parts([["gh pr view 7", at("MERGED", "c".repeat(40))]]).p.merge.done(ctxOf({ pr: 7, head: HEAD })), false); // prettier-ignore
});

// #163: publish waits for its pushed commit (the tree's head) and reviews and merges only that one.
const VIEW = "gh pr view 7 --json headRefOid,comments";
/** The pull-request, review and merge parts as one chain over `rules`, with a fake clock and a
 * review stub that passes the commit it is pinned to (else the head GitHub shows now: HEAD). Each
 * gh read takes `cost` ms of the clock, cut by its time limit (then it fails, stopped).
 * @param {[string, import("./publish-parts.js").RunOut | import("./publish-parts.js").RunOut[]][]} rules
 * @param {unknown} [review] @param {number} [cost] */
function headChain(rules, review, cost = 0) {
  const t = fakeClock();
  const f = fakeRun(rules);
  /** @type {import("./publish-parts.js").Run} */
  const run = async (cmd, args, opts) => {
    const out = await f.run(cmd, args, opts);
    if (cmd !== "gh") return out;
    const spent = Math.min(cost, opts.timeoutMs ?? RUN_TIMEOUT_MS);
    t.c.t += spent;
    return spent < cost ? { ...fail("stopped by SIGTERM"), timedOut: true } : out;
  };
  /** @type {unknown[]} */ const reviewed = [];
  /** @param {{ head?: string, headReadMs?: () => number }} input */
  const pass = async (input) => (reviewed.push({ ...input, ...(input.headReadMs ? { headReadMs: input.headReadMs() } : {}) }), { posted: true, verdict: "pass", counts: null, head: input.head ?? HEAD, pr: 7, issue: "159", text: "posted", receipt: "" }); // prettier-ignore
  const made = makeParts(/** @type {import("./publish-parts.js").PartDeps} */ (/** @type {unknown} */ ({ run, review: review ?? pass, waitForRun: never, now: t.now, sleep: t.sleep }))); // prettier-ignore
  const chain = /** @type {import("../features/tasks/publish-chain.js").ChainPart[]} */ ([made["pull-request"], made.review, made.merge]); // prettier-ignore
  const ctx = /** @type {Record<string, unknown>} */ (
    /** @type {unknown} */ (ctxOf({ treeHead: HEAD }))
  );
  return { t, f, reviewed, run: () => runChain(chain, ctx) };
}

test("pull-request: the old head shown after the push is waited on; one review of the pushed commit, merged in the same call (#163)", async () => {
  const h = headChain([
    ["gh pr list --head", [prRow("OPEN", OLD), prRow("OPEN", OLD), prRow("OPEN", HEAD)]],
    [VIEW, ok(JSON.stringify({ headRefOid: HEAD, comments: [] }))],
    ["gh pr view 7 --json state", ok('{"state":"OPEN"}')],
    ["issuekit pr merge 7", ok("merged ✓ PR #7")],
  ]);
  const res = await h.run();
  assert.equal(res.failed, null, JSON.stringify(res.failed));
  assert.deepEqual(h.reviewed, [{ issue: "159", cwd: "/p-159", pr: 7, head: HEAD, headReadMs: HEAD_WAIT_MS - HEAD_POLL_MS }]); // prettier-ignore
  assert.ok(h.f.calls.includes(`issuekit pr merge 7 --when-green --expect-head ${HEAD} @/p-159`));
  assert.deepEqual(h.t.c.sleeps, [HEAD_POLL_MS]);
  assert.equal(h.f.calls.filter((c) => c.startsWith("issuekit pr 159")).length, 0, "an open pull request is not opened again"); // prettier-ignore
});

test("pull-request: the old head past the wait is pr-head-time-limit naming both commits; nothing reviewed or merged (#163)", async () => {
  const h = headChain([["gh pr list --head", prRow("OPEN", OLD)]], never);
  const start = h.t.now();
  const res = await h.run();
  assert.equal(res.failed?.code, "pr-head-time-limit");
  assert.match(res.failed?.text ?? "", new RegExp(`still shows commit ${OLD.slice(0, 12)} .*pushed commit ${HEAD.slice(0, 12)}`)); // prettier-ignore
  assert.match(res.failed?.text ?? "", /may call publish again/);
  assert.equal(h.t.now() - start, HEAD_WAIT_MS);
  assert.equal(h.f.calls.filter((c) => c.startsWith("issuekit")).length, 0);
});

test("pull-request: a slow read gets only the time left, and the wait ends at the deadline (#163)", async () => {
  const t = fakeClock();
  const start = t.now();
  /** @type {number[]} */ const lefts = [];
  const f = fakeRun([["gh pr list --head", prRow("OPEN", OLD)]]);
  /** @type {import("./publish-parts.js").Run} */
  const run = async (cmd, args, opts) => {
    lefts.push(start + HEAD_WAIT_MS - t.now());
    const first = lefts.length === 1;
    t.c.t += first ? 50_000 : (opts.timeoutMs ?? 1e9); // the second read hangs until its limit stops it
    return first ? f.run(cmd, args, opts) : { ...fail("stopped by SIGTERM"), timedOut: true };
  };
  const made = makeParts(/** @type {import("./publish-parts.js").PartDeps} */ ({ run, now: t.now, sleep: t.sleep })); // prettier-ignore
  const r = await made["pull-request"]?.run(
    /** @type {any} */ (ctxOf({ treeHead: HEAD, prState: "OPEN" })),
  );
  assert.equal(r && "blocked" in r ? r.blocked : r, "pr-head-time-limit");
  assert.deepEqual(f.limits, [HEAD_WAIT_MS]);
  assert.deepEqual(lefts, [HEAD_WAIT_MS, HEAD_WAIT_MS - 50_000 - HEAD_POLL_MS]);
  assert.equal(t.now() - start, HEAD_WAIT_MS, "ended at the deadline");
});

test("review: a head moved at the review's start is waited on, then reviewed again; past the deadline pr-head-time-limit (#163)", async () => {
  /** @type {unknown[]} */ const seen = [];
  /** @param {{ head?: string }} input */
  const review = async (input) => (seen.push(input), seen.length === 1 ? { posted: false, verdict: null, counts: null, head: "", pr: 0, issue: "159", text: "moved", receipt: "", moved: OLD } : { posted: true, verdict: "pass", counts: null, head: HEAD, pr: 7, issue: "159", text: "posted", receipt: "" }); // prettier-ignore
  const t = fakeClock();
  const ok1 = parts([["gh pr list --head", prRow("OPEN", HEAD)]], { review, now: t.now, sleep: t.sleep }); // prettier-ignore
  assert.deepEqual(await ok1.p.review.run(ctxOf({ pr: 7, head: HEAD })), { ok: true, facts: { reviewed: { head: HEAD, verdict: "pass" } } }); // prettier-ignore
  assert.equal(seen.length, 2);
  assert.deepEqual(t.c.sleeps, [HEAD_POLL_MS]);
  const stale = async () => ({ posted: false, verdict: null, counts: null, head: "", pr: 0, issue: "159", text: "moved", receipt: "", moved: OLD }); // prettier-ignore
  const t2 = fakeClock();
  const late = parts([["gh pr list --head", prRow("OPEN", OLD)]], { review: stale, now: t2.now, sleep: t2.sleep }); // prettier-ignore
  const r = await late.p.review.run(ctxOf({ pr: 7, head: HEAD, headDeadline: t2.now() + 12_000 }));
  assert.equal(r.blocked, "pr-head-time-limit", "the call's one deadline, not a new 2 minutes");
  assert.equal(t2.now(), 1_000_000 + 12_000);
});

test("pull-request → review: one deadline from the first head read after the push, each read given only the time left (#163)", async () => {
  const h = headChain([
    ["gh pr list --head", [prRow("OPEN", OLD), prRow("OPEN", HEAD)]],
    [VIEW, ok(JSON.stringify({ headRefOid: HEAD, comments: [] }))],
    ["gh pr view 7 --json state", ok('{"state":"OPEN"}')],
    ["issuekit pr merge 7", ok("merged ✓ PR #7")],
  ], undefined, 20_000); // prettier-ignore
  const res = await h.run();
  assert.equal(res.failed, null, JSON.stringify(res.failed));
  const reads = h.f.calls.map((c, i) => [c, h.f.limits[i]]).filter(([c]) => /^gh pr (list|view 7 --json headRefOid)/.test(String(c))); // prettier-ignore
  assert.deepEqual(reads.map(([, l]) => l), [HEAD_WAIT_MS, HEAD_WAIT_MS - 20_000, HEAD_WAIT_MS - 40_000], "done check, wait read, review's done check"); // prettier-ignore
  assert.deepEqual(h.reviewed, [{ issue: "159", cwd: "/p-159", pr: 7, head: HEAD, headReadMs: HEAD_WAIT_MS - 60_000 }]); // prettier-ignore
  const slow = headChain([["gh pr list --head", prRow("OPEN", OLD)], ["issuekit pr 159", ok()]], never, 150_000); // prettier-ignore
  const start = slow.t.now();
  assert.equal((await slow.run()).failed?.code, "pr-head-time-limit");
  assert.equal(
    slow.t.now() - start,
    HEAD_WAIT_MS,
    "a slow done check is inside the one wait, not before it",
  );
});

test("head wait: a fractional clock gives every read and sleep a positive whole limit; under 1 ms left is pr-head-time-limit with no read (#163)", async () => {
  const t = fakeClock();
  t.c.t += 0.37;
  const f = fakeRun([["gh pr list --head", [prRow("OPEN", OLD), prRow("OPEN", OLD), prRow("OPEN", HEAD)]]]); // prettier-ignore
  /** @type {import("./publish-parts.js").Run} */
  const run = async (cmd, args, opts) => ((t.c.t += 1234.56), f.run(cmd, args, opts));
  const made = makeParts(/** @type {import("./publish-parts.js").PartDeps} */ ({ run, now: t.now, sleep: t.sleep })); // prettier-ignore
  const r = await made["pull-request"]?.run(/** @type {any} */ (ctxOf({ treeHead: HEAD, prState: "OPEN" }))); // prettier-ignore
  assert.ok(r && "ok" in r, JSON.stringify(r));
  const given = [...f.limits, ...t.c.sleeps];
  assert.equal(given.length, 5);
  assert.ok(given.every((ms) => Number.isInteger(ms) && Number(ms) > 0), `limits ${given.join(", ")}`); // prettier-ignore
  const late = parts([["gh pr list --head", prRow("OPEN", HEAD)]], { now: t.now, sleep: t.sleep });
  const r2 = await late.p["pull-request"].run(ctxOf({ treeHead: HEAD, prState: "OPEN", headDeadline: t.now() + 0.6 })); // prettier-ignore
  assert.equal(r2.blocked, "pr-head-time-limit");
  assert.deepEqual(late.f.calls, [], "no read under 1 ms");
});

test("defaultRun: the real runner takes the head-read limit the default clock gives (#163)", async () => {
  const x = io(defaultRun);
  const ctx = ctxOf({ treeHead: HEAD });
  headLeft(x, ctx);
  const out = await defaultRun("true", [], { cwd: process.cwd(), timeoutMs: headLeft(x, ctx) });
  assert.equal(out.code, 0, out.stderr);
});

test("review: the readiness checks before the head read run past the deadline → no head read, no review, pr-head-time-limit (#163)", async () => {
  const t = fakeClock();
  /** @type {string[][]} */ const ghCalls = [];
  let ran = 0;
  /** @type {import("./codex-tool.pr-review.js").PrGh} */
  const gh = (args) => (ghCalls.push(args), ok(JSON.stringify({ number: 7, headRefOid: HEAD, baseRefOid: OLD }))); // prettier-ignore
  /** @param {{ issue?: string | number, head?: string, headReadMs?: () => number }} input */
  const review = async (input) => {
    t.c.t += 30_000; // Codex's readiness probe, before the head read
    const s = prReviewStart("pr-review", input, gh, "/p-159");
    if (s && typeof s === "object" && "moved" in s) return { posted: false, verdict: null, counts: null, head: "", pr: 0, issue: "159", text: s.text, receipt: "", moved: s.moved }; // prettier-ignore
    ran += 1;
    return { posted: true, verdict: "pass", counts: null, head: HEAD, pr: 7, issue: "159", text: "posted", receipt: "" }; // prettier-ignore
  };
  const x = parts([], { review, now: t.now, sleep: t.sleep });
  const r = await x.p.review.run(ctxOf({ treeHead: HEAD, pr: 7, head: HEAD, headDeadline: t.now() + 10_000 })); // prettier-ignore
  assert.equal(r.blocked, "pr-head-time-limit");
  assert.deepEqual([ghCalls, ran, x.f.calls], [[], 0, []]);
});

test("io: the default clock is monotonic, not the wall clock (#163)", (t) => {
  t.mock.method(Date, "now", () => 0);
  const x = io(async () => ok());
  const a = x.now();
  assert.ok(a > 0, "a wall clock set to 0 does not move the wait's clock");
  assert.ok(x.now() >= a);
});

test("review: the flow task's sentToFix goes into the review input, and a re-check's ids are kept (#162)", async () => {
  const { reviewPart } = await import("./publish-parts.pr.js");
  const sent = { head: OLD, findings: "x" };
  const kept = { findings: [{ id: "F3", severity: "P1", title: "t", text: "## [P1] t" }], text: "## [P1] t", counts: { p0: 0, p1: 1, p2: 0, p3: 0 } }; // prettier-ignore
  /** @type {unknown[]} */ const seen = [];
  /** @param {unknown} input */
  const review = async (input) => (seen.push(input), { posted: true, verdict: "fix", counts: kept.counts, head: HEAD, pr: 7, issue: "159", text: "posted", receipt: "r", findings: kept.text, kept }); // prettier-ignore
  const x = /** @type {import("./publish-parts.io.js").Io} */ (/** @type {unknown} */ ({}));
  const res = await reviewPart(x, /** @type {any} */ ({ review, send: () => undefined, sentToFix: () => sent })).run(ctxOf()); // prettier-ignore
  assert.deepEqual(seen, [{ issue: "159", cwd: "/p-159", sentToFix: sent }]);
  assert.deepEqual(res, { repair: true, text: "r", facts: { review: { head: HEAD, counts: kept.counts, text: kept.text, findings: kept.findings } } }); // prettier-ignore
  seen.length = 0;
  await reviewPart(x, /** @type {any} */ ({ review, send: () => undefined, sentToFix: () => undefined })).run(ctxOf()); // prettier-ignore
  assert.deepEqual(seen, [{ issue: "159", cwd: "/p-159" }], "no sentToFix: today's input");
});
