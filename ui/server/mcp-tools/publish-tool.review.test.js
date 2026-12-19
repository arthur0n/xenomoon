// #164: the publish tool with the real review and merge parts over a fake gh, a reviewer stub and
// the real tasks store on a temp board. A kept review on the same head is not run again; a head the
// owner accepted merges without a review; a new head after an acceptance is reviewed again; the
// review's findings are kept on the flow task before the move to Fix, and a used fix budget stops
// with the owner's card holding them.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-publish-review-"));
const store = await import("../features/tasks/tasks-store.js");
const { COUNTS, FINDINGS, HEAD, OLD, flow, receipt, rig, seed } = await import("./publish-review-test-support.js"); // prettier-ignore

/** #159 at Publish with the PR review count used (#217: `prFix` present, 3 of 3). */
const PR_USED = { fix: 0, prFix: 3 };

beforeEach(() => {
  seed(PR_USED);
});

test("a fix review over the used budget: findings kept before the move; the answer says what happened; the card holds them", async () => {
  const r = rig({ comments: [] });
  const out = await r.call();
  assert.equal(r.reviews.count, 1);
  assert.match(out, /^STOPPED: the review found P0 0 · P1 1 on commit aaaaaaaaaaaa\. The fix budget of #159 is used/); // prettier-ignore
  assert.match(out, /"Merge as it is" or "One more fix round"\. Stop here/);
  assert.equal(flow().at, "waiting-owner");
  assert.deepEqual(flow().review, { head: HEAD, counts: COUNTS, text: FINDINGS });
  assert.equal(store.openWaitCard(store.readTasks(), 159)?.findings?.endsWith(FINDINGS), true);
});

test("a second publish call on the same head with a kept review calls the reviewer zero more times", async () => {
  const comments = /** @type {string[]} */ ([]);
  await rig({ comments }).call();
  // the issue is at Publish again with the review kept (e.g. its card rebuilt), same head
  seed({ ...PR_USED, review: flow().review });
  const r = rig({ comments });
  const out = await r.call();
  assert.equal(r.reviews.count, 0);
  assert.match(out, /^STOPPED: the review found P0 0 · P1 1/);
  assert.equal(flow().at, "waiting-owner");
  assert.equal(store.openWaitCard(store.readTasks(), 159)?.findings?.endsWith(FINDINGS), true);
});

test("an accepted head merges without a review run; the kept review is cleared", async () => {
  seed({ review: { head: HEAD, counts: COUNTS, text: FINDINGS } });
  const r = rig({ comments: [receipt(HEAD, "fix"), receipt(HEAD, "accepted")] });
  const out = await r.call();
  assert.equal(r.reviews.count, 0);
  assert.match(out, /^PUBLISHED: #159 is now at Waiting for the proof\./);
  assert.match(out, /- review: already done/);
  assert.ok(r.calls.some((c) => c.startsWith("issuekit pr merge 7 --when-green")));
  assert.equal(flow().review, undefined);
});

test("a new head after an acceptance is reviewed again", async () => {
  seed({ review: { head: OLD, counts: COUNTS, text: FINDINGS } });
  const r = rig({ comments: [receipt(OLD, "fix"), receipt(OLD, "accepted")], verdict: "pass" });
  const out = await r.call();
  assert.equal(r.reviews.count, 1);
  assert.match(out, /^PUBLISHED: #159/);
  assert.equal(flow().review, undefined);
});
