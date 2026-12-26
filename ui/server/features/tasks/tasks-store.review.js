// The store write of an issue's Publish review record (#164), for server code only: no tasks-tool
// op reaches it. Like writeBlocked it goes through writeFlowRecord, so only an OPEN flow task is
// written. A move into Fix that starts a round drops the record (flow-machine.js enter()).
import { parseDesignFindings } from "../../integrations/codex/design-findings.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { ownerMove, readTasks, writeFlowRecord, writeTasks } from "./tasks-store.js";
import { acceptedPick, openFlowOf } from "./tasks-store.wait.js";
import { pickLabel } from "./tasks-store.wait.main.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").ReviewRecord} ReviewRecord */
/** @typedef {import("../../../lib/types.js").ReviewFinding} ReviewFinding */
/** @typedef {import("../../../lib/types.js").FindingRejection} FindingRejection */

/** The review's `## [P0..P3]` blocks with their ids (#162), read by the one findings parser;
 * undefined when the text cannot be read. @param {string} text @returns {ReviewFinding[] | undefined} */
export function findingsOf(text) {
  const r = parseDesignFindings(text);
  if ("error" in r) return undefined;
  return r.findings.map(({ id, severity, title, text: block }) => ({ id, severity, title, text: block })); // prettier-ignore
}

/** Save `review` on the issue's open flow task (any earlier one replaced); `null` clears it. A
 * review that carries its findings (the kept one, with its rejections) and its FINDINGS mark
 * (`asked`, #162) keeps both; a new review's findings are read from its text.
 * @param {string | number} issue @param {ReviewRecord | null} review
 * @returns {{ state: FlowState, list: import("../../../lib/types.js").Task[] } | { error: string }} */
export function writeReview(issue, review) {
  return writeFlowRecord(issue, (flow) => {
    const state = { ...flow };
    if (review) {
      const findings = review.findings ?? findingsOf(review.text);
      state.review = { head: review.head, counts: { ...review.counts }, text: review.text };
      if (findings) state.review.findings = findings.map((f) => ({ ...f }));
      if (review.asked) state.review.asked = true;
      // A develop → main review (#189) keeps its pull request's number; any other value is dropped.
      if (Number.isSafeInteger(review.mainPr) && Number(review.mainPr) > 0) state.review.mainPr = review.mainPr; // prettier-ignore
      // The workspace child whose pull request it reviewed (#198); absent: the project's one repo.
      if (typeof review.repo === "string" && review.repo) state.review.repo = review.repo;
      // The adopted pull request it reviewed (#221): only that pull request reuses it.
      if (Number.isSafeInteger(review.pr) && Number(review.pr) > 0) state.review.pr = review.pr;
    } else delete state.review;
    return { state };
  });
}

/** Is `review` (the kept one) the review of `head` in `repo` (#198)? Same head AND same repo; a
 * review and a call without a repo are the same (the project's one repo).
 * @param {ReviewRecord | undefined} review @param {string | undefined} repo @param {string | undefined} head
 * @returns {boolean} */
export const reviewIsOf = (review, repo, head) => !!review && review.head === head && review.repo === repo; // prettier-ignore

/** Why a rejection of finding `id`, judged on the review of `head`, cannot land on `review` (the
 * issue's kept review), or null (#162). A judgement of an older review never lands on a newer one.
 * @param {ReviewRecord | undefined} review @param {string} head @param {string} id
 * @returns {string | null} */
export function rejectionRefusal(review, head, id) {
  if (!review) return "it has no kept Publish review, so there is no finding to reject";
  const short = review.head.slice(0, 12);
  if (head.toLowerCase() !== review.head.toLowerCase())
    return `${head} is not the head of its kept review (${short}): a judgement of another review never lands on this one; judge the kept review's findings again`; // prettier-ignore
  if (!review.findings) return `the findings of the review of ${short} could not be read, so none can be rejected`; // prettier-ignore
  const f = review.findings.find((x) => x.id === id);
  if (!f) return `${id} is not a finding of the review of ${short} (its findings: ${review.findings.map((x) => x.id).join(", ") || "none"})`; // prettier-ignore
  if (f.rejection) return `${id} is already rejected (${f.rejection.kind}, by ${f.rejection.by})`;
  return null;
}

/** Save `rejection` on finding `id` of the issue's kept review, only while rejectionRefusal has
 * nothing against it (#162). @param {string | number} issue @param {string} id
 * @param {FindingRejection} rejection
 * @returns {{ state: FlowState, list: import("../../../lib/types.js").Task[] } | { error: string }} */
export function writeRejection(issue, id, rejection) {
  return writeFlowRecord(issue, (flow) => {
    const refused = rejectionRefusal(flow.review, rejection.head, id);
    if (refused || !flow.review?.findings) return { error: `${issueLabel(issue)}: ${refused}` };
    const findings = flow.review.findings.map((f) => (f.id === id ? { ...f, rejection: { ...rejection } } : f)); // prettier-ignore
    return { state: { ...flow, review: { ...flow.review, findings } } };
  });
}

/** A rejection that stands (#162), the one definition: rejected, and for a P0 the owner answered
 * "Rejection stands". A rejected P0 the owner sent to Fix, or has not answered, does not stand.
 * @param {ReviewFinding} f */
export const rejectionStands = (f) => !!f.rejection && (f.severity !== "P0" || f.owner === "stands"); // prettier-ignore

