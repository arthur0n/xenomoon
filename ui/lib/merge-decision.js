// The one merge decision for a pull request (#105, #99): the issue's "How far" line allows the
// merge AND a Codex PR review receipt exists for the PR's current head SHA with no P0/P1 finding.
// A project PR and a framework PR follow the same rule (#99: a framework PR follows How far of its
// framework issue). Also the one home of the receipt comment's shape: the writer (Codex
// pr-review) and every reader (issuekit `pr merge`, the permission layer, the hook) use
// formatReviewReceipt / parseReviewReceipt, never their own copy.
// Pure: data in, decision out; no gh, no git, no file access. ui/lib imports only ui/lib (a hook
// process imports it), so the stop vocabulary comes from ./stop-points.js.
//
// Known limit (stated, not solved): the receipt is a PR comment. The marker line stops a human
// comment from passing as a receipt by accident, but anyone with write access to the repo can
// post a comment that parses as a receipt (a forged review); this module cannot tell them apart.

import { STOP_LABELS, stopAllows } from "./stop-points.js";

/** @typedef {import("./stop-points.js").StopId} StopId */
/** @typedef {import("./ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** The issue's How far value as read from its body: a stop id, legacy "live", "none" or "unclear". */
/** @typedef {StopId | "live" | "none" | "unclear"} MergeHowFar */
/** "merge" merges a work PR; "merge-main" merges the develop → main PR (pr-into-develop). */
/** @typedef {"merge" | "merge-main"} MergeMove */
/** "pass": no P0/P1 finding; "fix": at least one, the issue goes back to Fix; "accepted": the owner
 * accepted the findings of the review of that head (#164), whose counts it keeps (P0 + P1 > 0);
 * "rejected": every P0/P1 of that review was rejected with a reason and evidence (#162), counts kept;
 * "declined": the owner declined the merge of that head after its review (#189), counts kept. */
/** @typedef {"pass" | "fix" | "accepted" | "rejected" | "declined"} ReviewVerdict */
/** @typedef {{ p0: number, p1: number, p2: number, p3: number }} ReviewCounts */
/** One PR review receipt: the head SHA it reviewed, its verdict, its finding counts, and
 * `reviewer` (#272), the model named on its "- reviewer:" line, only when Claude reviewed (Codex
 * was off); a receipt without the line means Codex.
 * @typedef {{ sha: string, verdict: ReviewVerdict, counts: ReviewCounts, reviewer?: string }} ReviewReceipt */
/** Why a merge is denied. @typedef {"input" | "how-far" | "no-review" | "stale-review" | "serious-findings" | "declined"} MergeDenyCode */
/** @typedef {{ allow: true, sha: string, reason: "" }} MergeAllow */
/** @typedef {{ allow: false, sha: null, code: MergeDenyCode, reason: string }} MergeDeny */
/** @typedef {MergeAllow | MergeDeny} MergeResult */

/** The fixed first line of a receipt comment. A comment without it is never a receipt. */
export const RECEIPT_MARKER = "<!-- xenomoon:codex-pr-review v1 -->";

const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HEAD_LINE = /^- head: ([0-9a-f]+)$/;
const VERDICT_LINE = /^- verdict: (pass|fix|accepted|rejected|declined)$/;
const COUNTS_LINE = /^- findings: P0 (\d+) · P1 (\d+) · P2 (\d+) · P3 (\d+)$/;
const REVIEWER_LINE = /^- reviewer: (\S(?:.*\S)?)$/;

/** The second line of a receipt, per verdict, naming who reviewed (#272): `who` is "Codex" or the
 * receipt's reviewer ("Claude <model>"). Readers never parse this line.
 * @type {Record<ReviewVerdict, (who: string) => string>} */
const RECEIPT_TITLE = {
  pass: (who) => `${who} PR review receipt. The merge is pinned to this head commit.`,
  fix: (who) => `${who} PR review receipt. The merge is pinned to this head commit.`,
  accepted: (who) => `The owner accepted these findings of the ${who} PR review. The merge is pinned to this head commit.`, // prettier-ignore
  rejected: (who) => `Every P0/P1 finding of the ${who} PR review of this head was rejected with a reason and evidence (each rejection is its own comment). The merge is pinned to this head commit.`, // prettier-ignore
  declined: (who) => `The owner declined the merge of this head commit after the ${who} PR review. Nothing merges it until a new commit, or his "merge as it is".`, // prettier-ignore
};

/** @param {unknown} n */
const isCount = (n) => Number.isSafeInteger(n) && /** @type {number} */ (n) >= 0;

