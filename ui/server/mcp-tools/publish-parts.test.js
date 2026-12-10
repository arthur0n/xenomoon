// The real Publish parts over fake runners: no git, gh, Codex or timers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import { pushArgs, TEXT_CAP } from "./publish-parts.js";
import { BRANCH, HEAD, OLD, ctxOf, fail, ok, parts, prRow } from "./publish-parts.fixture.js";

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
  assert.deepEqual(await p.push.run(ctxOf()), { ok: true });
  assert.deepEqual(f.calls, [`issuekit push-check ${BRANCH} @/p-159`, `git push -u origin ${BRANCH} @/p-159`]); // prettier-ignore
});

test("push: a push-check refusal is blocked push-refused with the verb's stderr, nothing pushed", async () => {
  const { p, f } = parts([["issuekit push-check", fail("STOP ✗ — 1 blocker(s)\n  • tree is dirty", "# receipt")]]); // prettier-ignore
  assert.deepEqual(await p.push.run(ctxOf()), { blocked: "push-refused", text: "STOP ✗ — 1 blocker(s)\n  • tree is dirty" }); // prettier-ignore
  assert.equal(f.calls.length, 1);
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
});

test("review: verdict fix is repair with the review's text; pass is ok with the reviewed head", async () => {
  const base = { posted: true, counts: null, head: HEAD.toUpperCase(), pr: 7, issue: "159", text: "posted" }; // prettier-ignore
  /** @type {unknown[]} */ const seen = [];
  /** @param {unknown} input @param {unknown} send */
  const review = async (input, send) => (seen.push(input, typeof send), { ...base, verdict: "fix", receipt: "P1: login bypass" }); // prettier-ignore
  assert.deepEqual(await parts([], { review }).p.review.run(ctxOf()), { repair: true, text: "P1: login bypass" }); // prettier-ignore
  assert.deepEqual(seen, [{ issue: "159", cwd: "/p-159" }, "function"]);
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
  assert.deepEqual(await good.p.merge.run(ctx), { ok: true });
  assert.deepEqual(good.f.calls, ["issuekit pr merge 7 --when-green @/p-159"]);
  const red = await parts([["issuekit pr merge", fail("not green ✗ PR #7 — NOT merged:\n  ci: FAILURE")]]).p.merge.run(ctx); // prettier-ignore
  assert.deepEqual(red, { blocked: "merge-refused", text: "not green ✗ PR #7 — NOT merged:\n  ci: FAILURE" }); // prettier-ignore
});

test("merge: done only when the pull request is merged", async () => {
  assert.equal(await parts([["gh pr view 7", ok('{"state":"MERGED"}')]]).p.merge.done(ctxOf({ pr: 7 })), true); // prettier-ignore
  assert.equal(await parts([["gh pr view 7", ok('{"state":"OPEN"}')]]).p.merge.done(ctxOf({ pr: 7 })), false); // prettier-ignore
});
