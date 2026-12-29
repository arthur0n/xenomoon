// Pasted-image rules for the React composer, DOM-free: which clipboard items count,
// when an image is kept or re-encoded and at what size, and the attachment list's operations;
// what a dropped file is taken as (the file rules themselves: ui/lib/dropped-files.js).
import { isPdfName, isTextName } from "../../../../lib/dropped-files.js";

/** @typedef {{ media_type: string, data: string, dataUrl: string }} Attachment */
/** @typedef {{ kind: string, type: string, getAsFile: () => File | null }} ClipboardItemLike */

/** Largest file kept as pasted, in bytes (4 * 1024 * 1024). */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/** Longest side kept as pasted, in px; also the target of a re-encode. */
export const MAX_IMAGE_SIDE = 2000;
/** JPEG quality of a re-encode. */
export const JPEG_QUALITY = 0.85;

/**
 * The image files of a paste, in order: kind "file", type "image/…", and a
 * file the browser actually hands over. An empty list means the paste is left to the browser.
 * @param {Iterable<ClipboardItemLike> | ArrayLike<ClipboardItemLike>} items
 * @returns {File[]}
 */
export function pastedImageFiles(items) {
  return Array.from(items).flatMap((item) => {
    if (item.kind !== "file" || !item.type.startsWith("image/")) return [];
    const file = item.getAsFile();
    return file ? [file] : [];
  });
}

/** Image types the agent does not take as they are: always re-encoded as JPEG. */
export const CONVERTED_TYPES = Object.freeze(["image/bmp", "image/svg+xml"]);

/**
 * Keep the image as read, or re-encode it as JPEG (drawn on white: JPEG has no transparency).
 * Scale is min(1, 2000 / longer side), so a file over 4 MB but at most 2000 px, or a BMP or SVG,
 * is re-encoded at its own size.
 * @param {{ size: number, type?: string, width: number, height: number }} image - the file's
 *   size and type, the decoded image's pixels
 * @returns {{ keep: true } | { keep: false, width: number, height: number, type: "image/jpeg", quality: number }}
 */
export function resizePlan({ size, type = "", width, height }) {
  const side = Math.max(width, height);
  const convert = CONVERTED_TYPES.includes(type);
  if (!convert && size <= MAX_IMAGE_BYTES && side <= MAX_IMAGE_SIDE) return { keep: true };
  const scale = Math.min(1, MAX_IMAGE_SIDE / side);
  return {
    keep: false,
    width: Math.round(width * scale),
    height: Math.round(height * scale),
    type: "image/jpeg",
    quality: JPEG_QUALITY,
  };
}

/** The base64 part of a data URL: everything after the first comma.
 * @param {string} dataUrl @returns {string} */
export const dataOf = (dataUrl) => dataUrl.slice(dataUrl.indexOf(",") + 1);

/** @param {string} mediaType @param {string} dataUrl @returns {Attachment} */
export const attachmentOf = (mediaType, dataUrl) => ({
  media_type: mediaType,
  data: dataOf(dataUrl),
  dataUrl,
});

/** Append in order. @param {readonly Attachment[]} list
 * @param {readonly Attachment[]} added @returns {Attachment[]} */
export const addAttachments = (list, added) => [...list, ...added];

/** Remove the one at `index`; the others keep their reference.
 * @param {readonly Attachment[]} list @param {number} index @returns {Attachment[]} */
export const removeAttachment = (list, index) => list.filter((_, i) => i !== index);

/** The chat turn's images. @param {readonly Attachment[]} list
 * @returns {string[]} */
export const chatImages = (list) => list.map((a) => a.dataUrl);

/** The `user_input` message's images. @param {readonly Attachment[]} list
 * @returns {{ media_type: string, data: string }[]} */
export const imagesPayload = (list) => list.map(({ media_type, data }) => ({ media_type, data }));

/** A dropped file read on the page: the rules' facts plus what is sent (dropped-files.js).
 * @typedef {import("../../../../lib/dropped-files.js").FileFacts & { content: string }} SentFile */

/** The `user_input` message's files: name, kind and content only.
 * @param {readonly SentFile[]} list @returns {import("../../../../lib/dropped-files.js").DroppedFile[]} */
export const filesPayload = (list) =>
  list.map(({ name, kind, content }) => ({ name, kind, content }));

/** What a dropped file is taken as, by its type and name: an image (the paste way), a PDF, a
 * text file, or null (refused). @param {{ name: string, type: string }} file
 * @returns {"image" | "pdf" | "text" | null} */
export function dropKind({ name, type }) {
  if (type.startsWith("image/")) return "image";
  if (type === "application/pdf" || isPdfName(name)) return "pdf";
  return isTextName(name) ? "text" : null;
}