/** Is this a well-formed receipt whose verdict agrees with its counts ("accepted", "rejected": those of a "fix")?
 * @param {unknown} x @returns {x is ReviewReceipt} */
function validReceipt(x) {
  if (!x || typeof x !== "object") return false;
  const r = /** @type {{ sha?: unknown, verdict?: unknown, counts?: unknown, reviewer?: unknown }} */ (x); // prettier-ignore
  if (typeof r.sha !== "string" || !SHA_RE.test(r.sha)) return false;
  if (r.reviewer !== undefined && !(typeof r.reviewer === "string" && REVIEWER_LINE.test(`- reviewer: ${r.reviewer}`))) return false; // prettier-ignore
  if (!r.counts || typeof r.counts !== "object") return false;
  const c = /** @type {Record<string, unknown>} */ (r.counts);
  if (![c.p0, c.p1, c.p2, c.p3].every(isCount)) return false;
  const serious = Number(c.p0) + Number(c.p1) > 0;
  return serious
    ? ["fix", "accepted", "rejected", "declined"].includes(String(r.verdict))
    : r.verdict === "pass";
}

/**
 * The receipt comment body for a PR review. Throws on a receipt that is not well formed
 * (SHA not 40/64 lowercase hex, a count not a non-negative integer, or a verdict that
 * disagrees with the counts: "pass" exactly when P0 + P1 is 0, "fix", "accepted" or "rejected"
 * otherwise). `rejected`: the ids a "rejected" receipt names (#162), one line no reader needs.
 * A `reviewer` (#272, one line of text) adds the "- reviewer:" line; without it there is none.
 * @param {ReviewReceipt} receipt @param {{ rejected?: string[] }} [more] @returns {string}
 */
export function formatReviewReceipt(receipt, more = {}) {
  if (!validReceipt(receipt)) throw new Error("formatReviewReceipt: not a well-formed receipt");
  const { sha, verdict, counts: c, reviewer } = receipt;
  const ids = verdict === "rejected" && more.rejected?.length ? [`- rejected: ${more.rejected.join(", ")}`] : []; // prettier-ignore
  return [
    RECEIPT_MARKER,
    RECEIPT_TITLE[verdict](reviewer ?? "Codex"),
    `- head: ${sha}`,
    `- verdict: ${verdict}`,
    `- findings: P0 ${c.p0} · P1 ${c.p1} · P2 ${c.p2} · P3 ${c.p3}`,
    ...(reviewer === undefined ? [] : [`- reviewer: ${reviewer}`]),
    ...ids,
  ].join("\n");
}

/**
 * The receipt in a PR comment body, or null: the first line must be RECEIPT_MARKER, and the
 * head, verdict and findings lines must each appear once and agree (else null, fail closed). The
 * optional "- reviewer:" line (#272) is kept as `reviewer`; two of them fail closed too.
 * @param {unknown} body @returns {ReviewReceipt | null}
 */
export function parseReviewReceipt(body) {
  if (typeof body !== "string") return null;
  const lines = body
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim());
  if (lines[0] !== RECEIPT_MARKER) return null;
  /** @param {RegExp} re */
  const one = (re) => {
    const hits = lines.map((l) => re.exec(l)).filter((m) => m !== null);
    return hits.length === 1 ? hits[0] : null;
  };
  const head = one(HEAD_LINE);
  const verdict = one(VERDICT_LINE);
  const counts = one(COUNTS_LINE);
  if (!head || !verdict || !counts) return null;
  const named = lines.filter((l) => REVIEWER_LINE.test(l)).length;
  const reviewer = one(REVIEWER_LINE);
  if (named > 1) return null;
  const [p0, p1, p2, p3] = counts.slice(1, 5).map(Number);
  const r = { sha: head[1], verdict: verdict[1], counts: { p0, p1, p2, p3 }, ...(reviewer ? { reviewer: reviewer[1] } : {}) }; // prettier-ignore
  return validReceipt(r) ? r : null;
}

/** The newest receipt for head commit `head` among `comments` (oldest first), or null (#164: the
 * one reading of "the receipt of this head", for the merge, the acceptance and the review part).
 * A "declined" of that head holds until a newer "accepted" of it (#189): a later "pass", "fix" or
 * "rejected" (another review of the same head) does not clear it, so the decline is returned.
 * @param {unknown} comments @param {unknown} head @returns {ReviewReceipt | null} */
