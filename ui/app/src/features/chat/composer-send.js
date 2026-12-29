// The composer's DOM-free rules (no dictation;
// pasted-image rules in attachments.js): the send flow and its order, the send button's label and class,
// the send key, and the box's grown height.

import { chatImages, filesPayload, imagesPayload } from "./attachments.js";

/** @typedef {import("../../core/store.js").AppStore} AppStore */
/** @typedef {import("./attachments.js").Attachment} Attachment */
/** @typedef {import("./attachments.js").SentFile} SentFile */

/** The tallest the input box grows, in px. */
export const MAX_COMPOSER_HEIGHT = 120;

/** The thinking label `showThinking` sets. */
export const THINKING_LABEL = "thinking…";

/** Send-button text: always Send (#304), also while a foreground turn holds the session and the
 * message only queues; the gray `queued` class shows that. @param {boolean} _busy @returns {string} */
export const sendLabel = (_busy) => "Send";

/** Send-button classes: `btn primary`, plus `queued` while busy.
 * @param {boolean} busy @returns {string} */
export const sendClass = (busy) => (busy ? "btn primary queued" : "btn primary");

/** Enter without Shift sends; nothing else is looked at.
 * @param {{ key: string, shiftKey: boolean }} event @returns {boolean} */
export const isSendKey = (event) => event.key === "Enter" && !event.shiftKey;

/** The box's height after `height: auto` measured `scrollHeight`.
 * @param {number} scrollHeight @returns {number} */
export const grownHeight = (scrollHeight) => Math.min(scrollHeight, MAX_COMPOSER_HEIGHT);

/**
 * Send what the box holds, in this order: the optimistic user turn, thinking on,
 * the `user_input` message, then busy + "running". Sends when the trimmed text is non-empty or
 * there is at least one attachment; otherwise sends nothing. After a send (never a
 * refused one) `onSent` runs once, last: the composer stops a dictation hold that belongs to it.
 * A box that is still exactly the page's own text (`pageText`: a quick chip's or another feature's
 * fill, composer-text.js pageTextAfter) goes out with `built: true` (#319): the server does not keep
 * it as the owner's typed words. Once the owner edits it, no mark.
 * @param {string} value - the textarea's value
 * @param {{ store: Pick<AppStore, "addUser" | "update">, send: (msg: object) => void,
 *   onSent?: () => void, pageText?: string | null }} deps
 * @param {readonly Attachment[]} [attachments] - pasted images going out with this message
 * @param {readonly SentFile[]} [files] - dropped PDF and text files going out with it; the chat
 *   turn shows their names
 * @returns {boolean} whether a message went out (the caller then clears the box and attachments)
 */
export function sendComposer(
  value,
  { store, send, onSent, pageText },
  attachments = [],
  files = [],
) {
  const text = value.trim();
  if (!text && !attachments.length && !files.length) return false;
  const built = text !== "" && value === pageText ? { built: true } : {};
  const cid = store.addUser(
    text,
    chatImages(attachments),
    files.map((f) => f.name),
  );
  store.update((s) => ({ ...s, thinking: { active: true, label: THINKING_LABEL } }));
  const sent = files.length ? { files: filesPayload(files) } : {};
  send({ type: "user_input", text, images: imagesPayload(attachments), ...sent, cid, ...built });
  store.update((s) => ({ ...s, busy: true, session: { ...s.session, status: "running" } }));
  onSent?.();
  return true;
}
