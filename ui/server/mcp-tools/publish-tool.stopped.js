// The publish tool's board writes of a kept review and a move, and the chain result `stopped`
// (#189): a develop → main review with serious findings is kept on the flow task with its
// `mainPr`, the issue waits for the owner from Publish, and the owner's card answers it ("Merge as
// it is" or "Do not merge"). Never Fix: the fix budget is not spent.
import { issueLabel } from "../../lib/issue-ref.js";

/** @typedef {import("./publish-tool.js").Deps} Deps */
/** @typedef {import("../../lib/types.js").ReviewRecord} ReviewRecord */
/** @typedef {import("../features/tasks/publish-chain.js").ChainResult} ChainResult */

/** Keep (or with null, drop) the Publish review on the flow task and broadcast the board (#164).
 * @param {Deps} d @param {string} issue @param {ReviewRecord | null} review @returns {string} */
export function keepReview(d, issue, review) {
  const w = d.writeReview(issue, review);
  if ("error" in w) return ` (the review's findings could not be kept: ${w.error})`;
  d.send({ type: "tasks", tasks: w.list });
  return "";
}

/** The review the run made (`ctx.review`), stamped with the workspace child it ran in (`ctx.child`,
 * #198) so the kept review, its card and `sentToFix` name that repo, and on an adopted run (#221)
 * with its pull request (`pr`); undefined when none.
 * @param {ChainResult} res @returns {ReviewRecord | undefined} */
export function reviewOfRun(res) {
  const review = /** @type {ReviewRecord | undefined} */ (res.ctx.review);
  const child = /** @type {string | undefined} */ (res.ctx.child);
  const pr = res.ctx.adopted === true && typeof res.ctx.pr === "number" ? { pr: res.ctx.pr } : {};
  return review && (child || pr.pr) ? { ...review, ...(child ? { repo: child } : {}), ...pr } : review; // prettier-ignore
}

/** One board move, broadcast. @param {Deps} d @param {string} issue @param {string} to
 * @param {string} [note] kept as the flow task's note */
export function moveTo(d, issue, to, note) {
  const r = d.flow({ op: "flow", issue, to, ...(note ? { note } : {}) });
  d.send({ type: "tasks", tasks: r.list });
  return r;
}

/** The answer for a chain stopped for the owner (#189), or null when the stop carries no review
 * of the develop → main pull request to show (the caller saves it as blocked): the review kept
 * with its `mainPr`, then the move to Waiting for the owner, whose card shows it.
 * @param {Deps} d @param {string} issue @param {ChainResult} res @param {string} steps
 * @returns {string | null} */
export function ownerStop(d, issue, res, steps) {
  const review = reviewOfRun(res);
  if (!review?.mainPr || review.mainPr !== res.ctx.mainPr) return null;
  const lost = keepReview(d, issue, review);
  const r = moveTo(d, issue, "waiting-owner");
  if (r.error) return [`STOPPED at review-main, but the move to Waiting for the owner was refused: ${r.error}${lost}`, r.info, steps].filter(Boolean).join("\n"); // prettier-ignore
  const { p0, p1 } = review.counts;
  return `STOPPED: the review of the develop → main pull request #${review.mainPr} found P0 ${p0} · P1 ${p1} on commit ${review.head.slice(0, 12)}. These findings never go to Fix; ${issueLabel(issue)} waits for the owner. The owner's card is open with the findings and two answers: "Merge as it is" or "Do not merge". Stop here: do not retry, do not move the issue, do not dispatch a fix; the owner's answer comes back to you.${lost}\n${steps}`; // prettier-ignore
}
