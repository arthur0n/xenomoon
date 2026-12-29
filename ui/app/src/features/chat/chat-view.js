// The chat screen's pure decisions, kept apart from React and the DOM so node --test covers them:
// a stable key per chat entry, where approval cards and the Plan card sit, whether an update scrolls
// the view to the bottom, and the agent, label and initial an agent entry shows.
import { agentInitial, agentLabel } from "../../core/agents.js";
import { opensBoardCard } from "../../../../lib/board-card.js";
import { PASS_TOOL } from "../../../../lib/permission-buttons.js";

/** @typedef {import("../../core/state.js").ChatEntry} ChatEntry */
/** @typedef {import("../../../../lib/types.js").Task} Task */

/** How close to the bottom (px) still counts as "at the bottom". */
export const STICK_PX = 80;

/** What a message row draws: a chat entry, or a typed turn still pending (it has no place yet).
 * @typedef {Pick<ChatEntry, "kind" | "text" | "who" | "cid" | "images" | "files" | "paths">} MessageEntry */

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
 * Whether the view scrolls after an update (#176): only when the reader was near the bottom and the
 * last row is new (a row key not drawn before) or the thinking row just appeared. A change higher up
 * (an entry inserted at its earlier time, a card settled, a replaced snapshot) never scrolls, so the
 * reader keeps the place. `heldAtCard` (#287): the scrollTop where the view stopped at an open card;
 * a reader still within STICK_PX of it counts as at the bottom.
 * @param {{ drawn: readonly string[], rows: readonly { key: string }[], nearBottom: boolean,
 *   thinkingAppeared: boolean, scrollTop?: number, heldAtCard?: number | null }} update - `drawn`:
 *   the row keys drawn before the update
 * @returns {boolean}
 */
export function shouldScrollAfter({
  drawn,
  rows,
  nearBottom,
  thinkingAppeared,
  scrollTop = 0,
  heldAtCard = null,
}) {
  const atHold = heldAtCard !== null && Math.abs(scrollTop - heldAtCard) < STICK_PX;
  if (!nearBottom && !atHold) return false;
  if (thinkingAppeared) return true;
  const last = rows.at(-1)?.key;
  return last !== undefined && !drawn.includes(last);
}

/**
 * Where a scroll goes (#287): the bottom, or, with an open card to keep (`card`: its top and the
 * box's top on screen), only until the card's top is at the top of the box; never past the bottom
 * and never up. `held` is that place (null when it is the plain bottom).
 * @param {{ card: { top: number, boxTop: number } | null, scrollTop: number, scrollHeight: number,
 *   clientHeight: number }} view
 * @returns {{ top: number, held: number | null }}
 */
export function scrollTarget({ card, scrollTop, scrollHeight, clientHeight }) {
  const bottom = Math.max(0, scrollHeight - clientHeight);
  if (!card) return { top: bottom, held: null };
  const top = Math.min(bottom, Math.max(scrollTop, scrollTop + card.top - card.boxTop));
  return { top, held: top };
}

/**
 * What one update does to the view (#287): `top`, where it scrolls (null: no scroll), and `held`,
 * the hold after it. An update with no new row (the card turns sending or settles) keeps the hold,
 * so the next row still scrolls; a scroll sets the hold anew (null at the plain bottom).
 * @param {{ update: Parameters<typeof shouldScrollAfter>[0],
 *   card: { top: number, boxTop: number } | null, scrollHeight: number, clientHeight: number }} view
 * @returns {{ top: number | null, held: number | null }}
 */
export function nextScroll({ update, card, scrollHeight, clientHeight }) {
  if (!shouldScrollAfter(update)) return { top: null, held: update.heldAtCard ?? null };
  return scrollTarget({ card, scrollTop: update.scrollTop ?? 0, scrollHeight, clientHeight });
}

/** The hold after the reader scrolled to `scrollTop`: gone once more than STICK_PX away (#287).
 * @param {number | null} held @param {number} scrollTop @returns {number | null} */
export const holdAfterScroll = (held, scrollTop) =>
  held !== null && Math.abs(scrollTop - held) >= STICK_PX ? null : held;

/** The attribute that marks a card row's element (#287): an approval card's frame carries
 * `data-approval-key`, a board card `data-task-id`; null for any other row key.
 * @param {string} key @returns {{ attr: string, value: string } | null} */
export function cardMark(key) {
  if (key.startsWith(CARD_KEY_PREFIX)) return { attr: "data-approval-key", value: key.slice(CARD_KEY_PREFIX.length) }; // prettier-ignore
  if (key.startsWith("b:")) return { attr: "data-task-id", value: key.slice(2) };
  return null;
}

/** Is this row an open card for the owner (#287): a page card neither settled nor sending (a
 * refused one is open) of kind ask, form, design, or the pass card; a board card the chat shows.
 * @param {ChatRow} row @param {readonly Task[]} tasks @returns {boolean} */
function openCardRow(row, tasks) {
  if (row.type === "card") {
    const a = row.approval;
    if (a.settled || a.sending) return false;
    return a.kind !== "permission" || a.toolName === PASS_TOOL;
  }
  if (row.type !== "board") return false;
  const task = tasks.find((t) => t.id === row.taskId);
  return task !== undefined && opensBoardCard(task, tasks);
}

/**
 * The row key of the open card the view keeps in sight when text follows it (#287): the last open
 * card row with no owner turn after it (any owner entry, pictures only too, or a pending turn).
 * Null when there is none.
 * @param {{ chat: readonly ChatEntry[], approvals: readonly Approval[],
 *   pending: readonly PendingTurn[], tasks: readonly Task[] }} state
 * @returns {string | null}
 */
export function cardToKeep({ chat, approvals, pending, tasks }) {
  if (pending.length > 0) return null;
  /** @type {string | null} */
  let keep = null;
  for (const entry of chat) {
    if (entry.kind === "user") keep = null;
    for (const row of entryRows(entry, approvals)) if (openCardRow(row, tasks)) keep = row.key;
  }
  return keep;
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
  // an owner turn of pictures or files only, on a page that did not type it (they stay there)
  if (entry.kind === "user" && !entry.text && !entry.images?.length && !entry.files?.length) {
    return [];
  }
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
      entry: { kind: /** @type {const} */ ("user"), text: t.text, cid: t.cid, ...(t.images ? { images: t.images } : {}), ...(t.files ? { files: t.files } : {}) }, // prettier-ignore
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
