// The owner's cards on the rejected P0 findings of a Publish review (#162): one wait card per P0 in
// finding order, answered "Rejection stands" or "Fix it". Each answer is saved on its finding and
// the next card opens; after the last answer exactly one move (Fix, counted, or back to Publish).
// Each card names its finding; a stale card records nothing. Pure: tasks-store.wait.js records.
import { findingsStanding, fixText, ownerAnswered } from "./tasks-store.review.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { optionLabel } from "../../../lib/question-preset.js";

/** @typedef {import("../../../lib/types.js").ReviewRecord} ReviewRecord */
/** @typedef {import("../../../lib/types.js").ReviewFinding} ReviewFinding */
/** @typedef {import("../../../lib/types.js").P0Shown} P0Shown */
/** @typedef {import("../../../lib/types.js").Task} Task */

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
    title: `${issueLabel(issue)}: the P0 ${p0.id} of the pull-request review was rejected. Does the rejection stand?${more}`, // prettier-ignore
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

/** The labels of the two options, to their `to`: the owner's click on a P0 card is read by its
 * label, never by the options of the issue's current state, which may show another P0 by now. */
const P0_LABELS = new Map([
  ["Rejection stands", P0_STANDS],
  ["Fix it", P0_FIX],
]);

/** Is `card` the card of a rejected P0? Read from the CARD alone (its `rejectedP0`, or its two P0
 * option labels), never from the issue's current review, which may have changed since.
 * @param {Task} card */
export const isP0Card = (card) =>
  !!card.rejectedP0 || [...P0_LABELS.keys()].every((l) => (card.options ?? []).some((o) => optionLabel(o) === l)); // prettier-ignore

/** The two options of the card of rejected P0 `p0`.
 * @param {ReviewFinding} p0 @returns {import("./tasks-store.wait.js").WaitOption[]} */
export const p0Options = (p0) => [
  { to: P0_STANDS, label: "Rejection stands", meaning: `${p0.id} is not fixed and counts as rejected`, upside: "No fix round is spent on a problem the agent says this change does not have.", downside: "If the agent is wrong, a serious problem is merged with the change." }, // prettier-ignore
  { to: P0_FIX, label: "Fix it", meaning: `${p0.id} goes to Fix after the last card, in one round with every open finding`, upside: "The serious problem is fixed before the change is merged.", downside: "It takes a fix round and a new review, also if the agent was right to reject it." }, // prettier-ignore
];

/** What the card of rejected P0 `p0` of `review` stores beside its text: the head of the review
 * and the id of the finding it shows. Its answer lands on that finding only (p0Answer).
 * @param {ReviewRecord} review @param {ReviewFinding} p0 @returns {P0Shown} */
export const p0Shown = (review, p0) => ({ head: review.head, id: p0.id });

/** Why the answer on a P0 card that shows `shown` cannot land on `review` (the issue's kept review
 * now), or "": its head is not the kept review's head, its finding is gone, or that finding is no
 * longer a rejected P0 without the owner's answer. @param {ReviewRecord | undefined} review
 * @param {P0Shown | undefined} shown @returns {string} */
function p0Stale(review, shown) {
  if (!shown) return "the card does not name the finding it shows";
  if (!review) return `the issue keeps no Publish review now, so ${shown.id} cannot be answered`;
  if (review.head.toLowerCase() !== shown.head.toLowerCase())
    return `the card shows ${shown.id} of the review of commit ${shown.head.slice(0, 12)}, but the kept review is of commit ${review.head.slice(0, 12)}`; // prettier-ignore
  const f = review.findings?.find((x) => x.id === shown.id);
  if (!f) return `${shown.id} is no longer a finding of the kept review`;
  if (f.severity !== "P0" || !f.rejection || f.owner) return `${shown.id} is no longer a rejected P0 that waits for an answer`; // prettier-ignore
  return "";
}

/** What follows on `review` once a P0 card is closed: `card` (a rejected P0 still waits), `fix`
 * (something to fix: `text` the Fix text) or `publish` (every P0 stands and nothing is open).
 * @param {ReviewRecord} review @returns {{ step: "card" | "fix" | "publish", text: string }} */
function stepAfter(review) {
  const s = findingsStanding(review);
  if (s.rejectedP0.length) return { step: "card", text: "" };
  if (s.open.length) return { step: "fix", text: fixText(s) };
  return { step: "publish", text: "" };
}

/** The owner's click `label` on the P0 card that shows `shown` (p0Shown), on `review`: saved on
 * THAT finding only (ownerAnswered), and what follows (stepAfter). A stale card (p0Stale, for any
 * reason) records nothing and never moves to Fix: `stale` says why; the next card when a rejected
 * P0 still waits, else back to Publish, no round counted. Undefined for any other label.
 * @param {ReviewRecord | undefined} review @param {P0Shown | undefined} shown @param {string} label
 * @returns {{ review?: ReviewRecord, id: string, step: "card" | "fix" | "publish", text: string, stale?: string } | undefined} */
export function p0Answer(review, shown, label) {
  const to = P0_LABELS.get(label);
  if (!to) return undefined;
  const id = shown?.id ?? "the P0";
  const stale = p0Stale(review, shown);
  if (stale) return { review, id, step: nextP0(review) ? "card" : "publish", text: "", stale };
  const next = ownerAnswered(/** @type {ReviewRecord} */ (review), id, to === P0_FIX ? "fix" : "stands"); // prettier-ignore
  return { review: next, id, ...stepAfter(next) };
}

/** What the orchestrator is told after a pick on a P0 card of #`issue` (p0Answer's `res`): `said`
 * (saved, or stale: nothing saved; also the stale card's note) and the line of the step that
 * follows. `card`: the id of the card that opened, `forP0` when it shows a rejected P0.
 * @param {NonNullable<ReturnType<typeof p0Answer>>} res @param {string} text @param {string} issue
 * @param {{ card?: string, forP0?: boolean }} [opened] @returns {{ said: string, info: string }} */
export function p0Told(res, text, issue, opened = {}) {
  const said = res.stale ? `Not recorded: this card is stale (${res.stale}); nothing was saved.` : `${res.id}: "${text}" is saved.`; // prettier-ignore
  if (res.step === "card")
    return { said, info: `${said} Card ${opened.card} is open${opened.forP0 ? " for the next rejected P0" : ""}; ${issueLabel(issue)} stays in Waiting for the owner and nothing moved.` }; // prettier-ignore
  if (res.step === "fix")
    return { said, info: `${said} Every rejected P0 is answered: one fix round. BACK TO FIX: ${res.text}\nDispatch the fix, then call publish again.` }; // prettier-ignore
  if (res.stale)
    return { said, info: `${said} No rejected P0 waits for an answer: ${issueLabel(issue)} is back at Publish and no fix round was counted. Call publish again: it routes from the review as it is now.` }; // prettier-ignore
  return { said, info: `${said} Every rejected P0 stands and nothing is open: ${issueLabel(issue)} is back at Publish. Call publish again: it posts the "rejected" receipt and goes on to CI and merge.` }; // prettier-ignore
}
