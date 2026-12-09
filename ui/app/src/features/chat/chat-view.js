// The chat screen's pure decisions, kept apart from React and the DOM so node --test covers them:
// a stable key per chat entry, where approval cards and the Plan card sit, whether an update scrolls
// the view to the bottom, and the agent, label and initial an agent entry shows.
import { agentInitial, agentLabel } from "../../core/agents.js";

/** @typedef {import("../../core/state.js").ChatEntry} ChatEntry */

/** How close to the bottom (px) still counts as "at the bottom". */
export const STICK_PX = 80;

/**
 * A React key for one chat entry. A user turn with a `cid` is keyed by it (`u:<cid>`), so it keeps its
 * node wherever a history snapshot puts it; every other entry is keyed by kind and position
 * (`<kind>:<index>`). An array that only grows keeps every earlier key. A full history replacement
 * keeps the key of an entry with the same kind at the same position: React updates it in place.
 * @param {ChatEntry} entry @param {number} index @returns {string}
 */
export function chatKey(entry, index) {
  if (entry.kind === "user" && entry.cid) return `u:${entry.cid}`;
  return `${entry.kind}:${index}`;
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
 * True when `chat` starts with exactly the entry objects of `drawn` (same references, in order): the
 * list was extended, not replaced.
 * @param {readonly ChatEntry[]} drawn @param {readonly ChatEntry[]} chat @returns {boolean}
 */
export function extendsDrawn(drawn, chat) {
  if (chat.length < drawn.length) return false;
  return drawn.every((entry, i) => chat[i] === entry);
}

/**
 * Whether the view scrolls to the bottom after an update: a replaced list always,
 * an extended list only when the view was near the bottom before it, a thinking row that just
 * appeared always, and a changed Plan card always (the Plan card always scrolls).
 * A changed thinking label or a removed row does not scroll.
 * @param {{ drawn: readonly ChatEntry[], chat: readonly ChatEntry[], nearBottom: boolean,
 *   thinkingAppeared: boolean, todosChanged?: boolean }} update
 * @returns {boolean}
 */
export function shouldScrollAfter({ drawn, chat, nearBottom, thinkingAppeared, todosChanged }) {
  if (thinkingAppeared || todosChanged) return true;
  if (drawn === chat) return false;
  return nearBottom || !extendsDrawn(drawn, chat);
}

/** @typedef {import("../../core/state.js").Approval} Approval */
/** One row of the chat column: a chat entry, an approval card, a board question card or the Plan card.
 * @typedef {{ type: "entry", key: string, entry: ChatEntry }
 *   | { type: "card", key: string, approval: Approval }
 *   | { type: "board", key: string, taskId: string }
 *   | { type: "todo", key: string }} ChatRow */

/** Prefix of a card row's key; chat keys never start with it (they are `u:` or `<kind>:`). */
export const CARD_KEY_PREFIX = "card:";
/** A board question card's row key, `b:<taskId>`: the same key in the timeline and at the tail
 * (card-rules.js boardAskTail), so a card that moves into the timeline keeps its node. No chat kind is
 * "b", so no chat key equals it. @param {string} taskId @returns {string} */
export const boardKey = (taskId) => `b:${taskId}`;
/** The Plan card's row key: it has no colon, so no chat key (`u:`/`<kind>:`) or card key equals it. */
export const TODO_KEY = "todo";

/**
 * The rows the chat column renders: every chat entry (keyed by `chatKey`) with each approval placed
 * before the entry at index `at`, i.e. after the first `at` entries. Approvals with the same `at`
 * keep their order in `approvals`; an `at` past the end of the chat (a history snapshot shortened it)
 * places the card at the end, order kept. Card rows are keyed `card:<approval.key>`. With `todo`, one
 * Plan row (key `TODO_KEY`) sits after the first `todo.at` entries and after the cards with that `at`.
 * A "board" entry becomes a board card row (key `boardKey(taskId)`) in its place.
 * @param {readonly ChatEntry[]} chat @param {readonly Approval[]} approvals
 * @param {{ at: number }} [todo] - where the Plan card was placed (the chat length when it appeared)
 * @returns {ChatRow[]}
 */
export function chatRows(chat, approvals, todo) {
  /** @type {ChatRow[]} */
  const rows = [];
  /** @param {Approval} approval @returns {ChatRow} */
  const card = (approval) => ({ type: "card", key: CARD_KEY_PREFIX + approval.key, approval });
  /** @type {Map<number, Approval[]>} */
  const byAt = new Map();
  for (const approval of approvals) {
    const at = Math.min(Math.max(approval.at, 0), chat.length);
    const list = byAt.get(at);
    if (list) list.push(approval);
    else byAt.set(at, [approval]);
  }
  const todoAt = todo ? Math.min(Math.max(todo.at, 0), chat.length) : -1;
  /** @param {number} at - the cards (then the Plan card) that sit before entry `at` */
  const slot = (at) => {
    for (const approval of byAt.get(at) ?? []) rows.push(card(approval));
    if (at === todoAt) rows.push({ type: "todo", key: TODO_KEY });
  };
  chat.forEach((entry, i) => {
    slot(i);
    rows.push(
      entry.kind === "board" && entry.taskId
        ? { type: "board", key: boardKey(entry.taskId), taskId: entry.taskId }
        : { type: "entry", key: chatKey(entry, i), entry },
    );
  });
  slot(chat.length);
  return rows;
}

/** @typedef {import("../../../../lib/types.js").Todo} Todo */
/** The Plan card once shown: where it sits (chat entries before it) and the last non-empty list.
 * @typedef {{ at: number, todos: readonly Todo[] }} Plan */

/**
 * The Plan card after an update. The first non-empty list places it at the chat length; a later list
 * keeps its place, an empty list leaves it as it was. A chat shorter than its place
 * (a history snapshot) lowers the place to the chat length for good, so new entries land after the
 * card. Nothing changed returns `plan` itself (the caller's guarded set is then a no-op).
 * @param {Plan | null} plan @param {readonly Todo[]} todos @param {number} chatLength
 * @returns {Plan | null}
 */
export function nextPlan(plan, todos, chatLength) {
  const list = todos.length ? todos : plan?.todos;
  if (!list) return plan;
  const at = plan ? Math.min(plan.at, chatLength) : chatLength;
  if (plan?.at === at && plan.todos === list) return plan;
  return { at, todos: list };
}

/**
 * What the head of an agent entry shows: the agent (`who`, "main" when absent, its
 * display label and its avatar initial.
 * @param {ChatEntry} entry
 * @returns {{ agent: string, label: string, initial: string }}
 */
export function agentHead(entry) {
  const agent = entry.who ?? "main";
  return { agent, label: agentLabel(agent), initial: agentInitial(agent) };
}
