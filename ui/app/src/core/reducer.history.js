// The history snapshot fold of the page reducer (reducer.js): the snapshot replaces the chat,
// pending turns typed here are kept or absorbed by text. Pure and DOM-free, like reducer.js.

/** @typedef {import("./state.js").State} State */
/** @typedef {import("./state.js").ChatEntry} ChatEntry */
/** @typedef {import("../../../lib/types.js").HistoryItem} HistoryItem */

/** A history snapshot REPLACES the chat (banners included), followed by the entries of
 * turns typed here that are still pending and absent from it (by cid, then by absorbByText);
 * a pending turn the snapshot holds leaves `pendingTurns`. An equal result keeps each slice
 * reference. @param {State} s @param {HistoryItem[]} items @returns {State} */
export function foldHistory(s, items) {
  const inSnapshot = new Set(items.flatMap((it) => (it.cid ? [it.cid] : [])));
  const unseen = s.pendingTurns.filter((c) => !inSnapshot.has(c));
  const local = s.chat.filter((e) => e.kind === "user" && e.cid && unseen.includes(e.cid));
  const absorbed = absorbByText(local, items);
  const pending = unseen.filter((c) => !absorbed.has(c));
  /** @type {ChatEntry[]} */
  const chat = [
    ...items.map((it) =>
      it.role === "user"
        ? { kind: /** @type {const} */ ("user"), text: it.text, ...(it.cid ? { cid: it.cid } : {}) }
        : { kind: /** @type {const} */ ("agent"), who: "main", text: it.text },
    ),
    ...local.filter((e) => e.cid && !absorbed.has(e.cid)),
  ];
  const same =
    chat.length === s.chat.length &&
    chat.every((e, i) => {
      const o = s.chat[i];
      if (e === o) return true;
      return (
        e.kind === o?.kind && e.text === o.text && e.who === o.who && e.cid === o.cid && !o.images
      );
    });
  const samePending = pending.length === s.pendingTurns.length;
  const approvals = clampAt(s.approvals, chat.length);
  if (same && samePending && approvals === s.approvals) return s;
  return {
    ...s,
    chat: same ? s.chat : chat,
    pendingTurns: samePending ? s.pendingTurns : pending,
    approvals,
  };
}

/** Cards placed past the end of a replaced chat move to its end, so a card placed later and
 * new entries keep their order behind it. Unchanged cards (and the list, if none moved) keep
 * their reference. @param {State["approvals"]} approvals @param {number} len
 * @returns {State["approvals"]} */
function clampAt(approvals, len) {
  if (!approvals.some((a) => a.at > len)) return approvals;
  return approvals.map((a) => (a.at > len ? { ...a, at: len } : a));
}

/** The cids of pending local user entries that a snapshot USER item WITHOUT a cid holds by
 * text (the stored transcript has no cids). One-to-one: newest entry first, each takes the
 * latest unused cid-less item with its trimmed text; cid-carrying items never match.
 * A new turn typed while disconnected after a server restart, equal in text to an older
 * stored turn, is taken for that turn and leaves the screen until the next history.
 * @param {readonly ChatEntry[]} entries pending local user entries, oldest first
 * @param {readonly HistoryItem[]} items @returns {Set<string>} */
export function absorbByText(entries, items) {
  /** @type {Set<number>} */
  const used = new Set();
  /** @type {Set<string>} */
  const absorbed = new Set();
  for (const e of [...entries].reverse()) {
    if (e.kind !== "user" || !e.cid) continue;
    const j = lastFreeUserItem(items, e.text.trim(), used);
    if (j < 0) continue;
    used.add(j);
    absorbed.add(e.cid);
  }
  return absorbed;
}

/** The index of the latest cid-less user item with this text not in `used`, or -1.
 * @param {readonly HistoryItem[]} items @param {string} text @param {Set<number>} used
 * @returns {number} */
function lastFreeUserItem(items, text, used) {
  for (let k = items.length - 1; k >= 0; k--) {
    const it = items[k];
    if (it?.role === "user" && !it.cid && !used.has(k) && it.text === text) return k;
  }
  return -1;
}
