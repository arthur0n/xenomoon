// What a chat card shows for its reply's life (#132), one decision for every card: open (editable),
// sending (clicked, its result not yet here: "Sending…", controls locked), refused (the server did
// not apply it: editable again, the reason in plain words, the answer kept) or settled (as before).
// `settled` wins: a card replaced by a newer screen can still carry `sending`. Pure and DOM-free.

/** @typedef {import("../../core/state.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").Reply} Reply */

/**
 * @typedef {object} CardView
 * @property {"open" | "sending" | "refused" | "settled"} state
 * @property {string} note      - the line under the card ("" when open)
 * @property {boolean} locked   - the card's controls are disabled
 * @property {boolean} denied   - the note shows in red
 * @property {Reply} [kept]     - refused: the answer that was not applied
 */

/** @param {Approval} a @returns {CardView} */
export function cardView(a) {
  if (a.settled) {
    return {
      state: "settled",
      note: a.settled.note,
      locked: true,
      denied: Boolean(a.settled.denied),
    };
  }
  if (a.sending) return { state: "sending", note: "Sending…", locked: true, denied: false };
  if (a.refused) {
    const reason = a.refused.reason.trim();
    const note = reason ? `Not applied: ${reason}` : "Not applied.";
    return { state: "refused", note, locked: false, denied: true, kept: a.refused.payload };
  }
  return { state: "open", note: "", locked: false, denied: false };
}
