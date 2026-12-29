// User-input plumbing shared by the session: build the SDK user turn from the
// browser's user_input message (pasted images ride along as base64 image
// blocks, dropped files as document blocks), and redact image base64 and file
// content back out of the ndjson session log.
// Decision: a dropped file goes to the agent inside the chat message; no separate copy is written;
// the saved chat keeps the content like the rest of the message.
import { inflateSync } from "node:zlib";
import {
  MAX_FILES,
  WHY,
  cleanName,
  quotedName,
  refusalLines,
  sortFiles,
  startsAsPdf,
  textBytes,
} from "../../lib/dropped-files.js";
import { pdfFactsSync } from "../../lib/pdf-facts.js";

/** @typedef {import("../../lib/types.js").ClientMsg} ClientMsg */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/dropped-files.js").DroppedFile} DroppedFile */
/** @typedef {import("../../lib/dropped-files.js").FileFacts} FileFacts */
/** @typedef {import("../../lib/dropped-files.js").Refusal} Refusal */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** @typedef {Extract<SDKUserMessage["message"]["content"], unknown[]>} Blocks */
/** @typedef {FileFacts & { content: string, unknown?: true }} CheckedFile - `unknown`: not a
 *   file of a kind the page sends (no name, kind or content) */

/** The page count and lock of a PDF, its object streams inflated with node:zlib one by one, each
 * bounded; the first that passes its bound or does not inflate stops the reading (pdf-facts.js).
 * @param {Uint8Array} bytes @returns {import("../../lib/pdf-facts.js").PdfFacts} */
const pdfFactsOf = (bytes) =>
  pdfFactsSync(bytes, (data, max) => inflateSync(data, { maxOutputLength: max }));

/** The decoded bytes of canonical base64 (what Buffer encodes back to the same text), else null.
 * @param {string} b64 @returns {Buffer | null} */
function decodeBase64(b64) {
  const buf = Buffer.from(b64, "base64");
  return buf.toString("base64") === b64 ? buf : null;
}

/** The facts of one sent file the rules can count without parsing: its real bytes, as the page
 * counted them (dropped-files.js). Untrusted fields are read only through typeof checks.
 * @param {unknown} raw @returns {CheckedFile & { pdf?: Buffer }} */
function factsOf(raw) {
  const f = /** @type {Record<string, unknown>} */ (raw !== null && typeof raw === "object" ? raw : {}); // prettier-ignore
  const name = cleanName(f.name);
  const content = typeof f.content === "string" ? f.content : null;
  if (content === null || (f.kind !== "text" && f.kind !== "pdf")) {
    return { name, kind: /** @type {"text"} */ ("text"), bytes: 0, binary: true, content: "", unknown: true }; // prettier-ignore
  }
  if (f.kind === "text") {
    return { name, kind: "text", bytes: textBytes(content), binary: content.includes("\0"), content }; // prettier-ignore
  }
  const buf = decodeBase64(content);
  if (!buf || !startsAsPdf(buf)) return { name, kind: "pdf", bytes: buf?.length ?? 0, binary: true, content: "" }; // prettier-ignore
  return { name, kind: "pdf", bytes: buf.length, pages: null, content, pdf: buf };
}

/** The files of a user_input message the rules keep, and the ones they refuse (the server checks
 * again what the page checked: the same rules, the same byte count; no room check here). The
 * byte limits are checked first; only a PDF they keep is parsed for its pages and lock.
 * @param {unknown} files @returns {{ kept: CheckedFile[], refused: Refusal[] }} */
export function checkFiles(files) {
  // Over the file count: the whole list is refused before any file is read.
  if (Array.isArray(files) && files.length > MAX_FILES) {
    return { kept: [], refused: [{ name: `${files.length} files`, why: WHY.count }] };
  }
  const all = (Array.isArray(files) ? files : []).map(factsOf);
  const bySize = sortFiles(all.filter((f) => !f.unknown));
  const parsed = bySize.kept.map(({ pdf, ...f }) => (pdf ? { ...f, ...pdfFactsOf(pdf) } : f));
  const sorted = sortFiles(parsed);
  const unknown = all.filter((f) => f.unknown).map((f) => ({ name: f.name, why: WHY.type }));
  return { kept: sorted.kept, refused: [...bySize.refused, ...sorted.refused, ...unknown] };
}

