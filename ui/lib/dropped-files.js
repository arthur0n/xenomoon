// Rules for a file dropped on the chat box, shared by the page and the server so both count the
// same real bytes and refuse for the same reasons. A text file: a known name ending and UTF-8 with
// no zero byte. A PDF: starts with %PDF- and is not locked. Limits: text 200 KB a file and 300 KB
// together; PDFs 10 MB and 100 pages together (the provider takes at most 100 PDF pages a request).
// Decision: a dropped file goes to the agent inside the chat message; no separate copy is written;
// the saved chat keeps the content like the rest of the message.

/** @typedef {{ name: string, kind: "text" | "pdf", content: string }} DroppedFile - `content`: the
 *   text as text, a PDF as base64 */
/** @typedef {{ name: string, kind: "text" | "pdf", bytes: number, pages?: number | null,
 *   locked?: boolean, binary?: boolean }} FileFacts - what the rules look at; `pages` null = not found */
/** @typedef {{ name: string, why: string }} Refusal */

/** One text file's limit in bytes (200 KB). */
export const TEXT_FILE_BYTES = 200 * 1024;
/** All text files of one message together (300 KB). */
export const TEXT_TOTAL_BYTES = 300 * 1024;
/** All PDFs of one message together (10 MB). */
export const PDF_TOTAL_BYTES = 10 * 1024 * 1024;
/** The most dropped PDF and text files in one message. */
export const MAX_FILES = 20;
/** All PDF pages of one message together. */
export const PDF_TOTAL_PAGES = 100;
/** Room estimate: tokens per PDF page (up to 3,000 text + 1,568 image tokens, rounded up). */
export const TOKENS_PER_PDF_PAGE = 4600;
/** Room estimate: text bytes per token. */
export const TEXT_BYTES_PER_TOKEN = 3;
/** The room taken as left while the meter has no number yet. */
export const DEFAULT_ROOM_TOKENS = 200000;

/** Name endings taken as text. */
export const TEXT_ENDINGS = Object.freeze([
  ".txt", ".md", ".log", ".csv", ".tsv", ".json", ".jsonl", ".yml", ".yaml", ".toml", ".ini",
  ".xml", ".html", ".htm", ".css", ".scss", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".py",
  ".rb", ".go", ".rs", ".java", ".kt", ".swift", ".c", ".h", ".cpp", ".hpp", ".cs", ".php", ".sh",
  ".bash", ".zsh", ".sql", ".vue", ".svelte", ".lua", ".r", ".pl", ".diff", ".patch",
]); // prettier-ignore

/** The reasons, as shown to the owner. */
export const WHY = Object.freeze({
  type: "not a file the chat takes",
  binary: "not a text file",
  textFile: "over 200 KB",
  textTotal: "text files over 300 KB together",
  notPdf: "not a PDF",
  locked: "locked PDF",
  pdfBytes: "PDFs over 10 MB together",
  pdfPages: "PDFs over 100 pages together",
  room: "not enough room left in the chat",
  image: "the browser cannot open this image",
  count: "more than 20 files in one message",
});

/** @param {string} name @returns {boolean} */
export const isTextName = (name) => {
  const lower = name.toLowerCase();
  return TEXT_ENDINGS.some((end) => lower.endsWith(end));
};

/** @param {string} name @returns {boolean} */
export const isPdfName = (name) => name.toLowerCase().endsWith(".pdf");

/** The text of a file's bytes, or null when it holds a zero byte or is not valid UTF-8. A leading
 * byte-order mark is kept, so the text's UTF-8 length equals the file's bytes.
 * @param {Uint8Array} bytes @returns {string | null} */
