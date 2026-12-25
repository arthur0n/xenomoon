// #162: a Publish review with P0/P1 findings first answers FINDINGS (no move, no round); after the
// senior-analyst's judgement the next call routes: all rejected → "rejected" receipt and merge;
// some open → one Fix round with only those; a rejected P0 → waits for the owner. Real review and
// merge parts over a fake gh, a reviewer stub and the real tasks store on a temp board.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.XENOMOON_DOMAIN ??= "webapp";
process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-publish-findings-"));
const store = await import("../features/tasks/tasks-store.js");
const { writeRejection } = await import("../features/tasks/tasks-store.review.js");
const { parseReviewReceipt } = await import("../../lib/merge-decision.js");
const { mergeRecheck } = await import("./codex-tool.pr-recheck.js");
const { HEAD, NOW, OLD, flow, receipt, rig, seed } = await import("./publish-review-test-support.js"); // prettier-ignore

const ONE = { p0: 0, p1: 1, p2: 0, p3: 0 };
const TWO = { p0: 0, p1: 2, p2: 0, p3: 0 };
const P0 = { p0: 1, p1: 0, p2: 0, p3: 0 };
/** @param {[string, string][]} blocks @param {typeof ONE} c */
const text = (blocks, c) =>
  [...blocks.map(([sev, title]) => `## [${sev}] ${title}\n- what: it breaks.\n`), `TOTAL: ${blocks.length} findings (${c.p0} P0, ${c.p1} P1, ${c.p2} P2, ${c.p3} P3)`].join("\n"); // prettier-ignore
const ONE_TEXT = text([["P1", "login bypass"]], ONE);
const TWO_TEXT = text(
  [
    ["P1", "login bypass"],
    ["P1", "cache key"],
  ],
  TWO,
);
const P0_TEXT = text([["P0", "data loss"]], P0);
/** @param {string} id @param {string} [head] */
const reject = (id, head = HEAD) =>
  writeRejection(159, id, { kind: "not-caused", reason: "Older code.", evidence: "src/a.js:3", head, by: "senior-analyst", at: NOW }); // prettier-ignore

beforeEach(() => {
  seed({ fix: 0 });
});

test("first call with a P1: FINDINGS lists it with id, names the head and the senior-analyst; nothing moved, no round", async () => {
  const r = rig({ comments: [], counts: ONE, findings: ONE_TEXT });
  const out = await r.call();
  assert.equal(r.reviews.count, 1);
  assert.match(out, /^FINDINGS: the review of commit aaaaaaaaaaaa found P0 0 · P1 1\. Nothing moved and no fix round was spent\.\n- F1 \[P1\] login bypass\nDispatch the senior-analyst in the foreground \(never the author of the code\)/); // prettier-ignore
  assert.match(out, new RegExp(`mcp__ui__reject_finding \\(issue 159, head ${HEAD}`));
  assert.deepEqual({ at: flow().at, fix: flow().fix, asked: flow().review?.asked }, { at: "publish", fix: 0, asked: true }); // prettier-ignore
  assert.ok(!r.calls.some((c) => c.startsWith("issuekit pr merge")));
});