/** A kept file as a document block, titled with its name: a text file as plain text (a resume
 * keeps text blocks only, so it never comes back as message text), a PDF as base64.
 * Shapes: @anthropic-ai/sdk resources/messages/messages.d.ts DocumentBlockParam (:551),
 * PlainTextSource (:849), Base64PDFSource (:100).
 * @param {CheckedFile} f */
const documentBlock = (f) => ({
  type: "document",
  title: f.name,
  source:
    f.kind === "text"
      ? { type: "text", media_type: "text/plain", data: f.content }
      : { type: "base64", media_type: "application/pdf", data: f.content },
});

/** The page's banner line for files the server refused, or "" when none.
 * @param {readonly Refusal[]} refused @returns {string} */
export const refusedBanner = (refused) =>
  refused.length ? `Not sent to the agent: ${refusalLines(refused).join("; ")}` : "";

/** Build the SDK user turn for a user_input message. Pasted images become
 * base64 image blocks, then the kept files' document blocks, then the text; a text block goes
 * only when the owner typed text (the API rejects an empty one), except on a turn with nothing
 * else. Each refused file is one line to the agent, naming it.
 * @param {Extract<ClientMsg, { type: "user_input" }>} msg
 * @returns {{ turn: SDKUserMessage, refused: Refusal[] }} */
export function userInput(msg) {
  const images = msg.images ?? [];
  const { kept, refused } = checkFiles(msg.files);
  const note = refused.map((r) => `File not attached: ${quotedName(r.name)} (${r.why}).`).join("\n"); // prettier-ignore
  const typed = msg.text ? [{ type: "text", text: msg.text }] : [];
  const lines = note ? [{ type: "text", text: note }] : [];
  const empty = !images.length && !kept.length && !note;
  const content = /** @type {Blocks} */ ([
    ...images.map((img) => ({
      type: "image",
      source: { type: "base64", media_type: img.media_type, data: img.data },
    })),
    ...kept.map(documentBlock),
    ...(empty ? [{ type: "text", text: msg.text }] : typed),
    ...lines,
  ]);
  return {
    turn: { type: "user", parent_tool_use_id: null, message: { role: "user", content } },
    refused,
  };
}

/** Redact pasted-image base64 and dropped-file content from a logged user_input message — keep
 * sizes only. @param {OutMsg} obj @returns {OutMsg} */
export function redactImages(obj) {
  if (obj.type !== "user_input") return obj;
  if (!Array.isArray(obj.images) && !("files" in obj)) return obj;
  const out = { ...obj };
  if (Array.isArray(obj.images)) {
    const images = /** @type {Array<{ media_type: string, data: string }>} */ (obj.images);
    out.images = images.map((img) => ({ ...img, data: `[${img.data.length} base64 chars]` }));
  }
  // The original `files` never reaches the log: a list becomes its metadata, anything else a mark.
  if ("files" in obj) out.files = loggedFiles(obj.files);
  return out;
}

/** What the log keeps for a `files` value that is not a list. */
export const NOT_A_LIST = "[files: not a list]";

/** What the log keeps for a list over MAX_FILES. @param {number} n @returns {string} */
export const tooManyMark = (n) => `[files: ${n}, over ${MAX_FILES}]`;

/** @param {unknown} files */
function loggedFiles(files) {
  if (!Array.isArray(files)) return NOT_A_LIST;
  return files.length > MAX_FILES ? tooManyMark(files.length) : files.map(loggedFile);
}

/** A sent file as the log keeps it: name, kind and size, never the content.
 * @param {unknown} raw @returns {{ name: string, kind: string, bytes: number }} */
function loggedFile(raw) {
  const f = factsOf(raw);
  return { name: f.name, kind: f.unknown ? "unknown" : f.kind, bytes: f.bytes };
}
