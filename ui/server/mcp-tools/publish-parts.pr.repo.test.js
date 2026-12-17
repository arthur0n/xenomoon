// #198: the kept review applies only to the review of the same repo and head; the repo goes to
// the sentToFix read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewPart } from "./publish-parts.pr.js";
import { HEAD, ctxOf } from "./publish-parts.fixture.js";

const counts = { p0: 0, p1: 1, p2: 0, p3: 0 };
const kept = { head: HEAD, counts, text: "## [P1] t", repo: "alpha-site" };
const receipt = { sha: HEAD, verdict: /** @type {const} */ ("fix"), counts };
const x = /** @type {import("./publish-parts.io.js").Io} */ (/** @type {unknown} */ ({}));

/** @param {string | undefined} child */
async function runFor(child) {
  /** @type {unknown[]} */ const asked = [];
  /** @type {unknown[]} */ const reviews = [];
  /** @param {unknown} input */
  const review = async (input) => (reviews.push(input), { posted: true, verdict: "pass", head: HEAD, pr: 7, issue: "159", text: "", receipt: "" }); // prettier-ignore
  /** @param {unknown[]} a */
  const sentToFix = (...a) => (asked.push(a), undefined);
  const ctx = ctxOf({ receipt, review: kept, ...(child ? { child } : {}) });
  const res = await reviewPart(x, /** @type {any} */ ({ review, send: () => undefined, sentToFix })).run(ctx); // prettier-ignore
  return { res, asked, reviews };
}

test("kept review of B at head H: not applied to A's review at H (a review runs), applied to B's", async () => {
  const a = await runFor("alpha-app");
  assert.equal(a.reviews.length, 1, "A runs its own review");
  assert.deepEqual(a.asked, [["159", "alpha-app"]], "the sentToFix read gets the repo");
  assert.deepEqual(a.res, { ok: true, facts: { reviewed: { head: HEAD, verdict: "pass" } } });
  const b = await runFor("alpha-site");
  assert.equal(b.reviews.length, 0);
  assert.equal("repair" in b.res && b.res.repair, true);
  const none = await runFor(undefined);
  assert.equal(none.reviews.length, 1, "a call with no repo is not B's");
});
