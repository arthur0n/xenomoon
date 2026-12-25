// #164: the owner's "Merge as it is" over a fake gh, a fake tree and a fake store write. The
// acceptance is posted only for the head and counts of the card; the card is answered only after
// the post; the orchestrator is told only what it must do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { formatReviewReceipt, parseReviewReceipt } from "../../lib/merge-decision.js";

process.env.XENOMOON_DOMAIN ??= "webapp";
process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-accept-"));
const { acceptReview } = await import("./publish-accept.js");

const HEAD = "c".repeat(40);
const NEW = "d".repeat(40);
const COUNTS = { p0: 1, p1: 0, p2: 0, p3: 2 };
/** @type {import("../features/tasks/tasks-store.wait.js").AcceptPick} */
const accept = { issue: "164", card: "t9", head: HEAD, counts: COUNTS };
const fix = (/** @type {typeof COUNTS} */ counts = COUNTS) => formatReviewReceipt({ sha: HEAD, verdict: "fix", counts }); // prettier-ignore

/** A fake world: the pull request (head, comments), whether the comment post fails, and what
 * happened in order; `refusal` the board's refusal of the return to Publish, `pick` the accept.
 * @param {{ head?: string, comments?: string[], postFails?: boolean, refusal?: string, pick?: typeof accept }} o */
function rig(o = {}) {
  /** @type {string[]} */ const order = [];
  /** @type {{ type: string, text?: string }[]} */ const sent = [];
  /** @type {string[]} */ const pushed = [];
  /** @type {string[]} */ const posted = [];
  const deps = {
    locate: () => ({ worktree: "/w/164", branch: "fix/164", head: HEAD, main: "/w/main" }),
    /** @param {string[]} args @param {{ cwd: string, input?: string }} opts */
    gh: (args, opts) => {
      if (args[1] === "view") {
        order.push(`view @${opts.cwd}`);
        const comments = (o.comments ?? [fix()]).map((body) => ({ body }));
        return { code: 0, stdout: JSON.stringify({ number: 7, headRefOid: o.head ?? HEAD, comments }), stderr: "" }; // prettier-ignore
      }
      order.push(`${args.slice(0, 3).join(" ")} @${opts.cwd}`);
      if (o.postFails) return { code: 1, stdout: "", stderr: "HTTP 502" };
      posted.push(opts.input ?? "");
      return { code: 0, stdout: "", stderr: "" };
    },
    /** @param {unknown} _a @param {string} [why] */
    write: (_a, why) => {
      order.push(why ? `write: ${why}` : "write");
      return { list: [] };
    },
    refusal: () => {
      order.push("refusal");
      return o.refusal;
    },
  };
  const io = {
    /** @param {import("../../lib/types.js").OutMsg} m */
    send: (m) => void sent.push(/** @type {{ type: string, text?: string }} */ (m)),
    /** @param {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} m */
    push: (m) => void pushed.push(/** @type {{ text?: string }[]} */ (m.message.content)[0]?.text ?? ""), // prettier-ignore
  };
  return { order, sent, pushed, posted, run: () => acceptReview(o.pick ?? accept, io, deps) };
}

/** @param {{ type: string, text?: string }[]} sent */
const statuses = (sent) => sent.filter((m) => m.type === "status").map((m) => m.text ?? "");

