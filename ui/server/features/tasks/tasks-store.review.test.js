// #164: a Publish review that hits the used Fix budget. The review record is written through the
// store (writeReview); the wait card it forces carries the findings in their own field and offers
// "Merge as it is" and "One more fix round"; the owner's picks do what they say, nothing else does.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(testTempDir("xeno-review-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { acceptRefusal, findingsStanding, rejectionsClear, writeAcceptance, writeRejection, writeReview } = await import("./tasks-store.review.js"); // prettier-ignore
const { clearPause, setPause } = await import("./pause.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-11T00:00:00.000Z";
const OWNER = /** @type {const} */ ({ by: "owner" });
const HEAD = "ab12".repeat(10);
const TEXT = `## [P1] A hole\n${"- what: it breaks.\n".repeat(60)}`;
const review = { head: HEAD, counts: { p0: 0, p1: 1, p2: 2, p3: 0 }, text: TEXT };
const MERGE = "Merge as it is";
const ROUND = "One more fix round";

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
});

/** A board with #164 at Publish with its 3 fix rounds used. @param {Partial<WaitFlow>} [over] */
function seed(over = {}) {
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "164", at: "publish", triage: 0, fix: 0, prFix: 3, ...over };
  const task = { id: "t1", title: "#164", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([task], null, 2) + "\n");
}
/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(readFileSync(tasksFile, "utf8")));
  return /** @type {Task[]} */ (parsed);
};
/** @returns {WaitFlow} */
const state = () => /** @type {WaitFlow} */ (board().find((t) => t.kind === "flow")?.flow);
const card = () => store.openWaitCard(board(), 164);
/** The publish tool's counted move after a fix review: refused for the budget, forced to the wait. */
const forced = () => store.applyTaskOp({ op: "flow", issue: 164, to: "fix" }, NOW);
/** @param {string} id @param {string} text @param {boolean} [typed] */
const ownerSays = (id, text, typed) =>
  store.applyTaskOp({ op: "update", id, answer: text, ...(typed ? { typed } : {}) }, NOW, OWNER);
/** @param {Task | undefined} c */
const labels = (c) => (c?.options ?? []).map((o) => (typeof o === "string" ? o : o.label));

