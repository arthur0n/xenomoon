// The chat screen's pure decisions, kept apart from React and the DOM so node --test covers them:
// a stable key per chat entry, where approval cards and the Plan card sit, whether an update scrolls
// the view to the bottom, and the agent, label and initial an agent entry shows.
import { agentInitial, agentLabel } from "../../core/agents.js";

/** @typedef {import("../../core/state.js").ChatEntry} ChatEntry */

/** How close to the bottom (px) still counts as "at the bottom". */
export const STICK_PX = 80;

/** What a message row draws: a chat entry, or a typed turn still pending (it has no place yet).
 * @typedef {Pick<ChatEntry, "kind" | "text" | "who" | "cid" | "images" | "paths">} MessageEntry */

/**
 * A React key for one message row. A user turn with a `cid` is keyed by it (`u:<cid>`), so the
 * pending turn and its acknowledged entry keep one node; every other entry is keyed by its counter
 * (`e:<seq>`), the same wherever an insertion above moves it.
 * @param {ChatEntry} entry @returns {string}
 */
export function chatKey(entry) {
  if (entry.kind === "user" && entry.cid) return `u:${entry.cid}`;
  return `e:${entry.seq}`;
}

/**
 * True when the view is within `STICK_PX` of its bottom, so new entries keep it scrolled down.
 * @param {{ scrollTop: number, scrollHeight: number, clientHeight: number }} box
 * @returns {boolean}
 */
export function shouldStickToBottom({ scrollTop, scrollHeight, clientHeight }) {
  return scrollHeight - scrollTop - clientHeight < STICK_PX;
}

/**
 * Whether the view scrolls to the bottom after an update (#176): only when the reader was near the
 * bottom and the last row is new (a row key not drawn before) or the thinking row just appeared. A
 * change higher up (an entry inserted at its earlier time, a card settled, a replaced snapshot) never
 * scrolls, so the reader keeps the place.
 * @param {{ drawn: readonly string[], rows: readonly { key: string }[], nearBottom: boolean,
 *   thinkingAppeared: boolean }} update - `drawn`: the row keys drawn before the update
 * @returns {boolean}
 */
export function shouldScrollAfter({ drawn, rows, nearBottom, thinkingAppeared }) {
  if (!nearBottom) return false;
  if (thinkingAppeared) return true;
  const last = rows.at(-1)?.key;
  return last !== undefined && !drawn.includes(last);
}

/** @typedef {import("../../core/state.js").Approval} Approval */
/** @typedef {import("../../core/state.js").PendingTurn} PendingTurn */
/** One row of the chat column: a message, an approval card, a board question card or the Plan card.
 * @typedef {{ type: "entry", key: string, entry: MessageEntry }
 *   | { type: "card", key: string, approval: Approval }
 *   | { type: "board", key: string, taskId: string }
 *   | { type: "todo", key: string, todos: readonly Todo[] }} ChatRow */

/** Prefix of a card row's key; message keys never start with it (they are `u:` or `e:`). */
export const CARD_KEY_PREFIX = "card:";
/** A board question card's row key, `b:<taskId>`; no message key equals it.
 * @param {string} taskId @returns {string} */
export const boardKey = (taskId) => `b:${taskId}`;
/** The Plan card's row key: it has no colon, so no message or card key equals it. */
export const TODO_KEY = "todo";

/** The rows of one chat entry: a message; every approval of its card (`id` and `boot`, in arrival
 * order: a settled one, then the screen that replaced it), or, when this page has none of them (a
 * reload, #176), the answer note of an answered card as a banner; its board question card; the
 * Plan card with the entry's list. An entry with a note wins over an unsettled approval: that card
 * is answered or ended (a server restart), so it is never drawn open.
 * @param {ChatEntry} entry @param {readonly Approval[]} approvals @returns {ChatRow[]} */
function entryRows(entry, approvals) {
  if (entry.kind === "card") {
    const cards = approvals
      .filter((a) => a.id === entry.id && a.boot === (entry.boot ?? "") && (Boolean(a.settled) || !entry.note)) // prettier-ignore
      .map((approval) => ({ type: /** @type {const} */ ("card"), key: CARD_KEY_PREFIX + approval.key, approval })); // prettier-ignore
    if (cards.length || !entry.note) return cards;
    return [{ type: "entry", key: chatKey(entry), entry: { kind: "banner", text: entry.note } }];
  }
  if (entry.kind === "board") {
    return entry.taskId ? [{ type: "board", key: boardKey(entry.taskId), taskId: entry.taskId }] : []; // prettier-ignore
  }
  if (entry.kind === "plan") return [{ type: "todo", key: TODO_KEY, todos: entry.todos ?? [] }];
  // an owner turn of pictures only, on a page that did not type it (its pictures stay there)
  if (entry.kind === "user" && !entry.text && !entry.images?.length) return [];
  return [{ type: "entry", key: chatKey(entry), entry }];
}

/**
 * The rows the chat column renders: every chat entry in its place (the chat is in chat order,
 * chat-entries.js addEntry), then the turns typed here that are still pending, at the bottom.
 * @param {readonly ChatEntry[]} chat @param {readonly Approval[]} approvals
 * @param {readonly PendingTurn[]} [pending]
 * @returns {ChatRow[]}
 */
export function chatRows(chat, approvals, pending = []) {
  return [
    ...chat.flatMap((entry) => entryRows(entry, approvals)),
    ...pending.map((t) => ({
      type: /** @type {const} */ ("entry"),
      key: `u:${t.cid}`,
      entry: { kind: /** @type {const} */ ("user"), text: t.text, cid: t.cid, ...(t.images ? { images: t.images } : {}) }, // prettier-ignore
    })),
  ];
}

/** @typedef {import("../../../../lib/types.js").Todo} Todo */

/**
 * The list the Plan card shows: the newest non-empty list; an empty list keeps the one shown.
 * @param {readonly Todo[]} shown @param {readonly Todo[]} todos @returns {readonly Todo[]}
 */
export function planTodos(shown, todos) {
  return todos.length ? todos : shown;
}

/**
 * What the head of an agent entry shows: the agent (`who`, "main" when absent, its
 * display label and its avatar initial.
 * @param {MessageEntry} entry
 * @returns {{ agent: string, label: string, initial: string }}
 */
export function agentHead(entry) {
  const agent = entry.who ?? "main";
  return { agent, label: agentLabel(agent), initial: agentInitial(agent) };
}
