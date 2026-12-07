// The composer's DOM-free rules, as ui/client/features/chat/composer.js does them (no dictation;
// pasted-image rules in attachments.js): the send flow and its order, the send button's label and class,
// the send key, and the box's grown height.

import { chatImages, imagesPayload } from "./attachments.js";

/** @typedef {import("../../core/store.js").AppStore} AppStore */
/** @typedef {import("./attachments.js").Attachment} Attachment */

/** The tallest the input box grows, in px (composer.js:17). */
export const MAX_COMPOSER_HEIGHT = 120;

/** The thinking label `showThinking` sets (chat.js:41-43). */
export const THINKING_LABEL = "thinking…";

/** Send-button text: a message only queues while a foreground turn holds the session
 * (composer.js:24-28). @param {boolean} busy @returns {string} */
export const sendLabel = (busy) => (busy ? "Queue Message" : "Send");

/** Send-button classes: `btn primary`, plus `queued` while busy (composer.js:27, index.html:275).
 * @param {boolean} busy @returns {string} */
export const sendClass = (busy) => (busy ? "btn primary queued" : "btn primary");

/** Enter without Shift sends; nothing else is looked at (composer.js:142).
 * @param {{ key: string, shiftKey: boolean }} event @returns {boolean} */
export const isSendKey = (event) => event.key === "Enter" && !event.shiftKey;

/** The box's height after `height: auto` measured `scrollHeight` (composer.js:15-18).
 * @param {number} scrollHeight @returns {number} */
export const grownHeight = (scrollHeight) => Math.min(scrollHeight, MAX_COMPOSER_HEIGHT);

/**
 * Send what the box holds, in composer.js:106-122's order: the optimistic user turn, thinking on,
 * the `user_input` message, then busy + "running". Sends when the trimmed text is non-empty or
 * there is at least one attachment (composer.js:108); otherwise sends nothing. After a send (never a
 * refused one) `onSent` runs once, last: the composer stops a dictation hold that belongs to it.
 * @param {string} value - the textarea's value
 * @param {{ store: Pick<AppStore, "addUser" | "update">, send: (msg: object) => void,
 *   onSent?: () => void }} deps
 * @param {readonly Attachment[]} [attachments] - pasted images going out with this message
 * @returns {boolean} whether a message went out (the caller then clears the box and attachments)
 */
export function sendComposer(value, { store, send, onSent }, attachments = []) {
  const text = value.trim();
  if (!text && !attachments.length) return false;
  const cid = store.addUser(text, chatImages(attachments));
  store.update((s) => ({ ...s, thinking: { active: true, label: THINKING_LABEL } }));
  send({ type: "user_input", text, images: imagesPayload(attachments), cid });
  store.update((s) => ({ ...s, busy: true, session: { ...s.session, status: "running" } }));
  onSent?.();
  return true;
}
