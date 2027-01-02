// The wait card of a develop → main review (#189): a kept Publish review with `mainPr` (the
// develop → main pull request it reviewed) stops on the owner's card with exactly two answers,
// "Merge as it is" and "Do not merge"; its findings never go to Fix. Pure: the options, the title,
// and the rule "the card shows this review" shared with the #164 card (tasks-store.wait.js).
import { sameCounts } from "../../../lib/merge-decision.js";
import { issueLabel } from "../../../lib/issue-ref.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").ReviewRecord} ReviewRecord */

/** The `to` of "Merge as it is" on the wait card of a Publish review (#164): no move. The pick
 * comes back from ownerWaitAnswer as `accept`, the card unanswered, for the caller to merge. */
export const ACCEPT_REVIEW = "accept-review";
/** The `to` of "Do not merge" on the card of a develop → main review (#189): no move. The pick
 * comes back as `accept` with `decline`, the card unanswered, for the caller to post the decline. */
export const DECLINE_REVIEW = "decline-review";

/** The two options of the card of a develop → main review, or undefined when `review` has no
 * `mainPr` (the #164 card). @param {ReviewRecord | undefined} review */
export function mainOptions(review) {
  if (!review?.mainPr) return undefined;
  const short = review.head.slice(0, 12);
  return [
    { to: ACCEPT_REVIEW, label: "Merge as it is", meaning: `accepts these findings on commit ${short} of pull request #${review.mainPr} and merges it into main`, upside: "The reviewed work is merged now, with no more fixing first.", downside: "The serious problems the review found are merged with it and must be fixed later." }, // prettier-ignore
    { to: DECLINE_REVIEW, label: "Do not merge", meaning: `declines commit ${short} of pull request #${review.mainPr}; the issue goes to Ready, not published, and nothing merges it until a newer acceptance or a new commit`, upside: "The serious problems stay out until they are fixed.", downside: "None of this work is published for now, also the parts that have no problem." }, // prettier-ignore
  ];
}

/** The label the owner picked: "Do not merge" for a decline, else "Merge as it is".
 * @param {{ decline?: true }} pick */
export const pickLabel = (pick) => (pick.decline ? "Do not merge" : "Merge as it is");

/** The card's title of a develop → main review. @param {string} key @param {ReviewRecord} review */
export const mainTitle = (key, review) =>
  `${issueLabel(key)} is waiting for the owner: the review of the develop → main pull request #${review.mainPr} found serious problems. Merge it into main?`; // prettier-ignore

/** Is `review` (the kept review, or a pick) what the card shows (its `reviewed`: head, counts, the
 * develop → main pull request and the repo, #198)? A card without `reviewed` shows no review that
 * may be accepted.
 * @param {Task} card
 * @param {{ head: string, counts: ReviewRecord["counts"], mainPr?: number, repo?: string } | undefined} review */
export const cardShows = (card, review) =>
  !!card.reviewed &&
  !!review &&
  card.reviewed.head === review.head &&
  sameCounts(card.reviewed.counts, review.counts) &&
  card.reviewed.mainPr === review.mainPr &&
  card.reviewed.repo === review.repo;

/** What a card shows of `review` (its `reviewed`) and what a pick carries: the head, a copy of the
 * counts, the develop → main pull request and the repo (#198), each only when set.
 * @param {{ head: string, counts: ReviewRecord["counts"], mainPr?: number, repo?: string }} review
 * @returns {NonNullable<Task["reviewed"]>} */
export const reviewedOf = ({ head, counts, mainPr, repo }) => ({
  head,
  counts: { ...counts },
  ...(mainPr ? { mainPr } : {}),
  ...(repo ? { repo } : {}),
});

/** " in <repo>" for a review of a named repo (#198), "" for the project's one repo.
 * @param {{ repo?: string }} review */
export const inRepo = (review) => (review.repo ? ` in ${review.repo}` : "");
