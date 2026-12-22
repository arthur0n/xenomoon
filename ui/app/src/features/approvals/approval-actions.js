// How a React approval card answers the server: send the reply, then mark the card `sending` until
// its `reply_result` settles it or opens it again (core/card-reply.js, #132). A card that is settled
// or already sending sends nothing, so a second click or a stale card never answers twice.
import { markSending } from "../../core/card-reply.js";

/** @typedef {import("../../core/state.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").Reply} Reply */

/**
 * Send the reply for the approval with `approval.key`, then mark it sending with the answer and
 * `note` (its settle note once applied). Reads the CURRENT approval from the store: a settled,
 * sending or unknown one sends nothing and changes nothing.
 * @param {{ store: import("../../core/store.js").AppStore, send: (msg: object) => void }} deps
 * @param {Approval} approval
 * @param {Reply} payload
 * @param {string} note
 * @param {boolean} [denied]
 * @returns {boolean} true when the reply was sent
 */
export function answerApproval({ store, send }, approval, payload, note, denied) {
  const current = store.getState().approvals.find((a) => a.key === approval.key);
  if (!current || current.settled || current.sending) return false;
  // `note` rides along: once applied, the server keeps it on the card's chat entry (#176).
  send({ type: "reply", id: current.id, boot: current.boot ?? "", payload, note });
  store.update((s) => markSending(s, current.key, payload, note, denied));
  return true;
}

/** The approvals still waiting for an answer, in arrival order.
 * @param {readonly Approval[]} approvals @returns {Approval[]} */
export function pendingApprovals(approvals) {
  return approvals.filter((a) => !a.settled);
}
