// Page count and lock of a PDF, read with no package: the page tree's root (/Type /Pages with no
// /Parent) gives /Count; /Encrypt anywhere outside a compressed stream means locked. Object
// streams (/Type /ObjStm, FlateDecode) are inflated first, because the page tree can sit inside
// one. The parsing is shared; the inflating is not (ui/lib may import neither): the page inflates
// with DecompressionStream (pdfFacts), the server with node:zlib (pdfFactsSync, so it stays
// synchronous); both walk the same steps (inflateSteps). Every inflate has an output bound, the
// first failed one stops the file's reading, and the dictionary scan has a work budget. A count
// that cannot be found is null; the caller then keeps the byte limits only.

/** @typedef {{ pages: number | null, locked: boolean }} PdfFacts */

/** @param {Uint8Array} bytes @returns {string} - one char per byte */
const latin1 = (bytes) => new TextDecoder("latin1").decode(bytes);

/** The scan's work budget: dictionaries nested deeper than this, or more dictionaries than
 * MAX_DICTIONARIES in one text, make the page count "not found". */
export const MAX_DICT_DEPTH = 32;
export const MAX_DICTIONARIES = 100000;

/** Each dictionary's text, innermost first closed first; a `<<` with no `>>` is dropped. Null when
 * the text passes the work budget (MAX_DICT_DEPTH, MAX_DICTIONARIES).
 * @param {string} text @returns {string[] | null} */
function dictionaries(text) {
  /** @type {number[]} */
  const open = [];
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < text.length - 1; i++) {
    const c = text.charCodeAt(i);
    if (c !== 60 && c !== 62) continue; // "<" or ">"
    if (c !== text.charCodeAt(i + 1)) continue;
    if (c === 60) {
      if (open.length >= MAX_DICT_DEPTH) return null;
      open.push(i);
      i++;
    } else if (open.length) {
      if (out.length >= MAX_DICTIONARIES) return null;
      const start = /** @type {number} */ (open.pop());
      out.push(text.slice(start, i + 2));
      i++;
    }
  }
  return out;
}

/** The largest /Count of a page-tree root in the text, null when there is none, undefined when
 * the text passes the scan's work budget. @param {string} text @returns {number | null | undefined} */
function rootCount(text) {
  const dicts = dictionaries(text);
  if (!dicts) return undefined;
  /** @type {number | null} */
  let best = null;
  for (const d of dicts) {
    if (!/\/Type\s*\/Pages(?![A-Za-z])/.test(d) || /\/Parent(?![A-Za-z])/.test(d)) continue;
    const m = /\/Count\s+(\d+)/.exec(d);
    if (m) best = Math.max(best ?? 0, Number(m[1]));
  }
  return best;
}

/** The raw (still compressed) data of every FlateDecode object stream of a PDF.
 * @param {Uint8Array} bytes @returns {Uint8Array[]} */
export function pdfObjectStreams(bytes) {
  const text = latin1(bytes);
  /** @type {Uint8Array[]} */
  const out = [];
  const re = /stream(\r\n|\n|\r)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const head = text.slice(Math.max(0, m.index - 400), m.index);
    const dictStart = head.lastIndexOf("<<");
    const dict = dictStart < 0 ? "" : head.slice(dictStart);
    const start = m.index + m[0].length;
    const end = text.indexOf("endstream", start);
    if (end < 0) break;
    re.lastIndex = end + "endstream".length;
    if (!/\/Type\s*\/ObjStm/.test(dict) || !/\/FlateDecode/.test(dict)) continue;
    let stop = end;
    if (text[stop - 1] === "\n") stop--;
    if (text[stop - 1] === "\r") stop--;
    out.push(bytes.subarray(start, stop));
  }
  return out;
}

/** The facts of a PDF, given its object streams already inflated (`null`: the inflating stopped,
 * so the page count is not found). A text past the scan's work budget also gives pages null.
 * @param {Uint8Array} bytes @param {readonly Uint8Array[] | null} inflated
 * @returns {PdfFacts} */
export function factsOfPdf(bytes, inflated) {
  const text = latin1(bytes);
  const locked = /\/Encrypt(?![A-Za-z])/.test(text);
  if (!inflated) return { pages: null, locked };
  /** @type {number | null} */
  let pages = null;
  for (const t of [text, ...inflated.map(latin1)]) {
    const count = rootCount(t);
    if (count === undefined) return { pages: null, locked };
    if (count !== null) pages = Math.max(pages ?? 0, count);
  }
  return { pages, locked };
}

/** The most bytes one object stream may inflate to; a stream over it is skipped. */
export const MAX_STREAM_INFLATED = 4 * 1024 * 1024;
/** The most bytes all object streams of one PDF may inflate to; past it the rest are skipped
 * (the page count may then be not found: the byte limits alone apply). */
export const MAX_FILE_INFLATED = 16 * 1024 * 1024;

/** The output bound of the next stream, or 0 when the file's total is spent.
 * @param {number} used @returns {number} */
export const inflateBound = (used) => Math.min(MAX_STREAM_INFLATED, MAX_FILE_INFLATED - used);

/** The inflate steps of one PDF, shared by the page and the server: each object stream in turn
 * with its bound; the caller sends back the inflated bytes, or null when the inflate failed (past
 * its bound, or not zlib). The first failure ends the steps: the file's other streams are never
 * read, and the result is null (page count not found); otherwise the inflated streams.
 * @param {Uint8Array} bytes
 * @returns {Generator<{ data: Uint8Array, max: number }, Uint8Array[] | null, Uint8Array | null>} */
function* inflateSteps(bytes) {
  /** @type {Uint8Array[]} */
  const out = [];
  let used = 0;
  for (const data of pdfObjectStreams(bytes)) {
    const max = inflateBound(used);
    if (max <= 0) break;
    const d = yield { data, max };
    if (!d) return null;
    out.push(d);
    used += d.length;
  }
  return out;
}

/** Read a PDF's page count and lock, inflating its object streams one by one with `inflate`
 * (DecompressionStream on the page), each bounded; the first that rejects stops the reading.
 * @param {Uint8Array} bytes @param {(data: Uint8Array, max: number) => Promise<Uint8Array>} inflate
 * @returns {Promise<PdfFacts>} */
export async function pdfFacts(bytes, inflate) {
  const steps = inflateSteps(bytes);
  let r = steps.next(null);
  while (!r.done) r = steps.next(await inflate(r.value.data, r.value.max).catch(() => null));
  return factsOfPdf(bytes, r.value);
}

/** The same, synchronous (node:zlib on the server); the first `inflate` that throws stops it.
 * @param {Uint8Array} bytes @param {(data: Uint8Array, max: number) => Uint8Array} inflate
 * @returns {PdfFacts} */
export function pdfFactsSync(bytes, inflate) {
  const steps = inflateSteps(bytes);
  let r = steps.next(null);
  while (!r.done) {
    /** @type {Uint8Array | null} */
    let d = null;
    try {
      d = inflate(r.value.data, r.value.max);
    } catch {
      // past its bound, or not zlib: the steps stop
    }
    r = steps.next(d);
  }
  return factsOfPdf(bytes, r.value);
}