test("a match: the accepted receipt is posted first, then the card answered; the orchestrator is told to publish", () => {
  const r = rig();
  assert.equal(r.run().accepted, true);
  assert.deepEqual(r.order, ["view @/w/164", "refusal", "pr comment 7 @/w/164", "write"]);
  assert.deepEqual(parseReviewReceipt(r.posted[0]), { sha: HEAD, verdict: "accepted", counts: COUNTS }); // prettier-ignore
  assert.equal(r.pushed.length, 1);
  assert.match(r.pushed[0] ?? "", /The owner accepted the review's findings on commit cccccccccccc; call the publish tool for #164\.$/); // prettier-ignore
});

test("the accepted receipt keeps the reviewer of the fix receipt it answers (#272)", () => {
  const byClaude = formatReviewReceipt({ sha: HEAD, verdict: "fix", counts: COUNTS, reviewer: "Claude claude-opus-5-5" }); // prettier-ignore
  const r = rig({ comments: [byClaude] });
  assert.equal(r.run().accepted, true);
  assert.deepEqual(parseReviewReceipt(r.posted[0]), { sha: HEAD, verdict: "accepted", counts: COUNTS, reviewer: "Claude claude-opus-5-5" }); // prettier-ignore
});

test("the newest receipt's counts differ:nothing posted; the card closed with why and back at Publish; publish again", () => {
  const r = rig({ comments: [fix(), fix({ ...COUNTS, p1: 1 })] });
  assert.equal(r.run().accepted, false);
  assert.deepEqual(r.order, ["view @/w/164", "write: the review changed since this card was made"]); // prettier-ignore
  assert.match(statuses(r.sent)[0] ?? "", /nothing was accepted, the review changed since this card was made\. #164 is back at Publish for a new review\.$/); // prettier-ignore
  assert.match(r.pushed[0] ?? "", /Nothing was accepted because the review changed since this card was made\. Call the publish tool for #164 \(it reviews the current commit and opens a new card if it still finds serious problems\)\.$/); // prettier-ignore
});

test("refused when the newest receipt of the head is no fix (already accepted, or a pass)", () => {
  const accepted = formatReviewReceipt({ sha: HEAD, verdict: "accepted", counts: COUNTS });
  const r = rig({ comments: [fix(), accepted] });
  assert.equal(r.run().accepted, false);
  assert.deepEqual(r.posted, []);
});

test("the head moved: nothing posted; the card closed with: the pull request has a new commit", () => {
  const r = rig({ head: NEW });
  assert.equal(r.run().accepted, false);
  assert.deepEqual(r.order, ["view @/w/164", "write: the pull request has a new commit"]);
  assert.match(statuses(r.sent)[0] ?? "", /the pull request has a new commit/);
  assert.equal(r.pushed.length, 1);
});

test("a failed post keeps the card open: no write, the error as a status line, no turn", () => {
  const r = rig({ postFails: true });
  assert.equal(r.run().accepted, false);
  assert.deepEqual(r.order, ["view @/w/164", "refusal", "pr comment 7 @/w/164"]);
  assert.match(statuses(r.sent)[0] ?? "", /could not be posted on pull request #7 \(gh exit 1: HTTP 502\)\. The card stays open\.$/); // prettier-ignore
  assert.deepEqual(r.pushed, []);
});

test("the board refuses the return to Publish (a pause, a hold): nothing posted, no write, the card's buttons back, the refusal as a status line", () => {
  const r = rig({ refusal: 'op "flow" refused: the project is paused.' });
  assert.equal(r.run().accepted, false);
  assert.deepEqual(r.order, ["view @/w/164", "refusal"]);
  assert.deepEqual(r.posted, []);
  assert.deepEqual(r.sent[0], { type: "task_refused", id: "t9" });
  assert.match(statuses(r.sent)[0] ?? "", /nothing was accepted\. op "flow" refused: the project is paused\. The card stays open\.$/); // prettier-ignore
  assert.deepEqual(r.pushed, []);
});

test("a card whose review is no longer the kept one (accept.why): no pull request read, nothing posted, the card closed with why", () => {
  const why = "the review changed since this card was made";
  const r = rig({ pick: { ...accept, why } });
  assert.equal(r.run().accepted, false);
  assert.deepEqual(r.order, [`write: ${why}`]);
  assert.deepEqual(r.posted, []);
});

test("a failed read of the pull request gives the card's buttons back", () => {
  const r = rig();
  /** @type {{ type: string, id?: string }[]} */ const sent = [];
  acceptReview(accept, { send: (m) => void sent.push(/** @type {{ type: string }} */ (m)), push: () => undefined }, { locate: () => ({ error: "no tree" }), refusal: () => undefined }); // prettier-ignore
  assert.deepEqual(sent[0], { type: "task_refused", id: "t9" });
  assert.deepEqual(r.order, []);
});