/** Where a kept review's findings stand (#162), for the rows that route Publish: `open`, the P0 and
 * P1 findings to fix (no rejection, or a rejected P0 the owner sent to Fix with "Fix it");
 * `rejectedP0`, the rejected P0s the owner has not answered; `rejected`, every rejected finding the
 * owner did not send to Fix. P2 and P3 never block. A review with no findings: all empty.
 * @param {ReviewRecord | undefined} review
 * @returns {{ open: ReviewFinding[], rejectedP0: ReviewFinding[], rejected: ReviewFinding[] }} */
export function findingsStanding(review) {
  const all = review?.findings ?? [];
  const waits = (/** @type {ReviewFinding} */ f) => f.severity === "P0" && !!f.rejection && !f.owner; // prettier-ignore
  const rejected = all.filter((f) => rejectionStands(f) || waits(f));
  return {
    open: all.filter((f) => blocking(f) && !rejected.includes(f)),
    rejectedP0: all.filter(waits),
    rejected,
  };
}

/** `review` with the owner's answer on its rejected P0 `id` (#162): "stands" (Rejection stands) or
 * "fix" (Fix it); the one place that answer is saved (the wait card's pick, tasks-store.wait.js).
 * @param {ReviewRecord} review @param {string} id @param {"stands" | "fix"} answer
 * @returns {ReviewRecord} */
export function ownerAnswered(review, id, answer) {
  const findings = (review.findings ?? []).map((f) => (f.id === id ? { ...f, owner: answer } : f));
  return { ...review, findings };
}

/** @param {ReviewFinding} f */
const blocking = (f) => f.severity === "P0" || f.severity === "P1";
/** One finding's line in an answer or a card note. @param {ReviewFinding} f */
export const findingLine = (f) => `- ${f.id} [${f.severity}] ${f.title}`;
/** One rejected finding's line. @param {ReviewFinding} f */
export const rejectedLine = (f) => `- ${f.id} [${f.severity}] ${f.title} (rejected: ${f.rejection?.kind}, ${f.rejection?.evidence})`; // prettier-ignore

/** The Fix text of a judged review: only the findings to fix (findingsStanding `open`, with the
 * P0s the owner sent to Fix); the rejected ones named as rejected.
 * @param {ReturnType<typeof findingsStanding>} standing @returns {string} */
export function fixText(standing) {
  const rejected = standing.rejected.filter(blocking);
  return [
    "the open findings to fix:",
    ...standing.open.map(findingLine),
    ...(rejected.length ? ["Rejected, not to fix:", ...rejected.map(rejectedLine)] : []),
  ].join("\n");
}

/** Is every P0/P1 of the kept review rejected and none waiting for or refused by the owner (#162)?
 * Then a "rejected" receipt lets its head merge. The review's own P0/P1 findings must match its
 * counts and each stand (rejectionStands); the ones a re-check carried (`carried`, not counted)
 * must each still stand too. Fails closed: findings that cannot be read, or fewer P0/P1 blocks than
 * the review counted, are never clear. @param {ReviewRecord | undefined} review @returns {boolean} */
export function rejectionsClear(review) {
  const all = (review?.findings ?? []).filter(blocking);
  const current = all.filter((f) => !f.carried);
  if (!review || !current.length || current.length !== review.counts.p0 + review.counts.p1) return false; // prettier-ignore
  return all.every(rejectionStands);
}

/** Where "Do not merge" leaves the issue (#189): Ready, not published. */
const READY = "ready-not-published";

/** The board with the owner's acceptance (#164), nothing written: the card answered and the wait
 * over (acceptedPick), then the owner's move back to Publish as op "flow" makes it (ownerMove: the
 * owner's pause, the sync hold, the project's rules). Either refusal: the board unchanged, `error`.
 * @param {import("./tasks-store.wait.js").AcceptPick} accept @param {string} [why]
 * @returns {{ list: import("../../../lib/types.js").Task[], error?: string }} */
function acceptance(accept, why) {
  const list = readTasks();
  const picked = acceptedPick(list, accept, why);
  if (picked.error) return picked;
  const now = new Date().toISOString();
  const label = pickLabel(accept);
  const moved = ownerMove(picked.list, accept.issue, "publish", now);
  if (moved.error) return { list, error: `${label} was not recorded: ${moved.error}` };
  // "Do not merge" (#189): on from Publish to Ready, not published, in the same write.
  if (!accept.decline || why || openFlowOf(moved.list, accept.issue).state?.at === READY) return moved; // prettier-ignore
  const ready = ownerMove(moved.list, accept.issue, READY, now);
  return ready.error ? { list, error: `${label} was not recorded: ${ready.error}` } : ready;
}

/** Why the acceptance would be refused now, or undefined: publish-accept.js asks it BEFORE it posts
 * the "accepted" receipt, so nothing is posted that the board would refuse (#164).
 * @param {import("./tasks-store.wait.js").AcceptPick} accept @returns {string | undefined} */
export const acceptRefusal = (accept) => acceptance(accept).error;

/** The owner's acceptance of the review's findings (#164) on the board, in one write
 * (acceptance): called by publish-accept.js only after the "accepted" receipt was posted, or
 * with `why` when the card no longer matches the review or the pull request (the card closed with
 * that note, the kept review cleared, nothing accepted).
 * @param {import("./tasks-store.wait.js").AcceptPick} accept @param {string} [why]
 * @returns {{ list: import("../../../lib/types.js").Task[], error?: string }} */
export function writeAcceptance(accept, why) {
  const res = acceptance(accept, why);
  if (!res.error) writeTasks(res.list);
  return res;
}