export function textOfBytes(bytes) {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** UTF-8 byte length of a text. @param {string} text @returns {number} */
export const textBytes = (text) => new TextEncoder().encode(text).length;

/** Longest file name shown in a one-line text. */
export const NAME_CHARS = 120;

/** Control characters, line and paragraph separators, and bidi formatting controls. */
// eslint-disable-next-line no-control-regex -- removing control characters is the point
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;

/** A file name safe for one line of text and a document title: a string, with control characters
 * and line breaks removed, at most 120 characters; anything else is "file".
 * @param {unknown} name @returns {string} */
export function cleanName(name) {
  if (typeof name !== "string") return "file";
  const clean = name.replace(UNSAFE_CHARS, "").slice(0, NAME_CHARS);
  return clean || "file";
}

/** A file name for a line of text: clean (cleanName), `"` and `\` escaped, in quotes.
 * @param {unknown} name @returns {string} */
export const quotedName = (name) => `"${cleanName(name).replace(/["\\]/g, "\\$&")}"`;

/** @param {Uint8Array} bytes @returns {boolean} */
export const startsAsPdf = (bytes) =>
  bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";

/** The reason a file is refused on its own, or null. @param {FileFacts} f @returns {string | null} */
function ownFault(f) {
  if (f.kind === "text") {
    if (!isTextName(f.name)) return WHY.type;
    if (f.binary) return WHY.binary;
    return f.bytes > TEXT_FILE_BYTES ? WHY.textFile : null;
  }
  if (f.kind !== "pdf") return WHY.type;
  if (f.binary) return WHY.notPdf;
  return f.locked ? WHY.locked : null;
}

/** @typedef {{ textBytes: number, pdfBytes: number, pdfPages: number, tokens: number }} Totals */

/** The totals with one more file. @param {Totals} t @param {FileFacts} f @returns {Totals} */
export function withFile(t, f) {
  const text = f.kind === "text" ? f.bytes : 0;
  const next = {
    textBytes: t.textBytes + text,
    pdfBytes: t.pdfBytes + (f.kind === "text" ? 0 : f.bytes),
    pdfPages: t.pdfPages + (f.kind === "text" ? 0 : (f.pages ?? 0)),
  };
  const tokens = Math.ceil(next.textBytes / TEXT_BYTES_PER_TOKEN) + next.pdfPages * TOKENS_PER_PDF_PAGE; // prettier-ignore
  return { ...next, tokens };
}

/** @param {readonly FileFacts[]} files @returns {Totals} */
export const totalsOf = (files) =>
  files.reduce(withFile, { textBytes: 0, pdfBytes: 0, pdfPages: 0, tokens: 0 });

/** The reason a file is refused next to the files already kept (their totals), or null.
 * @param {Totals} kept @param {FileFacts} f @param {number} [room] - tokens left in
 *   the chat; leave out to skip the room check (the server does not know it)
 * @returns {string | null} */
export function faultOf(kept, f, room) {
  const own = ownFault(f);
  if (own) return own;
  const t = withFile(kept, f);
  if (t.textBytes > TEXT_TOTAL_BYTES) return WHY.textTotal;
  if (t.pdfBytes > PDF_TOTAL_BYTES) return WHY.pdfBytes;
  if (t.pdfPages > PDF_TOTAL_PAGES) return WHY.pdfPages;
  if (room !== undefined && t.tokens > room) return WHY.room;
  return null;
}

/** Sort files into kept and refused, in order: each is checked next to the ones kept before it
 * (running totals). @template {FileFacts} F
 * @param {readonly F[]} files @param {number} [room]
 * @returns {{ kept: F[], refused: Refusal[] }} */
export function sortFiles(files, room) {
  /** @type {F[]} */
  const kept = [];
  /** @type {Refusal[]} */
  const refused = [];
  let totals = totalsOf([]);
  for (const f of files) {
    const why = faultOf(totals, f, room);
    if (why) refused.push({ name: f.name, why });
    else {
      kept.push(f);
      totals = withFile(totals, f);
    }
  }
  return { kept, refused };
}

/** The room left in the chat, in tokens, from the meter's numbers; a meter with no number yet
 * gives 200,000. @param {number | null | undefined} used @param {number | null | undefined} size
 * @returns {number} */
export function roomLeft(used, size) {
  if (!size) return DEFAULT_ROOM_TOKENS;
  return Math.max(0, size - (used ?? 0));
}

/** "12 KB", "1.5 MB": a size for a chip or a log. @param {number} bytes @returns {string} */
export function sizeText(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** One line per refused file: `"name": why`. @param {readonly Refusal[]} refused
 * @returns {string[]} */
export const refusalLines = (refused) => refused.map((r) => `${quotedName(r.name)}: ${r.why}`);