export function newestReceiptOf(comments, head) {
  const sha = typeof head === "string" ? head.trim().toLowerCase() : "";
  if (!sha || !Array.isArray(comments)) return null;
  const mine = /** @type {ReviewReceipt[]} */ (
    comments.map(parseReviewReceipt).filter((r) => r !== null && r.sha === sha)
  );
  const d = mine.map((r) => r.verdict).lastIndexOf("declined");
  if (d >= 0 && !mine.slice(d + 1).some((r) => r.verdict === "accepted")) return mine[d] ?? null;
  return mine.at(-1) ?? null;
}

/** The same finding counts (#164: the card's counts, the kept review's and the receipt's).
 * @param {ReviewCounts} a @param {ReviewCounts} b @returns {boolean} */
export const sameCounts = (a, b) =>
  a.p0 === b.p0 && a.p1 === b.p1 && a.p2 === b.p2 && a.p3 === b.p3;

/** @param {MergeDenyCode} code @param {string} reason @returns {MergeDeny} */
const deny = (code, reason) => ({ allow: false, sha: null, code, reason });

/** @param {MergeHowFar} howFar */
function howFarWords(howFar) {
  if (howFar === "none") return 'The issue has no "How far" line';
  if (howFar === "live") return 'The issue has "How far: go live"';
  if (Object.hasOwn(STOP_LABELS, howFar)) {
    return `The issue has "How far: ${STOP_LABELS[/** @type {StopId} */ (howFar)]}"`;
  }
  return 'The issue\'s "How far" line cannot be read';
}

/** The way out of a missing or stale review, for both kinds of session (#159). */
export const REVIEW_WAY_OUT =
  "In a project session, call the publish tool (mcp__ui__publish) with the issue. Otherwise, " +
  'run the codex tool with kind "pr-review", the issue and cwd, then merge.';

/**
 * May this pull request be merged? Allowed only when How far reaches the merge (stopAllows on the
 * project's route) AND the newest receipt among `comments` for the PR's current head SHA has
 * verdict "pass", "accepted" (the owner accepted its findings, #164) or "rejected" (every P0/P1
 * rejected with a reason and evidence, #162); a "fix" newer than these for that head denies, and a "declined" (#189) denies until a newer "accepted" (newestReceiptOf). The allow carries the reviewed SHA: the caller merges with
 * `--match-head-commit <sha>`, so a push after the review makes the merge fail. Anything
 * unreadable denies (fail closed).
 * @param {{ howFar: unknown, headSha: unknown, comments: unknown, ways?: WaysOfWorking | null,
 *   move?: MergeMove }} input howFar from readHowFar; headSha the PR's current head commit;
 *   comments the PR's comment bodies, oldest first; ways the project's way of working (null →
 *   the full stop list, as for a framework PR); move "merge" (default) or "merge-main".
 * @returns {MergeResult}
 */
export function decideMerge({ howFar, headSha, comments, ways = null, move = "merge" }) {
  const head = typeof headSha === "string" ? headSha.trim().toLowerCase() : "";
  if (!SHA_RE.test(head) || !Array.isArray(comments) || !["merge", "merge-main"].includes(move)) {
    return deny(
      "input",
      "The merge check could not read its input (the PR's head commit or its comments), so " +
        "nothing is merged. Read the PR again and retry.",
    );
  }
  if (!stopAllows(howFar, move, ways)) {
    return deny(
      "how-far",
      `${howFarWords(/** @type {MergeHowFar} */ (howFar))}, which stops before this merge. ` +
        'Nothing is merged; only the owner raises the issue\'s "How far" line.',
    );
  }
  const receipts = comments.map(parseReviewReceipt).filter((r) => r !== null);
  if (receipts.length === 0) {
    return deny("no-review", `No PR review receipt is on this pull request. ${REVIEW_WAY_OUT}`);
  }
  const mine = newestReceiptOf(comments, head);
  if (!mine) {
    return deny(
      "stale-review",
      `The Codex PR review is for another commit, not the PR's head ${head.slice(0, 12)}, so it ` +
        `runs again on the head commit. ${REVIEW_WAY_OUT}`,
    );
  }
  if (mine.verdict === "fix") {
    const { p0, p1 } = mine.counts;
    return deny(
      "serious-findings",
      `The Codex PR review of ${head.slice(0, 12)} found P0 ${p0} · P1 ${p1}. The issue goes ` +
        "back to Fix; merge only after a new review of the fixed head passes.",
    );
  }
  if (mine.verdict === "declined") {
    return deny(
      "declined",
      `The owner declined the merge of ${head.slice(0, 12)} after its review, so nothing is ` +
        'merged. A new commit, or his "merge as it is", lets it go on.',
    );
  }
  return { allow: true, sha: head, reason: "" };
}
