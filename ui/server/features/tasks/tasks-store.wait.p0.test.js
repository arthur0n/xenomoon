// #162 row 3: rejected P0s of a Publish review wait for the owner's cards, one per P0 in finding
// order; each answer is saved and the next card opens; after the last answer exactly one move.
// The real store on a temp board, entered the way the publish tool enters it (op "flow").
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(testTempDir("xeno-wait-p0-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { findingsStanding, rejectionsClear, writeRejection, writeReview } = await import("./tasks-store.review.js"); // prettier-ignore

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-11T00:00:00.000Z";
const OWNER = /** @type {const} */ ({ by: "owner" });
const HEAD = "cd34".repeat(10);
const STANDS = "Rejection stands";
const FIX = "Fix it";
/** @param {[string, string][]} blocks */
const textOf = (blocks) => {
  const p0 = blocks.filter(([s]) => s === "P0").length;
  return [...blocks.map(([sev, title]) => `## [${sev}] ${title}\n- what: ${title} breaks.\n`), `TOTAL: ${blocks.length} findings (${p0} P0, ${blocks.length - p0} P1, 0 P2, 0 P3)`].join("\n"); // prettier-ignore
};
/** @param {string} by */
const rej = (by) => ({ kind: /** @type {const} */ ("cannot-happen"), reason: `No caller passes null (${by}).`, evidence: `src/${by}.js:12`, head: HEAD, by: "senior-analyst", at: NOW }); // prettier-ignore

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
});

/** #162 at Publish with a kept, judged review: `blocks` its findings, `rejected` the ids rejected;
 * then the publish tool's move to Waiting for the owner. @param {[string, string][]} blocks
 * @param {string[]} rejected @param {number} [fix] */
function waitOn(blocks, rejected, fix = 0) {
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "162", at: "publish", triage: 0, fix: 0, prFix: fix };
  const task = { id: "t1", title: "#162", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([task], null, 2) + "\n");
  const p0 = blocks.filter(([s]) => s === "P0").length;
  const counts = { p0, p1: blocks.length - p0, p2: 0, p3: 0 };
  writeReview(162, { head: HEAD, counts, text: textOf(blocks), asked: true });
  for (const id of rejected) {
    const w = writeRejection(162, id, rej(id));
    assert.ok(!("error" in w), JSON.stringify("error" in w && w.error));
  }
  return store.applyTaskOp({ op: "flow", issue: 162, to: "waiting-owner" }, NOW);
}
/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(readFileSync(tasksFile, "utf8")));
  return /** @type {Task[]} */ (parsed);
};
/** @returns {WaitFlow} */
const state = () => /** @type {WaitFlow} */ (board().find((t) => t.kind === "flow")?.flow);
const card = () => store.openWaitCard(board(), 162);
const openCards = () => board().filter((t) => t.wait === true && t.status !== "done");
/** @param {Task | undefined} c */
const labels = (c) => (c?.options ?? []).map((o) => (typeof o === "string" ? o : o.label));
/** The owner's click on the open card. @param {string} label */
const click = (label) =>
  store.applyTaskOp({ op: "update", id: card()?.id, answer: label }, NOW, OWNER);
const owners = () => state().review?.findings?.map((f) => f.owner);
const TWO_P0 = /** @type {[string, string][]} */ ([["P0", "data loss"], ["P0", "double charge"]]); // prettier-ignore

test("two rejected P0s: one open card, for the first; its text holds the P0, the kind, the reason and the evidence", () => {
  const r = waitOn(TWO_P0, ["F1", "F2"]);
  assert.equal(r.error, undefined, r.error);
  assert.equal(state().at, "waiting-owner");
  assert.equal(state().prFix, 0, "no fix round spent");
  assert.equal(openCards().length, 1);
  const c = card();
  assert.match(c?.title ?? "", /the P0 F1 of the pull-request review was rejected\. Does the rejection stand\? 2 rejected P0s/); // prettier-ignore
  assert.deepEqual(labels(c), [STANDS, FIX]);
  // #230: a rejected P0 card names its own why; the publish tool's move carries none.
  assert.match(c?.why ?? "", /rejected a P0 finding of the pull-request review/);
  const shown = c?.findings ?? "";
  assert.match(shown, /^F1 \[P0\] data loss \(review of commit cd34cd34cd34\)/);
  assert.ok(shown.includes("data loss breaks."), "the finding's text");
  assert.ok(shown.includes("Rejected by senior-analyst: cannot-happen"));
  assert.ok(shown.includes("Reason: No caller passes null (F1)."));
  assert.ok(shown.includes("Evidence: src/F1.js:12"));
  assert.ok(!shown.includes("double charge"), "only the first P0");
  assert.equal(c?.reviewed, undefined, "nothing a Merge as it is could accept");
});

