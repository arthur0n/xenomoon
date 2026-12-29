// The history fold of the page reducer (reducer.js): a `history` carries the session's chat
// timeline (#176), every entry with its place. Its entries merge into the chat through addEntry
// (chat-entries.js): the same counter replaces, so an entry this page already holds (a buffered
// message, an earlier history) is never doubled, and the list is never replaced. The turns typed
// here that the history holds leave `pendingTurns` (by cid, then by absorbByText), and a card
// the history shows with a note (answered, or ended by a restart) settles here, and its plan
// entry's list becomes the page's todo list (one current list: the latest received). Pure and
// DOM-free, like reducer.js.
import { addEntries } from "./chat-entries.js";
import { settleNotedCards } from "./card-reply.js";

/** @typedef {import("./state.js").State} State */
/** @typedef {import("./state.js").ChatEntry} ChatEntry */
/** @typedef {import("./state.js").PendingTurn} PendingTurn */

/** A history: its entries take their place in the chat; the pending turns it holds leave
 * `pendingTurns`. An equal result keeps each slice reference.
 * @param {State} s @param {readonly ChatEntry[]} entries @returns {State} */
export function foldHistory(s, entries) {
  const inHistory = new Set(entries.flatMap((e) => (e.kind === "user" && e.cid ? [e.cid] : [])));
  const unseen = s.pendingTurns.filter((t) => !inHistory.has(t.cid));
  const absorbed = absorbByText(unseen, entries);
  const pending = unseen.filter((t) => !absorbed.has(t.cid));
  const chat = addEntries(s.chat, withTurnImages(entries, s.pendingTurns));
  const approvals = settleNotedCards(s.approvals, entries);
  const todos = planList(s.todos, entries);
  const samePending = pending.length === s.pendingTurns.length;
  if (chat === s.chat && samePending && approvals === s.approvals && todos === s.todos) return s;
  return { ...s, chat, approvals, todos, pendingTurns: samePending ? s.pendingTurns : pending };
}

/** The page's todo list after a history: the list of its plan entry, the latest one received (a
 * reconnect after a long gap brings a newer list only here); the same reference when equal or absent.
 * @param {State["todos"]} todos @param {readonly ChatEntry[]} entries @returns {State["todos"]} */
function planList(todos, entries) {
  const list = [...entries].reverse().find((e) => e.kind === "plan" && e.todos?.length)?.todos;
  return list && JSON.stringify(list) !== JSON.stringify(todos) ? list : todos;
}

/** The entries, each user entry with the pictures and file names of the pending turn of its
 * `cid`: the server keeps neither, so they move onto its entry before the turn leaves
 * `pendingTurns` (user_ack and history alike). @param {readonly ChatEntry[]} entries
 * @param {readonly PendingTurn[]} turns @returns {ChatEntry[]} */
export function withTurnImages(entries, turns) {
  return entries.map((e) => {
    const turn = e.kind === "user" && e.cid ? turns.find((t) => t.cid === e.cid) : undefined;
    if (!turn?.images && !turn?.files) return e;
    return {
      ...e,
      ...(turn.images ? { images: turn.images } : {}),
      ...(turn.files ? { files: turn.files } : {}),
    };
  });
}

/** The cids of pending turns that a history USER entry WITHOUT a cid holds by text (a stored
 * transcript's turn has no cid). One-to-one: newest turn first, each takes the latest unused
 * cid-less user entry with its trimmed text; cid-carrying entries never match.
 * A new turn typed while disconnected after a server restart, equal in text to an older
 * stored turn, is taken for that turn and leaves the screen until the next history.
 * @param {readonly PendingTurn[]} turns pending turns, oldest first
 * @param {readonly ChatEntry[]} entries @returns {Set<string>} */
export function absorbByText(turns, entries) {
  /** @type {Set<number>} */
  const used = new Set();
  /** @type {Set<string>} */
  const absorbed = new Set();
  for (const t of [...turns].reverse()) {
    const j = lastFreeUserEntry(entries, t.text.trim(), used);
    if (j < 0) continue;
    used.add(j);
    absorbed.add(t.cid);
  }
  return absorbed;
}

/** The index of the latest cid-less user entry with this text not in `used`, or -1.
 * @param {readonly ChatEntry[]} entries @param {string} text @param {Set<number>} used
 * @returns {number} */
function lastFreeUserEntry(entries, text, used) {
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k];
    if (e?.kind === "user" && !e.cid && !used.has(k) && e.text === text) return k;
  }
  return -1;
}
