// The chat screen's pure decisions, kept apart from React and the DOM so node --test covers them:
// a stable key per chat entry, whether an update scrolls the view to the bottom (chat.js:94-139),
// and the agent, label and initial an agent entry shows (chat.js:49,86).
import { agentInitial, agentLabel } from "../../../../client/features/agents/agents.js";

/** @typedef {import("../../../../client/core/store.js").ChatEntry} ChatEntry */

/** How close to the bottom (px) still counts as "at the bottom" (chat.js:111). */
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
 * list was extended, not replaced (chat.js:94-97).
 * @param {readonly ChatEntry[]} drawn @param {readonly ChatEntry[]} chat @returns {boolean}
 */
export function extendsDrawn(drawn, chat) {
  if (chat.length < drawn.length) return false;
  return drawn.every((entry, i) => chat[i] === entry);
}

/**
 * Whether the view scrolls to the bottom after an update (chat.js:124,139): a replaced list always,
 * an extended list only when the view was near the bottom before it, and a thinking row that just
 * appeared always. A changed thinking label or a removed row does not scroll.
 * @param {{ drawn: readonly ChatEntry[], chat: readonly ChatEntry[], nearBottom: boolean,
 *   thinkingAppeared: boolean }} update
 * @returns {boolean}
 */
export function shouldScrollAfter({ drawn, chat, nearBottom, thinkingAppeared }) {
  if (thinkingAppeared) return true;
  if (drawn === chat) return false;
  return nearBottom || !extendsDrawn(drawn, chat);
}

/**
 * What the head of an agent entry shows: the agent (`who`, "main" when absent, chat.js:86), its
 * display label and its avatar initial (chat.js:49).
 * @param {ChatEntry} entry
 * @returns {{ agent: string, label: string, initial: string }}
 */
export function agentHead(entry) {
  const agent = entry.who ?? "main";
  return { agent, label: agentLabel(agent), initial: agentInitial(agent) };
}
