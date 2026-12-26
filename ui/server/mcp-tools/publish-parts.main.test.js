// The develop → main parts over fake runners and a fake review: no gh, git, Codex or timers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { runChain } from "../features/tasks/publish-chain.js";
import { conflictBlocker } from "../cli/issuekit-plumb.js";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import { makeParts } from "./publish-parts.js";
import { HEAD, HELD_LABEL_READ, NO_HELD_LABEL, OLD, ctxOf, fail, fakeClock, fakeRun, ok, parts, prRow } from "./publish-parts.fixture.js"; // prettier-ignore

/** @typedef {import("./publish-parts.js").RunOut} RunOut */
/** @param {{ name: string, bucket: string, link?: string }[]} rows */
const checks = (rows) => ok(JSON.stringify(rows));
const DEVELOP = /** @type {const} */ ({ way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" }); // prettier-ignore
const COMPARE = "gh api repos/{owner}/{repo}/compare/main...develop";
const PINREAD = "gh pr view 9 --json headRefOid,baseRefOid";
const BASE = "c".repeat(40);
/** @param {string} head */
const pinned = (head) => ok(JSON.stringify({ headRefOid: head, baseRefOid: BASE }));
const NONE = { p0: 0, p1: 0, p2: 0, p3: 0 };
/** A develop → main ctx; `reviewed` gives it a passed review of HEAD. @param {boolean} [reviewed] */
const mainCtx = (reviewed = false) =>
  ctxOf({ ways: DEVELOP, howFar: "merged-main", mainPr: 9, ...(reviewed ? { mainHead: HEAD, mainReviewed: { head: HEAD, verdict: "pass" } } : {}) }); // prettier-ignore

/** A review fake that records its input and answers `out` (or throws `out` when it is an Error).
 * @param {Record<string, unknown> | Error} out */
function fakeReview(out) {
  /** @type {{ issue?: unknown, cwd?: string, pr?: number, head?: string }[]} */ const seen = [];
  /** @param {{ issue?: unknown, cwd?: string, pr?: number, head?: string }} input */
  const review = async (input) => {
    seen.push(input);
    if (out instanceof Error) throw out;
    return { posted: true, counts: NONE, pr: 9, issue: "159", text: "", receipt: "", findings: "", head: input.head, ...out }; // prettier-ignore
  };
  return { review, seen };
}

/** The rules of a develop → main run up to the merge: not landed, no receipt, a steady head. */
const mainRules = (/** @type {[string, RunOut | RunOut[]][]} */ more = []) =>
  /** @type {[string, RunOut | RunOut[]][]} */ ([
    ...more,
    [COMPARE, ok("2")],
    ["gh pr view 9 --json headRefOid,comments", ok(JSON.stringify({ headRefOid: HEAD, comments: [] }))], // prettier-ignore
    [PINREAD, pinned(HEAD)],
    ["git fetch origin develop main", ok()],
    ["git cat-file -e", ok()],
    ["git worktree", ok()],
    ["gh pr view 9 --json state", ok('{"state":"OPEN"}')],
    ["gh pr checks 9 --watch", ok()],
    ["issuekit pr merge 9", ok("merged ✓ PR #9")],
    [HELD_LABEL_READ, NO_HELD_LABEL],
  ]);

/** The temp worktree the review ran in, read from the fake runner's calls. @param {string[]} calls */
const treeOf = (calls) => /git worktree add --detach (\S+) /.exec(calls.find((c) => c.startsWith("git worktree add")) ?? "")?.[1] ?? ""; // prettier-ignore

/** @param {ReturnType<typeof fakeRun>} f @param {ReturnType<typeof fakeReview>} r */
const mainChain = (f, r) => {
  const made = makeParts(/** @type {any} */ ({ run: f.run, review: r.review }));
  return /** @type {import("../features/tasks/publish-chain.js").ChainPart[]} */ ([made["review-main"], made["merge-main"]]); // prettier-ignore
};

/** review-main over the fake runner and review, its result read loosely.
 * @param {ReturnType<typeof fakeRun>} f @param {ReturnType<typeof fakeReview>} r
 * @returns {(ctx: import("./publish-parts.js").PublishCtx) => Promise<{ ok?: true, facts?: unknown, blocked?: string, text?: string }>} */
const reviewMain = (f, r) => {
  const made = makeParts(/** @type {any} */ ({ run: f.run, review: r.review }));
  const p = /** @type {import("../features/tasks/publish-chain.js").ChainPart} */ (made["review-main"]); // prettier-ignore
  return async (ctx) => /** @type {any} */ (await p.run(/** @type {any} */ (ctx)));
};

test("review-main (#189): reviews pull request 9 by number at the pinned head in a temp detached worktree, removed after; merge-main merges with --expect-head", async () => {
  const f = fakeRun(mainRules());
  const r = fakeReview({ verdict: "pass" });
  const res = await runChain(mainChain(f, r), /** @type {any} */ (mainCtx()));
  assert.equal(res.failed, null, JSON.stringify(res.failed));
  const dir = treeOf(f.calls);
  assert.ok(dir.startsWith(tmpdir()), dir);
  assert.deepEqual(r.seen, [{ issue: "159", cwd: dir, pr: 9, head: HEAD }]);
  assert.ok(f.calls.includes(`git worktree add --detach ${dir} ${HEAD} @/p`));
  assert.ok(f.calls.includes(`git worktree remove --force ${dir} @/p`));
  assert.equal(existsSync(dir), false, "the temp folder is gone");
  assert.ok(f.calls.includes(`git cat-file -e ${HEAD}^{commit} @/p`));
  assert.ok(f.calls.includes(`git cat-file -e ${BASE}^{commit} @/p`));
  assert.ok(f.calls.includes(`issuekit pr merge 9 --when-green --expect-head ${HEAD} @/p`));
});

test("review-main (#189): a review that throws still removes the temp worktree", async () => {
  const f = fakeRun(mainRules());
  const r = fakeReview(new Error("codex fell over"));
  await assert.rejects(reviewMain(f, r)(mainCtx()), /codex fell over/);
  const dir = treeOf(f.calls);
  assert.ok(dir);
  assert.ok(f.calls.includes(`git worktree remove --force ${dir} @/p`));
  assert.equal(existsSync(dir), false);
});

test("review-main (#189): a worktree removal that exits non-zero → the folder still removed and git worktree prune run; the review's result kept", async () => {
  const f = fakeRun(mainRules([["git worktree remove", fail("locked")]]));
  const r = fakeReview({ verdict: "pass" });
  const res = await reviewMain(f, r)(mainCtx());
  assert.equal(res.ok, true);
  const dir = treeOf(f.calls);
  assert.equal(existsSync(dir), false, "the temp folder is gone");
  assert.ok(f.calls.includes("git worktree prune @/p"));
});

test("review-main (#189): a worktree removal whose runner throws → the folder still removed, prune run, the review's result kept", async () => {
  const f = fakeRun(mainRules());
  const run = /** @type {typeof f.run} */ (
    async (cmd, args, opts) => {
      if (args[0] === "worktree" && args[1] === "remove") throw new Error("spawn failed");
      return f.run(cmd, args, opts);
    }
  );
  const r = fakeReview({ verdict: "pass" });
  const made = makeParts(/** @type {any} */ ({ run, review: r.review }));
  const res = /** @type {{ ok?: true }} */ (await made["review-main"]?.run(/** @type {any} */ (mainCtx()))); // prettier-ignore
  assert.equal(res.ok, true);
  const dir = treeOf(f.calls);
  assert.ok(dir);
  assert.equal(existsSync(dir), false, "the temp folder is gone");
  assert.ok(f.calls.includes("git worktree prune @/p"));
});

test("review-main (#189): a removal that exits 0 runs no prune", async () => {
  const f = fakeRun(mainRules());
  await reviewMain(f, fakeReview({ verdict: "pass" }))(mainCtx());
  assert.equal(
    f.calls.some((c) => c.startsWith("git worktree prune")),
    false,
  );
});

test("review-main (#189): develop has nothing ahead of main → skipped, no review runs", async () => {
  const { p, f } = parts([[COMPARE, ok("0")]]);
  assert.equal(await p["review-main"].done(mainCtx()), true);
  assert.deepEqual(f.calls, [`${COMPARE} -q .ahead_by @/p`]);
});

test("review-main (#189): a passing receipt already on the current head → skipped; merge-main still merges with --expect-head", async () => {
  const receipt = formatReviewReceipt({ sha: HEAD, verdict: "pass", counts: NONE });
  const f = fakeRun(mainRules([["gh pr view 9 --json headRefOid,comments", ok(JSON.stringify({ headRefOid: HEAD, comments: [{ body: receipt }] }))]])); // prettier-ignore
  const r = fakeReview({ verdict: "pass" });
  const res = await runChain(mainChain(f, r), /** @type {any} */ (mainCtx()));
  assert.equal(res.failed, null, JSON.stringify(res.failed));
  assert.deepEqual(
    res.steps.map((s) => s.outcome),
    ["skipped", "done"],
  );
  assert.deepEqual(r.seen, []);
  assert.ok(f.calls.includes(`issuekit pr merge 9 --when-green --expect-head ${HEAD} @/p`));
});

test("review-main (#189): a head that moved between the two reads is read again; still moving → blocked, nothing reviewed", async () => {
  const f = fakeRun(mainRules([[PINREAD, [pinned(HEAD), pinned(OLD), pinned(OLD), pinned(OLD)]]]));
  const r = fakeReview({ verdict: "pass" });
  assert.deepEqual(await reviewMain(f, r)(mainCtx()), { ok: true, facts: { mainHead: OLD, mainReviewed: { head: OLD, verdict: "pass" } } }); // prettier-ignore
  assert.equal(r.seen[0]?.head, OLD);
  const moving = Array.from({ length: 8 }, (_, i) => pinned(i % 2 ? OLD : HEAD));
  const g = fakeRun(mainRules([[PINREAD, moving]]));
  const s = fakeReview({ verdict: "pass" });
  assert.equal((await reviewMain(g, s)(mainCtx())).blocked, "review-main-head-moving");
  assert.equal(g.calls.filter((c) => c.startsWith("git fetch")).length, 3);
  assert.deepEqual(s.seen, []);
});

test("review-main (#189): a commit missing after the fetch → blocked, no worktree, no review", async () => {
  const f = fakeRun(
    mainRules([[`git cat-file -e ${BASE}`, fail("fatal: Not a valid object name")]]),
  );
  const r = fakeReview({ verdict: "pass" });
  const out = await reviewMain(f, r)(mainCtx());
  assert.equal(out.blocked, "review-main-missing-commit");
  assert.match(String(out.text), /cccccccccccc/);
  assert.equal(
    f.calls.some((c) => c.startsWith("git worktree")),
    false,
  );
  assert.deepEqual(r.seen, []);
});

test('review-main (#189): a "fix" verdict stops for the owner with the review record and mainPr, never repair, nothing merged', async () => {
  const f = fakeRun(mainRules());
  const counts = { p0: 0, p1: 2, p2: 0, p3: 0 };
  const r = fakeReview({ verdict: "fix", counts, receipt: "P1 2: the merge leaks", findings: "F1 F2" }); // prettier-ignore
  const res = await runChain(mainChain(f, r), /** @type {any} */ (mainCtx()));
  assert.deepEqual(res.failed, { part: "review-main", kind: "stopped", code: null, text: "P1 2: the merge leaks" }); // prettier-ignore
  assert.deepEqual(res.ctx.review, { head: HEAD, counts, text: "F1 F2", mainPr: 9 });
  assert.equal(res.ctx.mainPr, 9);
  assert.equal(
    f.calls.some((c) => c.startsWith("issuekit pr merge")),
    false,
  );
});

/** The newest receipts of the develop → main head: a fix, then the owner's `verdicts` in order.
 * @param {("declined" | "accepted")[]} verdicts */
const ownerSaid = (verdicts) => {
  const counts = { p0: 0, p1: 1, p2: 0, p3: 0 };
  const bodies = [formatReviewReceipt({ sha: HEAD, verdict: "fix", counts }), ...verdicts.map((verdict) => formatReviewReceipt({ sha: HEAD, verdict, counts }))]; // prettier-ignore
  return /** @type {[string, RunOut]} */ (["gh pr view 9 --json headRefOid,comments", ok(JSON.stringify({ headRefOid: HEAD, comments: bodies.map((body) => ({ body })) }))]); // prettier-ignore
};

test("review-main (#189): the owner declined the current head → no review runs, blocked review-main-declined, nothing merged", async () => {
  const f = fakeRun(mainRules([ownerSaid(["declined"])]));
  const r = fakeReview({ verdict: "pass" });
  const res = await runChain(mainChain(f, r), /** @type {any} */ (mainCtx()));
  assert.equal(res.failed?.kind, "blocked");
  assert.equal(res.failed?.code, "review-main-declined");
  assert.match(String(res.failed?.text), /declined the merge of aaaaaaaaaaaa/);
  assert.deepEqual(r.seen, []);
  assert.equal(
    f.calls.some((c) => c.startsWith("git worktree") || c.startsWith("issuekit pr merge")),
    false,
  );
});

test("review-main (#189): a newer accepted after the decline → skipped; merge-main merges with --expect-head", async () => {
  const f = fakeRun(mainRules([ownerSaid(["declined", "accepted"])]));
  const r = fakeReview({ verdict: "pass" });
  const res = await runChain(mainChain(f, r), /** @type {any} */ (mainCtx()));
  assert.equal(res.failed, null, JSON.stringify(res.failed));
  assert.deepEqual(
    res.steps.map((s) => s.outcome),
    ["skipped", "done"],
  );
  assert.deepEqual(r.seen, []);
  assert.ok(f.calls.includes(`issuekit pr merge 9 --when-green --expect-head ${HEAD} @/p`));
});

test("review-main (#189): no receipt posted → blocked review-main-not-posted; no pull request → blocked, nothing read", async () => {
  const f = fakeRun(mainRules());
  const r = fakeReview({ posted: false, verdict: null, text: "DEGRADED — no receipt" });
  assert.deepEqual(await reviewMain(f, r)(mainCtx()), { blocked: "review-main-not-posted", text: "DEGRADED — no receipt" }); // prettier-ignore
  const { p, f: g } = parts([]);
  assert.equal((await p["review-main"].run(ctxOf({ ways: DEVELOP }))).blocked, "review-main-no-pull-request"); // prettier-ignore
  assert.deepEqual(g.calls, []);
});

test("merge-main (#189): without a passed review of the head in this run → blocked, no issuekit pr merge spawned", async () => {
  const { p, f } = parts([["issuekit pr merge", ok("merged")]]);
  assert.equal((await p["merge-main"].run(mainCtx())).blocked, "merge-main-no-receipt");
  const stale = ctxOf({ ways: DEVELOP, mainPr: 9, mainHead: HEAD, mainReviewed: { head: OLD, verdict: "pass" } }); // prettier-ignore
  assert.equal((await p["merge-main"].run(stale)).blocked, "merge-main-no-receipt");
  assert.deepEqual(f.calls, []);
});

test("pull-request-main: runs issuekit pr --base main --head develop in the main checkout", async () => {
  const { p, f } = parts([["issuekit pr 159", ok("https://x/pull/9")], ["gh pr list --head develop --base main", prRow("OPEN", HEAD, 9)]]); // prettier-ignore
  assert.deepEqual(await p["pull-request-main"].run(ctxOf({ ways: DEVELOP })), { ok: true, facts: { mainPr: 9 } }); // prettier-ignore
  assert.equal(f.calls[0], "issuekit pr 159 --base main --head develop @/p");
  const refused = await parts([["issuekit pr 159", fail("STOP ✗ — no pull request opened")]]).p["pull-request-main"].run(ctxOf({ ways: DEVELOP })); // prettier-ignore
  assert.deepEqual(refused, { blocked: "pull-request-main-refused", text: "STOP ✗ — no pull request opened" }); // prettier-ignore
});

test("pull-request-main: done with an open develop → main pull request, or nothing ahead of main", async () => {
  const ctx = ctxOf({ ways: DEVELOP });
  assert.equal(await parts([["gh pr list", prRow("OPEN", HEAD, 9)]]).p["pull-request-main"].done(ctx), true); // prettier-ignore
  assert.equal(ctx.mainPr, 9);
  assert.equal(await parts([["gh pr list", prRow("MERGED", HEAD, 8)], [COMPARE, ok("0")]]).p["pull-request-main"].done(ctxOf({ ways: DEVELOP })), true); // prettier-ignore
  assert.equal(await parts([["gh pr list", ok("[]")], [COMPARE, ok("2")]]).p["pull-request-main"].done(ctxOf({ ways: DEVELOP })), false); // prettier-ignore
});

test("merge-main: watches the checks, then issuekit pr merge --when-green --expect-head in the main checkout; a red check merges nothing", async () => {
  const ctx = mainCtx(true);
  const good = parts([["gh pr checks 9 --watch", ok()], ["issuekit pr merge", ok("merged ✓ PR #9")]]); // prettier-ignore
  assert.deepEqual(await good.p["merge-main"].run(ctx), { ok: true });
  assert.deepEqual(good.f.calls, [`${HELD_LABEL_READ} @/p`, "gh pr checks 9 --watch --fail-fast --interval 15 @/p", `issuekit pr merge 9 --when-green --expect-head ${HEAD} @/p`]); // prettier-ignore
  const red = parts([["gh pr checks 9 --watch", fail("")], ["gh pr checks 9 --json", checks([{ name: "unit", bucket: "fail" }])]]); // prettier-ignore
  assert.equal((await red.p["merge-main"].run(ctx)).repair, true);
  assert.equal(red.f.calls.filter((c) => c.startsWith("issuekit")).length, 0);
});

test("merge-main (#201): a conflicting develop → main pull request is repair naming its resolve command; another refusal stays merge-main-refused", async () => {
  const ctx = mainCtx(true);
  const merge = (/** @type {string} */ stderr) => parts([["gh pr checks 9 --watch", ok()], ["issuekit pr merge", fail(stderr)]]).p["merge-main"].run(ctx); // prettier-ignore
  const r = await merge(`not green ✗ PR #9 — NOT merged:\n  ${conflictBlocker(9)}`);
  assert.equal("blocked" in r, false);
  assert.ok("repair" in r && r.repair === true);
  assert.match(String(r.text), /^Pull request #9 conflicts[^\n]*Run `issuekit pr update 9 --resolve`[^\n]*then call publish again\./); // prettier-ignore
  assert.deepEqual(await merge("not green ✗ PR #9 — NOT merged:\n  ci: FAILURE"), { blocked: "merge-main-refused", text: "not green ✗ PR #9 — NOT merged:\n  ci: FAILURE" }); // prettier-ignore
});

test("merge-main (#201): the blocker line names the pull request; a blocker on stdout only is no conflict", async () => {
  const ctx = mainCtx(true);
  const run = (/** @type {RunOut} */ out) => parts([["gh pr checks 9 --watch", ok()], ["issuekit pr merge", out]]).p["merge-main"].run(ctx); // prettier-ignore
  const r = await run(fail(`not green ✗ PR #9 — NOT merged:\n  ${conflictBlocker(9)}`));
  assert.match(String("repair" in r && r.text), /^Pull request #9 conflicts[^\n]*so nothing was merged\. Run `issuekit pr update 9 --resolve`/); // prettier-ignore
  const plain = "not green ✗ PR #9 — NOT merged:\n  ci: FAILURE";
  assert.deepEqual(await run(fail(plain, `  ${conflictBlocker(9)}`)), { blocked: "merge-main-refused", text: plain }); // prettier-ignore
});

/** merge-main in a repo that holds its tests (#256), with a fake clock. @param {[string, RunOut | RunOut[]][]} rules */
const heldMain = (rules) => {
  const c = fakeClock();
  const { p, f } = parts([[HELD_LABEL_READ, ok("{}")], ["gh repo view", ok("o/alpha-app\n")], ...rules, ["gh pr checks 9 --watch", ok()], ["issuekit pr merge 9", ok("merged ✓ PR #9")]], { now: c.now, sleep: c.sleep }); // prettier-ignore
  return { run: () => p["merge-main"].run(mainCtx(true)), keys: () => f.calls.map((k) => k.replace(/ @\/p$/, "")) }; // prettier-ignore
};
const MAIN_RUNS = `gh run list -R o/alpha-app --commit ${HEAD} --event pull_request`;
const A_RUN = ok(JSON.stringify([{ databaseId: 56, displayTitle: "run-tests", status: "queued" }])); // prettier-ignore
const MAIN_VIEW = "gh pr view 9 --json labels,mergeable";

test("merge-main (#256): held, no run → the label goes on pull request 9 in the main checkout, the run starts, then watch and merge at the reviewed head", async () => {
  const m = heldMain([[MAIN_RUNS, [ok("[]"), A_RUN]], ["gh run view 56", ok('{"status":"queued","jobs":[]}')], [MAIN_VIEW, ok('{"labels":[],"mergeable":"MERGEABLE"}')], ["gh pr edit 9 --add-label run-tests", ok()]]); // prettier-ignore
  assert.deepEqual(await m.run(), { ok: true });
  const k = m.keys();
  const order = ["gh pr edit 9 --add-label run-tests", "gh pr checks 9 --watch --fail-fast --interval 15", `issuekit pr merge 9 --when-green --expect-head ${HEAD}`]; // prettier-ignore
  assert.deepEqual(
    k.filter((x) => order.includes(x)),
    order,
  );
});

test("merge-main (#256): held, a conflict → no label, back to Fix, nothing merged; the label unreadable → tests-not-started, nothing merged", async () => {
  const conflict = heldMain([[MAIN_RUNS, ok("[]")], [MAIN_VIEW, ok('{"labels":[],"mergeable":"CONFLICTING"}')]]); // prettier-ignore
  const r = await conflict.run();
  assert.match(String(r.repair && r.text), /^Pull request #9 conflicts[^\n]*so nothing was merged\. Run `issuekit pr update 9 --resolve`/); // prettier-ignore
  assert.equal(conflict.keys().some((x) => x.startsWith("gh pr edit") || x.startsWith("issuekit pr merge")), false); // prettier-ignore
  const c = fakeClock();
  const { p, f } = parts([[HELD_LABEL_READ, fail("HTTP 500")], ["issuekit pr merge 9", ok("merged")]], { now: c.now, sleep: c.sleep }); // prettier-ignore
  assert.equal((await p["merge-main"].run(mainCtx(true))).blocked, "tests-not-started");
  assert.equal(
    f.calls.some((x) => x.startsWith("issuekit pr merge")),
    false,
  );
});

test("merge-main: no develop → main pull request is blocked; done only when merged or landed", async () => {
  const { p, f } = parts([]);
  const r = await p["merge-main"].run(ctxOf({ ways: DEVELOP }));
  assert.equal(r.blocked, "merge-main-no-pull-request");
  assert.deepEqual(f.calls, []);
  assert.equal(await parts([["gh pr view 9", ok('{"state":"MERGED"}')]]).p["merge-main"].done(ctxOf({ ways: DEVELOP, mainPr: 9 })), true); // prettier-ignore
  assert.equal(await parts([["gh pr view 9", ok('{"state":"OPEN"}')], ["gh api", ok("1")]]).p["merge-main"].done(ctxOf({ ways: DEVELOP, mainPr: 9 })), false); // prettier-ignore
});
