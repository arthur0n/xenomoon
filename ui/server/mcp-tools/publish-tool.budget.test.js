// #164 as one walk: an issue at fix 3/3 at Publish whose review still finds serious problems. The
// publish tool stops with the owner's card (the complete findings, two answers); each answer does
// what it says over the real tasks store, a fake gh and a reviewer stub; no network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { testTempDir } from "../../lib/test-temp-dir.js";

process.env.XENOMOON_DOMAIN ??= "webapp";
process.env.GAME_DIR = testTempDir("xeno-publish-budget-");
const store = await import("../features/tasks/tasks-store.js");
const { acceptReview } = await import("./publish-accept.js");
const { parseReviewReceipt } = await import("../../lib/merge-decision.js");
const { FINDINGS, HEAD, NOW, flow, receipt, rig, seed } = await import("./publish-review-test-support.js"); // prettier-ignore

/** @typedef {import("../../lib/types.js").Task} Task */
const TWO = { p0: 0, p1: 2, p2: 0, p3: 0 };
const NEW = "c".repeat(40);
const MERGE = "Merge as it is";
const ROUND = "One more fix round";
const OWNER = /** @type {const} */ ({ by: "owner" });
/** #159 at Publish with the PR review count used (#217: `prFix` present, 3 of 3). */
const PR_USED = { fix: 0, prFix: 3 };

beforeEach(() => {
  seed(PR_USED);
});

const card = () => store.openWaitCard(store.readTasks(), 159);
/** @param {Task | undefined} c */
const labels = (c) => (c?.options ?? []).map((o) => (typeof o === "string" ? o : o.label));
/** @param {string} id @param {string} text @param {boolean} [typed] */
const ownerSays = (id, text, typed) =>
  store.applyTaskOp({ op: "update", id, answer: text, ...(typed ? { typed } : {}) }, NOW, OWNER);
/** The owner's side of the session: status lines and the orchestrator's turns. */
function owner() {
  /** @type {string[]} */ const status = [];
  /** @type {string[]} */ const turns = [];
  const io = {
    /** @param {import("../../lib/types.js").OutMsg} m */
    send: (m) => void (m.type === "status" && status.push(String(m.text))),
    /** @param {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} m */
    push: (m) => void turns.push(/** @type {{ text?: string }[]} */ (m.message.content)[0]?.text ?? ""), // prettier-ignore
  };
  return { status, turns, io };
}

/** The start of every walk: the review answers "fix" (P0 0 · P1 2) over the used budget. */
async function stopped() {
  const comments = /** @type {string[]} */ ([]);
  const r = rig({ comments, counts: TWO });
  const out = await r.call();
  const c = card();
  assert.ok(c, "the owner's card is open");
  return { r, out, comments, id: c.id };
}

