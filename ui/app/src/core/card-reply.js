// A card reply's life on the page (#132): a click marks the card `sending` (the answer kept on it),
// and the server's one `reply_result` for it decides: applied → `settled`; not applied → open again
// with `refused` (the reason and the kept answer). Other messages leave `sending` alone, and a
// result for a card that is gone changes nothing. Pure and DOM-free, like reducer.js.

/** @typedef {import("./state.js").State} State */
/** @typedef {import("./state.js").Approval} Approval */
/** @typedef {import("../../../lib/types.js").Reply} Reply */
/** @typedef {import("../../../lib/types.js").ReplyResult} ReplyResult */

/** The open, not-yet-sending card with `key` goes `sending`, keeping the answer; a refusal it
 * carried is dropped. Any other card, or none, returns `s` unchanged.
 * @param {State} s @param {string} key @param {Reply} payload @param {string} note
 * @param {boolean} [denied] @returns {State} */
export function markSending(s, key, payload, note, denied) {
  const target = s.approvals.find((a) => a.key === key && !a.settled && !a.sending);
  if (!target) return s;
  const { refused: _refused, ...rest } = target;
  const sending = { payload, note, ...(denied ? { denied: true } : {}) };
  return { ...s, approvals: s.approvals.map((a) => (a === target ? { ...rest, sending } : a)) };
}

/** A card the page can no longer answer: settled with `note` (settled wins over `sending`,
 * card-view.js). @param {Approval} a @param {string} note @returns {Approval} */
export function settleCard(a, note) {
  return { ...a, settled: { note } };
}

/** The approvals with every unsettled one whose card entry (same `id` and `boot`) carries a note
 * settled with that note: the entry wins (a page kept open over a server restart holds a card
 * the server ended). The same array when none changes.
 * @param {readonly Approval[]} approvals
 * @param {readonly import("./state.js").ChatEntry[]} entries @returns {Approval[]} */
export function settleNotedCards(approvals, entries) {
  /** @param {Approval} a */
  const noteOf = (a) =>
    entries.find((e) => e.kind === "card" && e.note && e.id === a.id && (e.boot ?? "") === a.boot)
      ?.note;
  const ended = approvals.filter((a) => !a.settled && noteOf(a));
  if (!ended.length) return /** @type {Approval[]} */ (approvals);
  return approvals.map((a) => (ended.includes(a) ? settleCard(a, noteOf(a) ?? "") : a));
}

/** Fold one `reply_result`: the newest sending card with its id settles (applied) or opens again
 * with `refused` (not applied). No sending card with that id: `s` unchanged.
 * @param {State} s @param {ReplyResult} msg @returns {State} */
export function foldReplyResult(s, msg) {
  const target = [...s.approvals].reverse().find((a) => a.id === msg.id && a.sending && !a.settled);
  if (!target?.sending) return s;
  const { sending, refused: _refused, ...rest } = target;
  /** @type {Approval} */
  const next = msg.applied
    ? {
        ...rest,
        settled: { note: sending.note, ...(sending.denied ? { denied: true } : {}) },
      }
    : { ...rest, refused: { reason: msg.reason ?? "", payload: sending.payload } };
  return { ...s, approvals: s.approvals.map((a) => (a === target ? next : a)) };
}