test("Rejection stands on the first: saved, the second card opens, still waiting, no move, no round", () => {
  waitOn(TWO_P0, ["F1", "F2"]);
  const first = card()?.id;
  const r = click(STANDS);
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(owners(), ["stands", undefined]);
  assert.deepEqual({ at: state().at, prFix: state().prFix }, { at: "waiting-owner", prFix: 0 });
  assert.equal(board().find((t) => t.id === first)?.status, "done");
  assert.equal(openCards().length, 1);
  assert.notEqual(card()?.id, first);
  assert.match(card()?.findings ?? "", /^F2 \[P0\] double charge/);
  assert.match(r.info ?? "", /F1: "Rejection stands" is saved\. Card \S+ is open for the next rejected P0/); // prettier-ignore
});

test("the next card cannot open: the pick is refused with why, nothing is saved and the old card stays open (#350)", () => {
  waitOn(TWO_P0, ["F1", "F2"]);
  // An id so long that the meanings of the second P0's options pass the limit of the card check.
  const long = "F".repeat(320);
  const list = board().map((t) => {
    const review = t.flow?.review;
    if (!t.flow || !review) return t;
    const findings = review.findings?.map((f) => (f.id === "F2" ? { ...f, id: long } : f));
    return { ...t, flow: { ...t.flow, review: { ...review, findings } } };
  });
  writeFileSync(tasksFile, JSON.stringify(list, null, 2));
  const first = card()?.id;
  const before = board();
  const r = click(STANDS);
  assert.match(r.error ?? "", /^answer refused: the next card of #162 did not open: card refused: the "meaning" of "Rejection stands" has \d+ characters/); // prettier-ignore
  assert.match(r.error ?? "", new RegExp(`not saved and ${first} is still open`));
  assert.deepEqual(board(), before, "the file is unchanged");
  assert.deepEqual([openCards().length, card()?.id], [1, first]);
  assert.deepEqual(owners(), [undefined, undefined]);
});

test("every P0 stands and nothing open: back at Publish with the review kept; rejectionsClear passes; no round", () => {
  waitOn(TWO_P0, ["F1", "F2"]);
  click(STANDS);
  const r = click(STANDS);
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual({ at: state().at, prFix: state().prFix }, { at: "publish", prFix: 0 });
  assert.deepEqual(owners(), ["stands", "stands"]);
  assert.equal(state().review?.head, HEAD, "the kept review survives the wait");
  assert.equal(rejectionsClear(state().review), true);
  assert.equal(openCards().length, 0);
  assert.match(r.info ?? "", /Call publish again: it posts the "rejected" receipt/);
});

test("any Fix it: after the last card exactly one Fix move, one round, the Fix text names that P0", () => {
  waitOn(TWO_P0, ["F1", "F2"]);
  assert.equal(click(FIX).error, undefined);
  assert.equal(state().at, "waiting-owner", "no move before the last answer");
  const r = click(STANDS);
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual({ at: state().at, prFix: state().prFix }, { at: "fix", prFix: 1 });
  assert.equal(state().sentToFix?.head, HEAD);
  const note = board().find((t) => t.answer === STANDS && t.wait)?.note ?? "";
  assert.match(note, /BACK TO FIX: the open findings to fix:\n- F1 \[P0\] data loss\nRejected, not to fix:\n- F2 \[P0\] double charge/); // prettier-ignore
  assert.equal(openCards().length, 0);
});

test("mixed batch (an open P1, a rejected P0 that stands): the card first, then one Fix move listing only the P1", () => {
  const r0 = waitOn([["P0", "data loss"], ["P1", "cache key"]], ["F1"]); // prettier-ignore
  assert.equal(r0.error, undefined, r0.error);
  assert.match(card()?.findings ?? "", /^F1 \[P0\]/);
  const r = click(STANDS);
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual({ at: state().at, prFix: state().prFix }, { at: "fix", prFix: 1 });
  assert.match(r.info ?? "", /the open findings to fix:\n- F2 \[P1\] cache key\nRejected, not to fix:\n- F1 \[P0\] data loss/); // prettier-ignore
});

test("Fix it at a used budget: the #164 card as before", () => {
  waitOn([["P0", "data loss"]], ["F1"], 3);
  click(FIX);
  assert.deepEqual({ at: state().at, prFix: state().prFix }, { at: "waiting-owner", prFix: 3 });
  assert.deepEqual(labels(card()), ["Merge as it is", "One more fix round"]);
  assert.equal(state().review?.findings?.[0]?.owner, "fix");
});

test("findingsStanding: a rejected P0 the owner sent to Fix is open, not rejected", () => {
  const f = { severity: /** @type {const} */ ("P0"), title: "a", text: "a", rejection: rej("F1") };
  const review = { head: HEAD, counts: { p0: 2, p1: 0, p2: 0, p3: 0 }, text: "", findings: [{ id: "F1", ...f, owner: /** @type {const} */ ("fix") }, { id: "F2", ...f, owner: /** @type {const} */ ("stands") }] }; // prettier-ignore
  const s = findingsStanding(review);
  assert.deepEqual([s.open.map((x) => x.id), s.rejected.map((x) => x.id)], [["F1"], ["F2"]]);
});

test("each P0 card names its finding: an answer lands on the P0 the card shows, never on one rejected while it waited", () => {
  waitOn(TWO_P0, ["F2"]);
  const first = card();
  assert.deepEqual(first?.rejectedP0, { head: HEAD, id: "F2" });
  // While the issue waits, the analyst rejects F1, which now comes first in finding order.
  const w = writeRejection(162, "F1", rej("F1"));
  assert.ok(!("error" in w), JSON.stringify("error" in w && w.error));
  const r = click(STANDS);
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(owners(), [undefined, "stands"], "the answer lands on F2, the card's P0");
  assert.match(r.info ?? "", /^F2: "Rejection stands" is saved\. Card \S+ is open for the next rejected P0/); // prettier-ignore
  assert.equal(state().at, "waiting-owner");
  assert.deepEqual(card()?.rejectedP0, { head: HEAD, id: "F1" }, "F1 gets its own card");
  assert.match(card()?.findings ?? "", /^F1 \[P0\] data loss/);
});

test("a P0 card whose head is not the kept review's is closed as stale: nothing saved, the next card opens", () => {
  waitOn(TWO_P0, ["F1", "F2"]);
  const stale = card()?.id;
  const OTHER = "ef56".repeat(10);
  writeFileSync(tasksFile, JSON.stringify(board().map((t) => (t.id === stale ? { ...t, rejectedP0: { head: OTHER, id: "F1" } } : t)), null, 2)); // prettier-ignore
  const r = click(STANDS);
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(owners(), [undefined, undefined], "nothing recorded");
  const closed = board().find((t) => t.id === stale);
  assert.equal(closed?.status, "done");
  assert.match(closed?.note ?? "", /^Not recorded: this card is stale \(the card shows F1 of the review of commit ef56ef56ef56, but the kept review is of commit cd34cd34cd34\); nothing was saved\./); // prettier-ignore
  assert.deepEqual({ at: state().at, prFix: state().prFix }, { at: "waiting-owner", prFix: 0 });
  assert.equal(openCards().length, 1);
  assert.deepEqual(card()?.rejectedP0, { head: HEAD, id: "F1" });
});

/** The kept review replaced, at the SAME head, by one where no finding is rejected.
 * @param {[string, string][]} blocks */
const reReview = (blocks) => {
  const p0 = blocks.filter(([s]) => s === "P0").length;
  writeReview(162, { head: HEAD, counts: { p0, p1: blocks.length - p0, p2: 0, p3: 0 }, text: textOf(blocks), asked: true }); // prettier-ignore
};
/** The stale route with no rejected P0 waiting: nothing saved, no Fix move, no round, back at
 * Publish, the card closed with the stale note. @param {string | undefined} id @param {{ info?: string, error?: string }} r */
function backAtPublishStale(id, r) {
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual({ at: state().at, prFix: state().prFix }, { at: "publish", prFix: 0 });
  assert.ok(!owners()?.some(Boolean), "nothing recorded");
  assert.equal(openCards().length, 0);
  const closed = board().find((t) => t.id === id);
  assert.equal(closed?.status, "done");
  assert.match(closed?.note ?? "", /Not recorded: this card is stale/);
  assert.match(r.info ?? "", /back at Publish and no fix round was counted\. Call publish again/);
}

test("a P0 card stale on a review replaced at the same head (its P0 no longer rejected, a P1 open): no Fix move, no round, back at Publish", () => {
  const blocks = /** @type {[string, string][]} */ ([
    ["P0", "data loss"],
    ["P1", "cache key"],
  ]);
  waitOn(blocks, ["F1"]);
  const id = card()?.id;
  reReview(blocks);
  backAtPublishStale(id, click(STANDS));
  assert.match(board().find((t) => t.id === id)?.note ?? "", /F1 is no longer a rejected P0 that waits for an answer/); // prettier-ignore
});

test("a P0 card without rejectedP0 (from before the field) whose P0 no longer waits: stale, not stuck, back at Publish", () => {
  const blocks = /** @type {[string, string][]} */ ([["P0", "data loss"]]);
  waitOn(blocks, ["F1"]);
  const id = card()?.id;
  writeFileSync(tasksFile, JSON.stringify(board().map((t) => (t.id === id ? { ...t, rejectedP0: undefined } : t)), null, 2)); // prettier-ignore
  reReview(blocks);
  backAtPublishStale(id, click(STANDS));
  assert.match(board().find((t) => t.id === id)?.note ?? "", /the card does not name the finding it shows/); // prettier-ignore
});
