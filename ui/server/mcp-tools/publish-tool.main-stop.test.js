// #189 slice 4 part B as one walk: the develop → main review finds serious problems; the publish
// tool stops on the owner's card (no Fix), and each answer posts its receipt on that pull request
// over the real tasks store and a fake gh; no network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.XENOMOON_DOMAIN ??= "webapp";
process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-publish-main-stop-"));
const store = await import("../features/tasks/tasks-store.js");
const { writeReview } = await import("../features/tasks/tasks-store.review.js");
const { makePublishTool } = await import("./publish-tool.js");
const { acceptReview } = await import("./publish-accept.js");
const { formatReviewReceipt, parseReviewReceipt } = await import("../../lib/merge-decision.js");
const { FINDINGS, HEAD, NOW, flow, receipt, seed } = await import("./publish-review-test-support.js"); // prettier-ignore

/** @typedef {import("../../lib/types.js").Task} Task */
const TWO = { p0: 0, p1: 2, p2: 0, p3: 0 };
const NEW = "c".repeat(40);
const MAIN_PR = 9;
const MERGE = "Merge as it is";
const DECLINE = "Do not merge";
const DEVELOP = /** @type {const} */ ({ way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" }); // prettier-ignore
const OWNER = /** @type {const} */ ({ by: "owner" });

beforeEach(() => {
  seed({ prFix: 0 });
});

const card = () => store.openWaitCard(store.readTasks(), 159);
/** @param {Task | undefined} c */
const labels = (c) => (c?.options ?? []).map((o) => (typeof o === "string" ? o : o.label));
/** @param {string} id @param {string} text */
const ownerSays = (id, text) => store.applyTaskOp({ op: "update", id, answer: text }, NOW, OWNER);

/** The tool whose `review-main` answers `stopped` (P0 0 · P1 2) on the develop → main pull
 * request #9, posting its "fix" receipt there; and the gh the owner's pick reads and posts with,
 * whose pull request has head `head`. @param {string[]} comments */
function rig(comments) {
  /** @type {string[]} */
  const calls = [];
  const pass = (/** @type {string} */ name) => ({ name, run: () => ({ ok: /** @type {const} */ (true) }) }); // prettier-ignore
  const reviewMain = {
    name: "review-main",
    run: () => {
      comments.push(receipt(HEAD, "fix", TWO));
      const review = { head: HEAD, counts: TWO, text: FINDINGS, mainPr: MAIN_PR };
      return { stopped: /** @type {const} */ (true), text: "receipt posted", facts: { mainPr: MAIN_PR, review } }; // prettier-ignore
    },
  };
  const locate = () => ({ worktree: "/w/159", branch: "fix/159", head: HEAD, main: "/w/main" });
  const t = makePublishTool(() => {}, {
    projectDir: /** @type {string} */ (process.env.GAME_DIR),
    locate,
    readWays: () => DEVELOP,
    readHowFar: () => /** @type {import("../cli/how-far.js").HowFar} */ ("merged-main"),
    parts: { push: pass("push"), "review-main": reviewMain },
    now: () => NOW,
  });
  const call = async () => {
    const r = await t.handler({ issue: 159, retry: undefined }, {});
    return /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";
  };
  /** @param {string} head */
  const gh =
    (head) =>
    (/** @type {string[]} */ args, /** @type {{ cwd: string, input?: string }} */ opts) => {
      calls.push(`gh ${args.slice(0, 3).join(" ")} @${opts.cwd}`);
      if (args[1] === "view") return { code: 0, stdout: JSON.stringify({ number: MAIN_PR, headRefOid: head, comments: comments.map((body) => ({ body })) }), stderr: "" }; // prettier-ignore
      comments.push(opts.input ?? "");
      return { code: 0, stdout: "", stderr: "" };
    };
  const deps = (head = HEAD) => ({ gh: gh(head), locate, projectDir: /** @type {string} */ (process.env.GAME_DIR) }); // prettier-ignore
  return { call, calls, deps };
}

/** The owner's side: status lines and the orchestrator's turns. */
function owner() {
  /** @type {string[]} */ const turns = [];
  const io = {
    send: () => undefined,
    /** @param {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} m */
    push: (m) => void turns.push(/** @type {{ text?: string }[]} */ (m.message.content)[0]?.text ?? ""), // prettier-ignore
  };
  return { turns, io };
}

/** The start of every walk: the develop → main review stops on the card. */
async function stopped() {
  const comments = /** @type {string[]} */ ([]);
  const r = rig(comments);
  const out = await r.call();
  const c = card();
  assert.ok(c, "the owner's card is open");
  return { r, out, comments, id: c.id };
}

test("a stopped develop → main review: kept with mainPr, Waiting for the owner from Publish, the card with exactly two answers; no Fix, fix count unchanged", async () => {
  const { out } = await stopped();
  assert.match(out, /^STOPPED: the review of the develop → main pull request #9 found P0 0 · P1 2 on commit aaaaaaaaaaaa\. These findings never go to Fix/); // prettier-ignore
  const s = flow();
  assert.deepEqual({ at: s.at, from: s.from, fix: s.fix, mainPr: s.review?.mainPr }, { at: "waiting-owner", from: "publish", fix: 3, mainPr: MAIN_PR }); // prettier-ignore
  assert.equal(s.blocked, undefined, "not saved as blocked");
  const c = card();
  assert.deepEqual(labels(c), [MERGE, DECLINE]);
  assert.equal(c?.findings, `P0 0 · P1 2 · P2 0 · P3 0 on commit ${HEAD.slice(0, 12)}\n\n${FINDINGS}`); // prettier-ignore
  assert.deepEqual(c?.reviewed, { head: HEAD, counts: TWO, mainPr: MAIN_PR });
});

test("Merge as it is: the accepted receipt on the develop → main pull request at that head, read by number in the main checkout; back at Publish", async () => {
  const { r, comments, id } = await stopped();
  const pick = ownerSays(id, MERGE);
  assert.equal(pick.accept?.mainPr, MAIN_PR);
  const o = owner();
  assert.equal(acceptReview(pick.accept ?? assert.fail(), o.io, r.deps()).accepted, true);
  assert.deepEqual(r.calls, ["gh pr view 9 @/w/main", "gh pr comment 9 @/w/main"]);
  assert.deepEqual(parseReviewReceipt(comments.at(-1) ?? ""), { sha: HEAD, verdict: "accepted", counts: TWO }); // prettier-ignore
  assert.deepEqual({ at: flow().at, review: flow().review }, { at: "publish", review: undefined });
  assert.equal(card(), undefined);
  assert.match(o.turns[0] ?? "", /call the publish tool for #159\.$/);
});

test("Do not merge: the declined receipt on the develop → main pull request at that head; Ready, not published; the review cleared; nothing merged", async () => {
  const { r, comments, id } = await stopped();
  const pick = ownerSays(id, DECLINE);
  assert.equal(pick.accept?.decline, true);
  const o = owner();
  assert.equal(acceptReview(pick.accept ?? assert.fail(), o.io, r.deps()).accepted, true);
  assert.deepEqual(r.calls, ["gh pr view 9 @/w/main", "gh pr comment 9 @/w/main"]);
  assert.deepEqual(parseReviewReceipt(comments.at(-1) ?? ""), { sha: HEAD, verdict: "declined", counts: TWO }); // prettier-ignore
  assert.deepEqual({ at: flow().at, review: flow().review }, { at: "ready-not-published", review: undefined }); // prettier-ignore
  const closed = store.readTasks().find((t) => t.id === id);
  assert.deepEqual({ status: closed?.status, answer: closed?.answer }, { status: "done", answer: DECLINE }); // prettier-ignore
  assert.match(o.turns[0] ?? "", /Do not call publish/);
});

test("Merge as it is after another issue's card declined the same review: the accepted receipt is posted, back at Publish; Do not merge there closes the card with why", async () => {
  for (const pickText of [MERGE, DECLINE]) {
    seed({ prFix: 0 });
    const { r, comments, id } = await stopped();
    comments.push(formatReviewReceipt({ sha: HEAD, verdict: "declined", counts: TWO }));
    const pick = ownerSays(id, pickText);
    const ok = acceptReview(pick.accept ?? assert.fail(), owner().io, r.deps()).accepted;
    assert.equal(ok, pickText === MERGE, pickText);
    assert.equal(parseReviewReceipt(comments.at(-1) ?? "")?.verdict, pickText === MERGE ? "accepted" : "declined"); // prettier-ignore
    assert.equal(flow().at, "publish", pickText);
  }
});

for (const pickText of [MERGE, DECLINE]) {
  test(`${pickText} on a develop → main pull request with a new commit: nothing posted; the card closed with why; back at Publish`, async () => {
    const { r, comments, id } = await stopped();
    const pick = ownerSays(id, pickText);
    const before = comments.length;
    assert.equal(acceptReview(pick.accept ?? assert.fail(), owner().io, r.deps(NEW)).accepted, false); // prettier-ignore
    assert.equal(comments.length, before, "no receipt posted");
    const closed = store.readTasks().find((t) => t.id === id);
    assert.equal(closed?.status, "done");
    assert.match(closed?.note ?? "", /the pull request has a new commit/);
    assert.deepEqual(
      { at: flow().at, review: flow().review },
      { at: "publish", review: undefined },
    );
  });
}

test("writeReview keeps mainPr; a record without it, or with no positive number, keeps none", () => {
  const base = { head: HEAD, counts: TWO, text: FINDINGS };
  writeReview(159, { ...base, mainPr: MAIN_PR });
  assert.equal(flow().review?.mainPr, MAIN_PR);
  writeReview(159, base);
  assert.equal("mainPr" in (flow().review ?? {}), false);
  writeReview(159, { ...base, mainPr: /** @type {number} */ (/** @type {unknown} */ ("9")) });
  assert.equal("mainPr" in (flow().review ?? {}), false);
});