test("start: STOPPED in plain words; Waiting for the owner from Publish; the card holds the complete findings and two answers", async () => {
  const { r, out } = await stopped();
  assert.equal(r.reviews.count, 1);
  assert.match(out, /^STOPPED: the review found P0 0 · P1 2 on commit aaaaaaaaaaaa\. The fix budget of #159 is used, so it did not go back to Fix; it waits for the owner\./); // prettier-ignore
  assert.deepEqual({ at: flow().at, from: flow().from }, { at: "waiting-owner", from: "publish" });
  const c = card();
  assert.ok(FINDINGS.length > 500, "the fixture is longer than a note may be");
  assert.equal(c?.findings, `P0 0 · P1 2 · P2 0 · P3 0 on commit ${HEAD.slice(0, 12)}\n\n${FINDINGS}`); // prettier-ignore
  assert.deepEqual(labels(c), [MERGE, ROUND]);
});

test("walk A: One more fix round → Fix at 4 of 4, the review gone; a later fix review over the budget opens the card again", async () => {
  const { id } = await stopped();
  assert.equal(ownerSays(id, ROUND).error, undefined);
  const s = flow();
  assert.deepEqual({ at: s.at, fix: s.fix, prFix: s.prFix, fixGranted: s.fixGranted, review: s.review }, { at: "fix", fix: 0, prFix: 4, fixGranted: 1, review: undefined }); // prettier-ignore
  assert.match(store.readTasks().find((t) => t.kind === "flow")?.title ?? "", /PR fix 4\/4/);
  for (const to of ["commit", "publish"]) {
    const m = store.applyTaskOp({ op: "flow", issue: 159, to }, NOW);
    assert.equal(m.error, undefined, `${to}: ${m.error}`);
  }
  const again = rig({ head: NEW, comments: [], counts: TWO });
  assert.match(await again.call(), /^STOPPED: the review found P0 0 · P1 2 on commit cccccccccccc/);
  assert.equal(again.reviews.count, 1);
  assert.deepEqual({ at: flow().at, from: flow().from }, { at: "waiting-owner", from: "publish" });
  assert.notEqual(card()?.id, id);
  assert.deepEqual(labels(card()), [MERGE, ROUND]);
});

test("walk B: Merge as it is → the accepted receipt for that head, back at Publish; the next publish call reviews zero more times and merges", async () => {
  const { r, comments, id } = await stopped();
  const pick = ownerSays(id, MERGE);
  assert.ok(pick.accept, "the pick comes back as accept");
  const o = owner();
  assert.equal(acceptReview(pick.accept, o.io, r.acceptDeps).accepted, true);
  assert.deepEqual(parseReviewReceipt(comments.at(-1) ?? ""), { sha: HEAD, verdict: "accepted", counts: TWO }); // prettier-ignore
  assert.equal(flow().at, "publish");
  assert.equal(card(), undefined);
  assert.match(o.turns[0] ?? "", /call the publish tool for #159\.$/);
  const out = await r.call();
  assert.equal(r.reviews.count, 1, "the reviewer ran once, before the card");
  assert.match(out, /^PUBLISHED: #159/);
  assert.ok(r.calls.some((c) => c.startsWith("issuekit pr merge 7")));
});

test("walk C: a board from before: today's card; the pick returns to Publish; a fix receipt with no kept review is reviewed once and the new card opens", async () => {
  // A move to Fix with no kept review is free (#217): never refused at the used PR count.
  assert.equal(store.applyTaskOp({ op: "flow", issue: 159, to: "fix" }, NOW).error, undefined);
  assert.deepEqual({ at: flow().at, prFix: flow().prFix, fixBy: flow().fixBy }, { at: "fix", prFix: 3, fixBy: "free" }); // prettier-ignore
  // A Publish wait with no kept review (a board from before) offers the return only.
  seed(PR_USED);
  assert.equal(
    store.applyTaskOp({ op: "flow", issue: 159, to: "waiting-owner", why: "The owner must choose." }, NOW).error, // prettier-ignore
    undefined,
  );
  assert.deepEqual(labels(card()), ["Go on at Publish"]);
  assert.equal(ownerSays(card()?.id ?? "", "Go on at Publish").error, undefined);
  assert.equal(flow().at, "publish");
  const r = rig({ comments: [receipt(HEAD, "fix", TWO)], counts: TWO });
  assert.match(await r.call(), /^STOPPED: the review found P0 0 · P1 2/);
  assert.equal(r.reviews.count, 1);
  assert.deepEqual(labels(card()), [MERGE, ROUND]);
  assert.equal(card()?.findings?.endsWith(FINDINGS), true);
});

test("the owner's Other on the card moves nothing and keeps the findings (#288)", async () => {
  const { id } = await stopped();
  assert.equal(ownerSays(id, "why is P1 there?", true).error, undefined);
  assert.deepEqual({ at: flow().at, fixGranted: flow().fixGranted }, { at: "waiting-owner", fixGranted: undefined }); // prettier-ignore
  const closed = store.readTasks().find((t) => t.id === id);
  assert.equal(closed?.other, "why is P1 there?");
  assert.equal(closed?.findings?.endsWith(FINDINGS), true);
});

test("Merge as it is on a pull request with a new commit: nothing posted; the card closed with why, the review cleared, back at Publish", async () => {
  const { comments, id } = await stopped();
  const pick = ownerSays(id, MERGE);
  assert.ok(pick.accept);
  const moved = rig({ head: NEW, comments, counts: TWO });
  const before = comments.length;
  const o = owner();
  assert.equal(acceptReview(pick.accept, o.io, moved.acceptDeps).accepted, false);
  assert.equal(comments.length, before, "no receipt posted");
  const closed = store.readTasks().find((t) => t.id === id);
  assert.deepEqual({ status: closed?.status, note: closed?.note }, { status: "done", note: "Nothing was accepted: the pull request has a new commit." }); // prettier-ignore
  assert.deepEqual({ at: flow().at, review: flow().review }, { at: "publish", review: undefined });
  assert.match(o.status[0] ?? "", /nothing was accepted, the pull request has a new commit\. #159 is back at Publish/); // prettier-ignore
  assert.match(o.turns[0] ?? "", /Nothing was accepted because the pull request has a new commit\. Call the publish tool for #159 \(it reviews the current commit/); // prettier-ignore
});