test("writeReview: saved on the open flow task, null clears it, no open flow refused", () => {
  seed();
  const r = writeReview(164, review);
  assert.ok(!("error" in r), JSON.stringify(r));
  assert.deepEqual(state().review, review);
  writeReview(164, null);
  assert.equal(state().review, undefined);
  assert.equal(state().at, "publish");
  const none = writeReview(999, review);
  assert.match("error" in none ? none.error : "", /^#999 has no open flow task/);
});

test("review card: findings in their own field, uncut; Merge as it is and One more fix round, no Go on at Publish", () => {
  seed();
  writeReview(164, review);
  assert.match(forced().error ?? "", /fix budget is used \(3\/3\)/);
  const c = card();
  assert.ok(c);
  assert.equal(c.findings, `P0 0 · P1 1 · P2 2 · P3 0 on commit ${HEAD.slice(0, 12)}\n\n${TEXT}`);
  assert.ok(TEXT.length > 500, "longer than a note may be");
  assert.deepEqual(labels(c), [MERGE, ROUND]);
  const merge = c.options?.[0];
  assert.equal(typeof merge === "object" && merge.meaning, `accepts these findings on commit ${HEAD.slice(0, 12)} and merges`); // prettier-ignore
});

test("review card: every other wait keeps today's card (no review, or a wait from another step)", () => {
  seed();
  const why = "The owner must choose.";
  store.applyTaskOp({ op: "flow", issue: 164, to: "waiting-owner", why }, NOW); // no review: a Publish to Fix is free now, so the wait is asked for
  assert.deepEqual(labels(card()), ["Go on at Publish"]);
  assert.equal(card()?.findings, undefined);
  seed({ at: "build", review });
  store.applyTaskOp({ op: "flow", issue: 164, to: "waiting-owner", why }, NOW);
  assert.deepEqual(labels(card()), ["Go on at Build", "Back to Design"]);
  assert.equal(card()?.findings, undefined);
});

test("review card: the owner's Other closes the card, keeps the findings, accepts and moves nothing (#288)", () => {
  seed();
  writeReview(164, review);
  forced();
  const id = card()?.id ?? "";
  const r = ownerSays(id, "why is P1 there?", true);
  assert.equal(r.error, undefined);
  assert.equal(r.accept, undefined, "Other is never Merge as it is");
  const closed = board().find((t) => t.id === id);
  assert.equal(closed?.other, "why is P1 there?");
  assert.equal(closed?.findings?.endsWith(TEXT), true);
  assert.equal(state().at, "waiting-owner");
  assert.equal(state().fixGranted, undefined);
  assert.ok(state().review, "the review is kept: nothing accepted");
});

test("One more fix round: the owner's pick grants one round and moves to Fix in one write; the review goes", () => {
  seed();
  writeReview(164, review);
  forced();
  const id = card()?.id ?? "";
  const r = ownerSays(id, ROUND);
  assert.equal(r.error, undefined);
  const s = state();
  assert.deepEqual({ at: s.at, prFix: s.prFix, fixGranted: s.fixGranted }, { at: "fix", prFix: 4, fixGranted: 1 }); // prettier-ignore
  assert.equal(s.review, undefined);
  assert.match(board().find((t) => t.kind === "flow")?.title ?? "", /fix 4\/4/);
  assert.match(board().find((t) => t.id === id)?.note ?? "", /^The pick moved #164/);
});

test("One more fix round: an agent's answer is refused and grants nothing", () => {
  seed();
  writeReview(164, review);
  forced();
  const id = card()?.id ?? "";
  const r = store.applyTaskOp({ op: "update", id, answer: ROUND }, NOW);
  assert.match(r.error ?? "", /only the owner's answer/);
  assert.deepEqual({ at: state().at, fixGranted: state().fixGranted }, { at: "waiting-owner", fixGranted: undefined }); // prettier-ignore
});

test("Merge as it is: the pick comes back as accept; the card stays open and nothing moves", () => {
  seed();
  writeReview(164, review);
  forced();
  const id = card()?.id ?? "";
  const before = readFileSync(tasksFile, "utf8");
  const r = ownerSays(id, MERGE);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.accept, { issue: "164", card: id, head: HEAD, counts: review.counts });
  assert.equal(readFileSync(tasksFile, "utf8"), before, "nothing written");
  assert.equal(card()?.id, id);
});

test("writeAcceptance: the card answered, the wait over and #164 back at Publish in one write; the review kept", () => {
  seed();
  writeReview(164, review);
  forced();
  const id = card()?.id ?? "";
  const accept = { issue: "164", card: id, head: HEAD, counts: review.counts };
  const r = writeAcceptance(accept);
  assert.equal(r.error, undefined);
  const s = state();
  assert.deepEqual({ at: s.at, wait: s.wait, from: s.from }, { at: "publish", wait: undefined, from: undefined }); // prettier-ignore
  assert.deepEqual(s.review, review);
  const done = board().find((t) => t.id === id);
  assert.deepEqual(
    { status: done?.status, answer: done?.answer },
    { status: "done", answer: MERGE },
  );
  const before = readFileSync(tasksFile, "utf8");
  assert.match(writeAcceptance(accept).error ?? "", /no longer the open card/);
  assert.equal(readFileSync(tasksFile, "utf8"), before, "a second acceptance writes nothing");
});

test("writeAcceptance: refused for another head, nothing written", () => {
  seed();
  writeReview(164, review);
  forced();
  const before = readFileSync(tasksFile, "utf8");
  const r = writeAcceptance({ issue: "164", card: card()?.id ?? "", head: "ef".repeat(20), counts: review.counts }); // prettier-ignore
  assert.match(r.error ?? "", /^Merge as it is was not recorded/);
  assert.equal(readFileSync(tasksFile, "utf8"), before);
});

test("writeAcceptance with why: the card closed with the note, the review cleared, #164 back at Publish, in one write", () => {
  seed();
  writeReview(164, review);
  forced();
  const id = card()?.id ?? "";
  const why = "the pull request has a new commit";
  const r = writeAcceptance({ issue: "164", card: id, head: HEAD, counts: review.counts }, why);
  assert.equal(r.error, undefined);
  const s = state();
  assert.deepEqual({ at: s.at, wait: s.wait, review: s.review }, { at: "publish", wait: undefined, review: undefined }); // prettier-ignore
  const closed = board().find((t) => t.id === id);
  assert.deepEqual({ status: closed?.status, note: closed?.note }, { status: "done", note: `Nothing was accepted: ${why}.` }); // prettier-ignore
  assert.equal(card(), undefined);
});

test("the card is bound to the review it shows: a later review on the flow makes Merge as it is accept nothing", () => {
  seed();
  writeReview(164, review);
  forced();
  const c = card();
  assert.deepEqual(c?.reviewed, { head: HEAD, counts: review.counts });
  // A later publish run overwrites the kept review while this card is still open.
  writeReview(164, { ...review, counts: { ...review.counts, p0: 1 } });
  const r = ownerSays(c?.id ?? "", MERGE);
  assert.deepEqual(r.accept, { issue: "164", card: c?.id, head: HEAD, counts: review.counts, why: "the review changed since this card was made" }); // prettier-ignore
  const before = readFileSync(tasksFile, "utf8");
  assert.match(writeAcceptance({ issue: "164", card: c?.id ?? "", head: HEAD, counts: review.counts }).error ?? "", /^Merge as it is was not recorded/); // prettier-ignore
  assert.equal(
    readFileSync(tasksFile, "utf8"),
    before,
    "the card's review is not the kept one: nothing accepted",
  );
});

/** The install's sync hold on the project: it refuses every move of an open flow. */
const hold = () => {
  writeFileSync(path.join(dir, "sync-hold.json"), '{"version":1,"entries":[]}');
};

test("the acceptance asks the board's refusal of the return to Publish: a sync hold refuses it, nothing written", () => {
  seed();
  writeReview(164, review);
  forced();
  const accept = { issue: "164", card: card()?.id ?? "", head: HEAD, counts: review.counts };
  assert.equal(acceptRefusal(accept), undefined);
  hold();
  const before = readFileSync(tasksFile, "utf8");
  assert.match(acceptRefusal(accept) ?? "", /sync hold/i);
  assert.match(writeAcceptance(accept).error ?? "", /sync hold/i);
  assert.equal(readFileSync(tasksFile, "utf8"), before);
  assert.equal(card()?.id, accept.card, "the card stays open");
});

test("One more fix round refused by a sync hold: the card stays open, no grant, the flow unchanged, the refusal returned", () => {
  seed();
  writeReview(164, review);
  forced();
  const id = card()?.id ?? "";
  hold();
  const before = readFileSync(tasksFile, "utf8");
  const r = ownerSays(id, ROUND);
  assert.match(r.error ?? "", /^The pick did not move #164; the card stays open: .*sync hold/i);
  assert.equal(readFileSync(tasksFile, "utf8"), before, "nothing written");
  assert.equal(card()?.id, id);
  assert.deepEqual({ at: state().at, fixGranted: state().fixGranted }, { at: "waiting-owner", fixGranted: undefined }); // prettier-ignore
});

test("the owner's pause holds the agents, not the owner: both picks go through under it, and the agent's move stays refused", () => {
  seed();
  writeReview(164, review);
  forced();
  setPause(scratch, NOW);
  const accept = { issue: "164", card: card()?.id ?? "", head: HEAD, counts: review.counts };
  assert.equal(acceptRefusal(accept), undefined, "Merge as it is is not refused by the pause");
  const r = ownerSays(accept.card, ROUND);
  assert.equal(r.error, undefined);
  assert.deepEqual(
    { at: state().at, fixGranted: state().fixGranted },
    { at: "fix", fixGranted: 1 },
  );
  const agent = store.applyTaskOp(
    { op: "flow", issue: 164, to: "review", _by: "orchestrator" },
    NOW,
  );
  assert.match(agent.error ?? "", /pause is on since/);
  clearPause(scratch);
});

// #162: the kept review's findings with ids, a rejection saved on one, and where they stand.
const PROSE = ["## [P0] Data loss", "- what: a.", "", "## [P1] [tech] A hole", "- what: b.", "", "## [P2] Naming", "- what: c.", "", "TOTAL: 3 findings (1 P0, 1 P1, 1 P2, 0 P3)"].join("\n"); // prettier-ignore
const parsed = { head: HEAD, counts: { p0: 1, p1: 1, p2: 1, p3: 0 }, text: PROSE };
const REJ = { kind: /** @type {const} */ ("not-caused"), reason: "Older code.", evidence: "a.js:1", head: HEAD, by: "senior-analyst", at: NOW }; // prettier-ignore

test("writeReview: the findings of a readable review are kept with ids; unreadable text keeps none", () => {
  seed();
  writeReview(164, parsed);
  assert.deepEqual(state().review?.findings, [
    { id: "F1", severity: "P0", title: "Data loss", text: "## [P0] Data loss\n- what: a." },
    { id: "F2", severity: "P1", title: "A hole", text: "## [P1] [tech] A hole\n- what: b." },
    { id: "F3", severity: "P2", title: "Naming", text: "## [P2] Naming\n- what: c." },
  ]);
  writeReview(164, review);
  assert.equal(state().review?.findings, undefined);
  assert.deepEqual(state().review, review);
});

test("writeRejection: saved on its finding only; a stale head, unknown id or second rejection refused", () => {
  seed();
  writeReview(164, parsed);
  assert.match(String(/** @type {any} */ (writeRejection(164, "F2", { ...REJ, head: "cd".repeat(20) })).error), /is not the head of its kept review/); // prettier-ignore
  assert.match(String(/** @type {any} */ (writeRejection(164, "F7", REJ)).error), /F7 is not a finding/); // prettier-ignore
  const w = writeRejection(164, "F2", REJ);
  assert.ok(!("error" in w), JSON.stringify(w));
  assert.deepEqual(
    state().review?.findings?.map((f) => f.rejection),
    [undefined, REJ, undefined],
  );
  assert.match(String(/** @type {any} */ (writeRejection(164, "F2", REJ)).error), /F2 is already rejected/); // prettier-ignore
});

test("findingsStanding: open P0/P1, rejected P0s with no owner answer, every rejection; old review all empty", () => {
  /** @type {import("../../../lib/types.js").ReviewFinding[]} */
  const findings = [
    { id: "F1", severity: "P0", title: "a", text: "a", rejection: REJ },
    { id: "F2", severity: "P0", title: "b", text: "b", rejection: REJ, owner: "stands" },
    { id: "F3", severity: "P1", title: "c", text: "c" },
    { id: "F4", severity: "P1", title: "d", text: "d", rejection: REJ },
    { id: "F5", severity: "P0", title: "e", text: "e" },
    { id: "F6", severity: "P2", title: "f", text: "f" },
    { id: "F7", severity: "P3", title: "g", text: "g", rejection: REJ },
  ];
  const s = findingsStanding({ ...parsed, findings });
  const ids = (/** @type {{ id: string }[]} */ l) => l.map((f) => f.id);
  assert.deepEqual([ids(s.open), ids(s.rejectedP0), ids(s.rejected)], [["F3", "F5"], ["F1"], ["F1", "F2", "F4", "F7"]]); // prettier-ignore
  assert.deepEqual(findingsStanding(review), { open: [], rejectedP0: [], rejected: [] });
  assert.deepEqual(findingsStanding(undefined), { open: [], rejectedP0: [], rejected: [] });
});

test("writeReview: a kept review's own findings (with their rejections) and its FINDINGS mark are kept, not read again", () => {
  seed();
  writeReview(164, parsed);
  writeRejection(164, "F2", REJ);
  const kept = state().review;
  assert.ok(kept);
  writeReview(164, { ...kept, asked: true });
  assert.equal(state().review?.asked, true);
  assert.deepEqual(
    state().review?.findings?.map((f) => f.rejection),
    [undefined, REJ, undefined],
  );
  writeReview(164, parsed);
  assert.equal(state().review?.asked, undefined, "a new review starts unasked");
});

test("rejectionsClear: every P0/P1 rejected (a P0 only with the owner's stands); open, owner fix, unread or miscounted findings never clear", () => {
  /** @param {Partial<import("../../../lib/types.js").ReviewFinding>[]} over */
  const with2 = (...over) => ({
    ...parsed,
    findings: [
      { id: "F1", severity: /** @type {const} */ ("P0"), title: "a", text: "a", rejection: REJ, owner: /** @type {const} */ ("stands"), ...over[0] }, // prettier-ignore
      { id: "F2", severity: /** @type {const} */ ("P1"), title: "b", text: "b", rejection: REJ, ...over[1] }, // prettier-ignore
      { id: "F3", severity: /** @type {const} */ ("P2"), title: "c", text: "c" },
    ],
  });
  assert.equal(rejectionsClear(with2()), true);
  assert.equal(rejectionsClear(with2({}, { rejection: undefined })), false, "an open P1");
  assert.equal(rejectionsClear(with2({ owner: undefined })), false, "a P0 waiting for the owner");
  assert.equal(rejectionsClear(with2({ owner: "fix" })), false, "the owner said Fix it");
  assert.equal(rejectionsClear({ ...with2(), counts: { p0: 1, p1: 2, p2: 1, p3: 0 } }), false, "fewer blocks than counted"); // prettier-ignore
  assert.equal(rejectionsClear(review), false, "findings not readable");
  assert.equal(rejectionsClear(undefined), false);
});

test("rejectionsClear after a re-check: the counts match this review's own P0/P1 only; a carried one must still stand", () => {
  const carried = { id: "F9", severity: /** @type {const} */ ("P0"), title: "z", text: "z", rejection: REJ, owner: /** @type {const} */ ("stands"), carried: /** @type {const} */ (true) }; // prettier-ignore
  const own = { id: "F10", severity: /** @type {const} */ ("P1"), title: "y", text: "y", rejection: REJ }; // prettier-ignore
  const rc = { ...parsed, counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, findings: [own, carried] };
  assert.equal(rejectionsClear(rc), true, "one own P1 counted, the carried P0 not");
  assert.equal(rejectionsClear({ ...rc, findings: [own, { ...carried, owner: undefined }] }), false, "a carried rejection that no longer stands"); // prettier-ignore
  assert.equal(rejectionsClear({ ...rc, findings: [{ ...own, rejection: undefined }, carried] }), false, "an own P1 open"); // prettier-ignore
});
