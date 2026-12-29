// Read one dropped PDF or text file into what the rules look at and what is sent: its real bytes,
// its text (text file) or base64 (PDF), a PDF's pages and lock (pdf-facts.js, inflated with the
// browser's DecompressionStream). The rules themselves are ui/lib/dropped-files.js; this file only
// reads. Rejects on a read failure.
import { PDF_TOTAL_BYTES, startsAsPdf, textOfBytes } from "../../../../lib/dropped-files.js";
import { pdfFacts } from "../../../../lib/pdf-facts.js";

/** @typedef {import("./attachments.js").SentFile} SentFile */

/** Inflate zlib data with the browser's DecompressionStream, reading at most `max` bytes: past
 * it the read stops and the promise rejects. @param {Uint8Array} data @param {number} max
 * @returns {Promise<Uint8Array>} */
export async function inflate(data, max) {
  const reader = new Blob([/** @type {BlobPart} */ (data)])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  /** @type {Uint8Array[]} */
  const parts = [];
  let size = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    size += r.value.length;
    if (size > max) {
      await reader.cancel();
      throw new Error("inflated past its bound");
    }
    parts.push(r.value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Base64 of bytes, in chunks (a spread of 10 MB would overflow the call stack).
 * @param {Uint8Array} bytes @returns {string} */
export function base64Of(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** @param {Blob & { name: string }} file @param {"pdf" | "text"} kind @returns {Promise<SentFile>} */
export async function readDropped(file, kind) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (kind === "text") {
    const text = textOfBytes(bytes);
    return { name: file.name, kind, bytes: bytes.length, binary: text === null, content: text ?? "" }; // prettier-ignore
  }
  if (!startsAsPdf(bytes)) return { name: file.name, kind, bytes: bytes.length, binary: true, content: "" }; // prettier-ignore
  // Over the byte limit alone: refused by its size, never parsed.
  if (bytes.length > PDF_TOTAL_BYTES) return { name: file.name, kind, bytes: bytes.length, pages: null, content: "" }; // prettier-ignore
  const { pages, locked } = await pdfFacts(bytes, inflate);
  return { name: file.name, kind, bytes: bytes.length, pages, locked, content: base64Of(bytes) };
}