test("a valid P1 rejection, then publish: no round, the rejected receipt posted, the merge called with --expect-head, the rejection listed", async () => {
  const comments = /** @type {string[]} */ ([]);
  const r = rig({ comments, counts: ONE, findings: ONE_TEXT });
  await r.call();
  assert.ok(!("error" in reject("F1")));
  const out = await r.call();
  assert.equal(r.reviews.count, 1, "the second call reviews nothing");
  assert.deepEqual(parseReviewReceipt(comments.at(-1)), { sha: HEAD, verdict: "rejected", counts: ONE }); // prettier-ignore
  assert.match(comments.at(-1) ?? "", /- rejected: F1$/);
  assert.ok(r.calls.some((c) => c.startsWith(`issuekit pr merge 7 --when-green --expect-head ${HEAD}`))); // prettier-ignore
  assert.match(out, /^PUBLISHED: #159/);
  assert.match(out, /Rejected findings \(not fixed\):\n- F1 \[P1\] login bypass \(rejected: not-caused, src\/a\.js:3\)$/); // prettier-ignore
  assert.deepEqual({ fix: flow()?.fix, review: flow()?.review }, { fix: 0, review: undefined });
});

test("the rejected receipt keeps the reviewer of the fix receipt it answers (#272)", async () => {
  const comments = /** @type {string[]} */ ([]);
  const r = rig({ comments, counts: ONE, findings: ONE_TEXT, reviewer: "Claude claude-fable-5-2" }); // prettier-ignore
  await r.call();
  assert.ok(!("error" in reject("F1")));
  await r.call();
  assert.deepEqual(parseReviewReceipt(comments.at(-1)), { sha: HEAD, verdict: "rejected", counts: ONE, reviewer: "Claude claude-fable-5-2" }); // prettier-ignore
});

test("mixed batch (F1 rejected, F2 open):one Fix move; BACK TO FIX lists only F2 to fix, F1 as rejected", async () => {
  const r = rig({ comments: [], counts: TWO, findings: TWO_TEXT });
  await r.call();
  reject("F1");
  const out = await r.call();
  assert.match(out, /^BACK TO FIX: review — the open findings to fix:\n- F2 \[P1\] cache key\nRejected, not to fix:\n- F1 \[P1\] login bypass \(rejected: not-caused, src\/a\.js:3\) Dispatch the fix/); // prettier-ignore
  assert.deepEqual(
    { at: flow().at, fix: flow().fix, prFix: flow().prFix },
    { at: "fix", fix: 0, prFix: 1 },
  );
  assert.ok(!r.calls.some((c) => c.startsWith("gh pr comment")), "no receipt posted");
});

test("nothing rejected after FINDINGS: the second call moves to Fix once", async () => {
  const r = rig({ comments: [], counts: ONE, findings: ONE_TEXT });
  await r.call();
  assert.match(await r.call(), /^BACK TO FIX: review — the open findings to fix:\n- F1 \[P1\] login bypass Dispatch/); // prettier-ignore
  assert.deepEqual(
    { at: flow().at, fix: flow().fix, prFix: flow().prFix },
    { at: "fix", fix: 0, prFix: 1 },
  );
});

test("a rejected P0: Waiting for the owner with its card open, the answer names it; no round, no receipt, no merge, the review kept", async () => {
  const r = rig({ comments: [], counts: P0, findings: P0_TEXT });
  await r.call();
  reject("F1");
  const out = await r.call();
  assert.match(out, /^WAITING: #159 waits for the owner's card\(s\) on the rejected P0 F1 of the review of commit aaaaaaaaaaaa: one card per P0/); // prettier-ignore
  assert.match(out, /\n- F1 \[P0\] data loss \(rejected: not-caused, src\/a\.js:3\)\nCard \S+ is open for the owner/); // prettier-ignore
  assert.deepEqual({ at: flow().at, fix: flow().fix, head: flow().review?.head }, { at: "waiting-owner", fix: 0, head: HEAD }); // prettier-ignore
  assert.deepEqual(store.openWaitCard(store.readTasks(), 159)?.options?.map((o) => (typeof o === "string" ? o : o.label)), ["Rejection stands", "Fix it"]); // prettier-ignore
  assert.ok(
    !r.calls.some((c) => c.startsWith("gh pr comment") || c.startsWith("issuekit pr merge")),
  );
});

test("a rejection judged on an old head does not enable the merge of a new head", async () => {
  const old = rig({ head: OLD, comments: [], counts: ONE, findings: ONE_TEXT });
  await old.call();
  reject("F1", OLD);
  // a push after the review: the pull request's head is now HEAD
  const r = rig({ comments: [receipt(OLD, "fix", ONE)], counts: ONE, findings: ONE_TEXT });
  const out = await r.call();
  assert.equal(r.reviews.count, 1, "the new head is reviewed");
  assert.match(out, /^FINDINGS: the review of commit aaaaaaaaaaaa/);
  assert.ok(
    !r.calls.some((c) => c.startsWith("gh pr comment") || c.startsWith("issuekit pr merge")),
  );
  assert.equal(flow().review?.findings?.[0]?.rejection, undefined);
});

test("the used budget: FINDINGS first, then nothing rejected → the #164 card as before", async () => {
  seed({ fix: 0, prFix: 3 });
  const r = rig({ comments: [], counts: ONE, findings: ONE_TEXT });
  assert.match(await r.call(), /^FINDINGS:/);
  assert.match(await r.call(), /^STOPPED: the review found P0 0 · P1 1 on commit aaaaaaaaaaaa\. The fix budget of #159 is used/); // prettier-ignore
  assert.equal(flow().at, "waiting-owner");
  assert.ok(store.openWaitCard(store.readTasks(), 159));
});

test("after a re-check that carried a rejected F1: FINDINGS asks only about F2; F2 rejected → the rejected receipt, no extra round", async () => {
  const f1 = { id: "F1", severity: /** @type {const} */ ("P1"), title: "login bypass", text: "## [P1] login bypass\n- what: it breaks.\n" }; // prettier-ignore
  const f2 = { id: "F2", severity: /** @type {const} */ ("P1"), title: "cache key", text: "## [P1] cache key\n- what: it breaks.\n" }; // prettier-ignore
  const rejection = { kind: /** @type {const} */ ("not-caused"), reason: "Older code.", evidence: "src/a.js:3", head: OLD, by: "senior-analyst", at: NOW }; // prettier-ignore
  // Head A: F1 rejected, F2 open → Fix. Head B: the re-check keeps F2 open and carries F1.
  const kept = mergeRecheck("EARLIER F2: open\nTOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)", { from: OLD, earlier: [f2], rejected: [{ ...f1, rejection }] }); // prettier-ignore
  assert.ok(!("error" in kept));
  assert.deepEqual(kept.counts, ONE);
  const comments = /** @type {string[]} */ ([]);
  const r = rig({ comments, counts: ONE, findings: kept.text, kept });
  const first = await r.call();
  assert.match(first, /^FINDINGS: the review of commit aaaaaaaaaaaa found P0 0 · P1 1\. Nothing moved and no fix round was spent\.\n- F2 \[P1\] cache key\nRejected earlier, not to judge again:\n- F1 \[P1\] login bypass \(rejected: not-caused, src\/a\.js:3\)\nDispatch/); // prettier-ignore
  assert.ok(!("error" in reject("F2")));
  await r.call();
  assert.equal(r.reviews.count, 1, "the second call reviews nothing");
  assert.equal(flow().fix, 0, "no extra round");
  assert.deepEqual(parseReviewReceipt(comments.at(-1)), { sha: HEAD, verdict: "rejected", counts: ONE }); // prettier-ignore
  assert.ok(r.calls.some((c) => c.startsWith(`issuekit pr merge 7 --when-green --expect-head ${HEAD}`))); // prettier-ignore
});
