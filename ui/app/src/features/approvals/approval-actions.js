// How a React approval card answers the server: the old page's reply-then-settle rule
// (ui/client/features/approvals/approvals.js reply/settle) over the React store. A card that
// is no longer pending sends nothing, so a second click or a stale card never answers twice.

/** @typedef {import("../../../../client/core/store.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").Reply} Reply */

/**
 * Send the reply for the approval with `approval.key`, then settle it with `note`. Reads the
 * CURRENT approval from the store: a settled or unknown one sends nothing and changes nothing.
 * @param {{ store: import("../../core/store.js").AppStore, send: (msg: object) => void }} deps
 * @param {Approval} approval
 * @param {Reply} payload
 * @param {string} note
 * @param {boolean} [denied]
 * @returns {boolean} true when the reply was sent
 */
export function answerApproval({ store, send }, approval, payload, note, denied) {
  const current = store.getState().approvals.find((a) => a.key === approval.key);
  if (!current || current.settled) return false;
  send({ type: "reply", id: current.id, boot: current.boot ?? "", payload });
  store.settleApproval(current.key, note, denied);
  return true;
}

/** The approvals still waiting for an answer, in arrival order.
 * @param {readonly Approval[]} approvals @returns {Approval[]} */
export function pendingApprovals(approvals) {
  return approvals.filter((a) => !a.settled);
}
