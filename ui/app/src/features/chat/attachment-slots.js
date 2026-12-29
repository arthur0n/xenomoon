// The composer's pasted images as slots in paste order, each reading, ready or (briefly) failed.
// A result for a slot no longer in the list (removed, or cleared by a send) is ignored, so a late
// image never joins a later message; a send is refused while any slot is still reading.

/** @typedef {import("./attachments.js").Attachment} Attachment */
/** @typedef {import("./attachments.js").SentFile} SentFile */
/** @typedef {{ id: number, state: "reading" | "ready" | "failed", attachment?: Attachment,
 *   file?: SentFile }} Slot - a pasted or dropped image (`attachment`) or a dropped PDF or text
 *   file (`file`) */

/** Append one reading slot per id, in paste order. @param {readonly Slot[]} list
 * @param {readonly number[]} ids @returns {readonly Slot[]} */
export const addSlots = (list, ids) => [
  ...list,
  ...ids.map((id) => ({ id, state: /** @type {const} */ ("reading") })),
];

/** @param {readonly Slot[]} list @param {number} id @param {(s: Slot) => Slot | null} change
 * @returns {readonly Slot[]} the same list when `id` is not in it */
function changeSlot(list, id, change) {
  if (!list.some((s) => s.id === id)) return list;
  return list.flatMap((s) => {
    if (s.id !== id) return [s];
    const next = change(s);
    return next ? [next] : [];
  });
}

/** The image of slot `id` is read. @param {readonly Slot[]} list @param {number} id
 * @param {Attachment} attachment @returns {readonly Slot[]} */
export const resolveSlot = (list, id, attachment) =>
  changeSlot(list, id, (s) => ({ ...s, state: "ready", attachment }));

/** The dropped file of slot `id` is read and kept. @param {readonly Slot[]} list @param {number} id
 * @param {SentFile} file @returns {readonly Slot[]} */
export const resolveFileSlot = (list, id, file) =>
  changeSlot(list, id, (s) => ({ ...s, state: "ready", file }));

/** The ready dropped files, in drop order. @param {readonly Slot[]} list @returns {SentFile[]} */
export const readyFiles = (list) =>
  list.flatMap((s) => (s.state === "ready" && s.file ? [s.file] : []));

/** Slot `id` failed to read or decode: it is dropped; the other images of its paste stay.
 * @param {readonly Slot[]} list @param {number} id @returns {readonly Slot[]} */
export const failSlot = (list, id) => changeSlot(list, id, () => null);

/** The user removed slot `id`. @param {readonly Slot[]} list @param {number} id
 * @returns {readonly Slot[]} */
export const removeSlot = (list, id) => changeSlot(list, id, () => null);

/** The ready attachments, in paste order. @param {readonly Slot[]} list @returns {Attachment[]} */
export const readyAttachments = (list) =>
  list.flatMap((s) => (s.state === "ready" && s.attachment ? [s.attachment] : []));

/** @param {readonly Slot[]} list @returns {boolean} */
export const hasReading = (list) => list.some((s) => s.state === "reading");

/** A send waits until every slot is read. @param {readonly Slot[]} list @returns {boolean} */
export const canSendNow = (list) => !hasReading(list);
