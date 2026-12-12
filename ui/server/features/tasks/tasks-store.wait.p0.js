// The owner's cards on the rejected P0 findings of a Publish review (#162): one wait card per P0 in
// finding order, answered "Rejection stands" or "Fix it". Each answer is saved on its finding and
// the next card opens; after the last answer exactly one move (Fix, counted, or back to Publish).
// Pure: tasks-store.wait.js opens the cards and records the picks.
import { findingsStanding, fixText, ownerAnswered } from "./tasks-store.review.js";

/** @typedef {import("../../../lib/types.js").ReviewRecord} ReviewRecord */
/** @typedef {import("../../../lib/types.js").ReviewFinding} ReviewFinding */

/** The `to` of "Rejection stands" on the card of a rejected P0: no move of its own. */
export const P0_STANDS = "p0-stands";
/** The `to` of "Fix it" on the card of a rejected P0: no move of its own. */
export const P0_FIX = "p0-fix";

/** The rejected P0 the open card of a wait on `review` asks about: the first one in finding order
 * the owner has not answered, or undefined. @param {ReviewRecord | undefined} review */
export const nextP0 = (review) => (review ? findingsStanding(review).rejectedP0[0] : undefined);

/** The card of rejected P0 `p0` of `review`: its title and the shown text, word for word: the
 * finding's title and text, then who rejected it, the kind, the reason and the evidence.
 * @param {string} issue @param {ReviewRecord} review @param {ReviewFinding} p0
 * @returns {{ title: string, findings: string }} */
export function p0Card(issue, review, p0) {
  const left = findingsStanding(review).rejectedP0.length;
  const more = left > 1 ? ` ${left} rejected P0s wait for your answer, one card each.` : "";
  const r = p0.rejection;
  return {
    title: `#${issue}: the P0 ${p0.id} of the pull-request review was rejected. Does the rejection stand?${more}`, // prettier-ignore
    findings: [
      `${p0.id} [P0] ${p0.title} (review of commit ${review.head.slice(0, 12)})`,
      "",
      p0.text,
      "",
      `Rejected by ${r?.by}: ${r?.kind}`,
      `Reason: ${r?.reason}`,
      `Evidence: ${r?.evidence}`,
    ].join("\n"),
  };
}

/** The two options of the card of rejected P0 `p0`.
 * @param {ReviewFinding} p0 @returns {{ to: string, label: string, meaning: string }[]} */
export const p0Options = (p0) => [
  { to: P0_STANDS, label: "Rejection stands", meaning: `${p0.id} is not fixed and counts as rejected` }, // prettier-ignore
  { to: P0_FIX, label: "Fix it", meaning: `${p0.id} goes to Fix after the last card, in one round with every open finding` }, // prettier-ignore
];

/** The owner's pick `to` on the card of the next rejected P0 of `review`, saved (ownerAnswered), and
 * what follows: `card` (another rejected P0 waits: its card opens, nothing moves), `fix` (the last
 * answer, something to fix: one counted move to Fix, `text` its Fix text) or `publish` (the last
 * answer, every P0 stands and nothing is open). Undefined for any other pick.
 * @param {ReviewRecord} review @param {string} to
 * @returns {{ review: ReviewRecord, id: string, step: "card" | "fix" | "publish", text: string } | undefined} */
export function p0Answer(review, to) {
  const p0 = nextP0(review);
  if (!p0 || (to !== P0_STANDS && to !== P0_FIX)) return undefined;
  const next = ownerAnswered(review, p0.id, to === P0_FIX ? "fix" : "stands");
  const s = findingsStanding(next);
  if (s.rejectedP0.length) return { review: next, id: p0.id, step: "card", text: "" };
  if (s.open.length) return { review: next, id: p0.id, step: "fix", text: fixText(s) };
  return { review: next, id: p0.id, step: "publish", text: "" };
}
