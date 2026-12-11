// The store write of an issue's Publish review record (#164), for server code only: no tasks-tool
// op reaches it. Like writeBlocked it goes through writeFlowRecord, so only an OPEN flow task is
// written. A move into Fix that starts a round drops the record (flow-machine.js enter()).
import { ownerMove, readTasks, writeFlowRecord, writeTasks } from "./tasks-store.js";
import { acceptedPick } from "./tasks-store.wait.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").ReviewRecord} ReviewRecord */

/** Save `review` on the issue's open flow task (any earlier one replaced); `null` clears it.
 * @param {string | number} issue @param {ReviewRecord | null} review
 * @returns {{ state: FlowState, list: import("../../../lib/types.js").Task[] } | { error: string }} */
export function writeReview(issue, review) {
  return writeFlowRecord(issue, (flow) => {
    const state = { ...flow };
    if (review)
      state.review = { head: review.head, counts: { ...review.counts }, text: review.text };
    else delete state.review;
    return { state };
  });
}

/** The board with the owner's acceptance (#164), nothing written: the card answered and the wait
 * over (acceptedPick), then the owner's move back to Publish as op "flow" makes it (ownerMove: the
 * owner's pause, the sync hold, the project's rules). Either refusal: the board unchanged, `error`.
 * @param {import("./tasks-store.wait.js").AcceptPick} accept @param {string} [why]
 * @returns {{ list: import("../../../lib/types.js").Task[], error?: string }} */
function acceptance(accept, why) {
  const list = readTasks();
  const picked = acceptedPick(list, accept, why);
  if (picked.error) return picked;
  const moved = ownerMove(picked.list, accept.issue, "publish", new Date().toISOString());
  return moved.error ? { list, error: `Merge as it is was not recorded: ${moved.error}` } : moved;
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
