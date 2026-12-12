// The publish tool's routes for a review with P0/P1 findings (#162): the first call answers
// FINDINGS (no move, no round), so the senior-analyst judges them; the next call on the same kept
// review routes by the judged findings: rejected P0s wait for the owner, open ones go to Fix in one
// round. Every one rejected: the review part posts the "rejected" receipt (publish-parts.pr.js).
import { findingsOf, findingsStanding } from "../features/tasks/tasks-store.review.js";

/** @typedef {import("../../lib/types.js").ReviewRecord} ReviewRecord */
/** @typedef {import("../../lib/types.js").ReviewFinding} ReviewFinding */
/** @typedef {ReturnType<typeof findingsStanding>} Standing */

/** @param {ReviewFinding} f */
const blocking = (f) => f.severity === "P0" || f.severity === "P1";
/** @param {ReviewFinding} f */
const line = (f) => `- ${f.id} [${f.severity}] ${f.title}`;
/** @param {ReviewFinding} f */
const rejectedLine = (f) => `- ${f.id} [${f.severity}] ${f.title} (rejected: ${f.rejection?.kind}, ${f.rejection?.evidence})`; // prettier-ignore

/** How a review that sent Publish to repair is routed: null → today's way (no readable P0/P1
 * finding, nothing to judge); `ask` → the FINDINGS answer, with the review to keep (findings read,
 * marked asked); else the judged findings' standing. Once per kept review: the mark is the loop stop.
 * @param {ReviewRecord} review
 * @returns {null | { ask: true, review: ReviewRecord } | { ask: false, standing: Standing }} */
export function findingsRoute(review) {
  const findings = review.findings ?? findingsOf(review.text);
  if (!findings?.some(blocking)) return null;
  if (!review.asked) return { ask: true, review: { ...review, findings, asked: true } };
  return { ask: false, standing: findingsStanding({ ...review, findings }) };
}

/** The FINDINGS answer: each P0/P1 with its id, the review head, who judges and how.
 * @param {string} issue @param {ReviewRecord} review @param {string} steps @param {string} lost */
export function findingsAnswer(issue, review, steps, lost) {
  const { p0, p1 } = review.counts;
  return [
    `FINDINGS: the review of commit ${review.head.slice(0, 12)} found P0 ${p0} · P1 ${p1}. Nothing moved and no fix round was spent.${lost}`, // prettier-ignore
    ...(review.findings ?? []).filter(blocking).map(line),
    `Dispatch the senior-analyst (never the author of the code) to judge each one against commit ${review.head}. It rejects a finding only with mcp__ui__reject_finding (issue ${issue}, head ${review.head}, the id, kind "not-caused" or "cannot-happen", a reason, and evidence as a path:line of that commit); a finding it does not reject stays open. Then call publish again: open findings go to Fix in one round, a rejected P0 waits for the owner, and when every one is rejected the merge goes on.`, // prettier-ignore
    steps,
  ].join("\n");
}

/** The rejected P0s the owner has not answered (#162 row 3 opens one card per P0 here): today
 * nothing moves and the answer names them. @param {string} issue @param {ReviewRecord} review
 * @param {ReviewFinding[]} p0 the rejected P0s with no owner answer, in finding order
 * @param {string} steps @returns {string} */
export function waitForRejectedP0(issue, review, p0, steps) {
  return [
    `WAITING: the rejected P0 ${p0.map((f) => f.id).join(", ")} of the review of commit ${review.head.slice(0, 12)} wait for the owner's answer ("Rejection stands" or "Fix it"). Nothing moved and no fix round was spent for #${issue}. Stop here: do not retry, do not move the issue.`, // prettier-ignore
    ...p0.map(rejectedLine),
    steps,
  ].join("\n");
}

/** The BACK TO FIX text of a judged review: only the findings to fix; the rejected ones named as
 * rejected. @param {Standing} standing @returns {string} */
export function fixText(standing) {
  const rejected = standing.rejected.filter(blocking);
  return [
    "the open findings to fix:",
    ...standing.open.map(line),
    ...(rejected.length ? ["Rejected, not to fix:", ...rejected.map(rejectedLine)] : []),
  ].join("\n");
}

/** The line of a PUBLISHED answer whose merge a "rejected" receipt enabled: the rejected findings.
 * @param {ReviewRecord | undefined} review @returns {string} */
export function rejectedNote(review) {
  const rejected = findingsStanding(review).rejected.filter(blocking);
  return rejected.length ? ["Rejected findings (not fixed):", ...rejected.map(rejectedLine)].join("\n") : ""; // prettier-ignore
}
