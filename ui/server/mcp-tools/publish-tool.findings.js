// The publish tool's routes for a review with P0/P1 findings (#162): the first call answers
// FINDINGS (no move, no round), so a foreground senior-analyst judges them; the next call on the same kept
// review routes by the judged findings: rejected P0s wait for the owner, open ones go to Fix in one
// round. Every one rejected: the review part posts the "rejected" receipt (publish-parts.pr.js).
import { issueLabel } from "../../lib/issue-ref.js";
import { findingLine as line, findingsOf, findingsStanding, fixText, rejectedLine } from "../features/tasks/tasks-store.review.js"; // prettier-ignore

export { fixText };

/** @typedef {import("../../lib/types.js").ReviewRecord} ReviewRecord */
/** @typedef {import("../../lib/types.js").ReviewFinding} ReviewFinding */
/** @typedef {ReturnType<typeof findingsStanding>} Standing */

/** @param {ReviewFinding} f */
const blocking = (f) => f.severity === "P0" || f.severity === "P1";
/** A P0/P1 of this review itself, not one a re-check carried as rejected earlier. @param {ReviewFinding} f */
const toJudge = (f) => blocking(f) && !f.carried;
/** How a review that sent Publish to repair is routed: null → today's way (no readable P0/P1
 * finding, nothing to judge); `ask` → the FINDINGS answer, with the review to keep (findings read,
 * marked asked); else the judged findings' standing. Once per kept review: the mark is the loop stop.
 * @param {ReviewRecord} review
 * @returns {null | { ask: true, review: ReviewRecord } | { ask: false, standing: Standing }} */
export function findingsRoute(review) {
  const findings = review.findings ?? findingsOf(review.text);
  if (!findings?.some(toJudge)) return null;
  if (!review.asked) return { ask: true, review: { ...review, findings, asked: true } };
  return { ask: false, standing: findingsStanding({ ...review, findings }) };
}

/** The FINDINGS answer: each P0/P1 of this review with its id, the review head, who judges and how;
 * the ones a re-check carried are named as rejected earlier, not to judge.
 * @param {string} issue @param {ReviewRecord} review @param {string} steps @param {string} lost */
export function findingsAnswer(issue, review, steps, lost) {
  const { p0, p1 } = review.counts;
  const carried = (review.findings ?? []).filter((f) => blocking(f) && f.carried);
  return [
    `FINDINGS: the review of commit ${review.head.slice(0, 12)} found P0 ${p0} · P1 ${p1}. Nothing moved and no fix round was spent.${lost}`, // prettier-ignore
    ...(review.findings ?? []).filter(toJudge).map(line),
    ...(carried.length
      ? ["Rejected earlier, not to judge again:", ...carried.map(rejectedLine)]
      : []),
    `Dispatch the senior-analyst in the foreground (never the author of the code) to judge each one against commit ${review.head}. It rejects a finding only with mcp__ui__reject_finding (issue ${issue}, head ${review.head}, the id, kind "not-caused" or "cannot-happen", a reason, and evidence as a path:line of that commit); a finding it does not reject stays open. Then call publish again: open findings go to Fix in one round, a rejected P0 waits for the owner, and when every one is rejected the merge goes on.`, // prettier-ignore
    steps,
  ].join("\n");
}

/** The answer once the rejected P0s the owner has not answered sent the issue to Waiting for the
 * owner (#162): one card per P0 in finding order, the first open now (tasks-store.wait.p0.js); no
 * fix round spent. `moved` is that move's result; refused, its error is the answer.
 * @param {string} issue @param {ReviewRecord} review
 * @param {ReviewFinding[]} p0 the rejected P0s with no owner answer, in finding order
 * @param {{ error?: string, info?: string }} moved @param {string} steps @returns {string} */
export function waitForRejectedP0(issue, review, p0, moved, steps) {
  const ids = p0.map((f) => f.id).join(", ");
  const head = `the rejected P0 ${ids} of the review of commit ${review.head.slice(0, 12)}`;
  const said = moved.error
    ? `${head} wait for the owner's answer, but the move to Waiting for the owner was refused: ${moved.error}`
    : `WAITING: ${issueLabel(issue)} waits for the owner's card(s) on ${head}: one card per P0, in this order, each answered "Rejection stands" or "Fix it". No fix round was spent. Stop here: do not retry, do not move the issue; after the owner's last answer the issue moves once and that answer comes back to you.`; // prettier-ignore
  // Of the move's info only the card line: its "Next:" would point back at Publish.
  const card = (moved.info ?? "").split("\n").filter((l) => l.startsWith("Card "));
  return [said, ...p0.map(rejectedLine), ...card, steps].filter(Boolean).join("\n");
}

/** The line of a PUBLISHED answer whose merge a "rejected" receipt enabled: the rejected findings.
 * @param {ReviewRecord | undefined} review @returns {string} */
export function rejectedNote(review) {
  const rejected = findingsStanding(review).rejected.filter(blocking);
  return rejected.length ? ["Rejected findings (not fixed):", ...rejected.map(rejectedLine)].join("\n") : ""; // prettier-ignore
}
