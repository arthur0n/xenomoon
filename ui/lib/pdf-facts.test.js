// Tests for a PDF's page count and lock (pdf-facts.js), on tiny PDFs built here: a plain one, one
// whose page tree sits in a compressed object stream, a locked one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync, inflateSync } from "node:zlib";
import {
  MAX_DICTIONARIES,
  MAX_DICT_DEPTH,
  factsOfPdf,
  pdfFacts,
  pdfFactsSync,
  pdfObjectStreams,
} from "./pdf-facts.js";

/** The page's way: the built-in DecompressionStream. @param {Uint8Array} data */
const inflateStream = async (data) =>
  new Uint8Array(
    await new Response(
      new Blob([/** @type {BlobPart} */ (data)]).stream().pipeThrough(new DecompressionStream("deflate")), // prettier-ignore
    ).arrayBuffer(),
  );

/** @param {string} s */
const bytes = (s) => new Uint8Array(Buffer.from(s, "latin1"));

// A two-level page tree: the root counts 3, a child node counts 2 (it has a /Parent).
const PLAIN = bytes(
  "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 3 >>\nendobj\n" +
    "3 0 obj\n<< /Type /Pages /Parent 2 0 R /Kids [5 0 R 6 0 R] /Count 2 >>\nendobj\n" +
    "4 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << >> >> >>\nendobj\n" +
    "trailer\n<< /Root 1 0 R /Size 7 >>\n%%EOF\n",
);

/** A PDF 1.5 file whose page tree is only inside a FlateDecode object stream.
 * @param {number} count @param {string} [eol] - the end of line before `endstream` */
function objectStreamPdf(count, eol = "\r\n") {
  const inner = deflateSync(Buffer.from(`1 0 2 40 << /Type /Catalog /Pages 2 0 R >> << /Type /Pages /Kids [] /Count ${count} >>`)); // prettier-ignore
  return new Uint8Array(
    Buffer.concat([
      Buffer.from(`%PDF-1.5\n7 0 obj\n<< /Type /ObjStm /N 2 /First 8 /Filter /FlateDecode /Length ${inner.length} >>\nstream\r\n`), // prettier-ignore
      inner,
      Buffer.from(`${eol}endstream\nendobj\n8 0 obj\n<< /Type /XRef /Root 1 0 R /Size 9 >>\nstream\nxx\nendstream\nendobj\n`), // prettier-ignore
    ]),
  );
}

void test("a plain PDF: the root's /Count, not a child node's; not locked", async () => {
  assert.deepEqual(await pdfFacts(PLAIN, inflateStream), { pages: 3, locked: false });
  assert.deepEqual(factsOfPdf(PLAIN, []), { pages: 3, locked: false });
});

void test("an object-stream PDF: the count is read after inflating, page way and server way alike", async () => {
  const pdf = objectStreamPdf(42);
  assert.equal(factsOfPdf(pdf, []).pages, null, "not in the open");
  assert.deepEqual(await pdfFacts(pdf, inflateStream), { pages: 42, locked: false });
  const streams = pdfObjectStreams(pdf);
  assert.equal(streams.length, 1, "only the object stream, not the xref stream");
  assert.deepEqual(factsOfPdf(pdf, streams.map((s) => inflateSync(s))), { pages: 42, locked: false }); // prettier-ignore
  assert.equal((await pdfFacts(objectStreamPdf(9, "\n"), inflateStream)).pages, 9, "LF end of line"); // prettier-ignore
});

void test("a locked PDF: /Encrypt in the trailer", async () => {
  const locked = bytes("%PDF-1.4\n<< /Type /Pages /Count 1 >>\ntrailer\n<< /Root 1 0 R /Encrypt 9 0 R >>\n"); // prettier-ignore
  assert.deepEqual(await pdfFacts(locked, inflateStream), { pages: 1, locked: true });
  assert.equal(factsOfPdf(bytes("%PDF-1.4\n<< /EncryptMetadata false >>"), []).locked, false);
});

void test("no page tree, or a stream that does not inflate: pages null, no throw", async () => {
  const broken = bytes("%PDF-1.5\n<< /Type /ObjStm /Filter /FlateDecode >>\nstream\nnot zlib\nendstream\n"); // prettier-ignore
  assert.deepEqual(await pdfFacts(broken, inflateStream), { pages: null, locked: false });
});

void test("the first inflate that fails stops the file: one failed call, page count not found (page and server)", async () => {
  const stream = "<< /Type /ObjStm /Filter /FlateDecode >>\nstream\nzz\nendstream\n";
  const many = bytes(`%PDF-1.5\n<< /Type /Pages /Count 3 >>\n${stream.repeat(5)}`);
  let calls = 0;
  const failing = async () => {
    calls++;
    throw new Error("past its bound");
  };
  assert.deepEqual(await pdfFacts(many, failing), { pages: null, locked: false });
  assert.equal(calls, 1);
  calls = 0;
  const failingSync = () => {
    calls++;
    throw new Error("past its bound");
  };
  assert.deepEqual(pdfFactsSync(many, failingSync), { pages: null, locked: false });
  assert.equal(calls, 1);
});

void test("the dictionary scan has a work budget: too deep or too many gives page count not found", () => {
  const deep = `%PDF-1.4\n${"<< ".repeat(MAX_DICT_DEPTH + 1)}/Type /Pages /Count 5${" >>".repeat(MAX_DICT_DEPTH + 1)}`; // prettier-ignore
  assert.equal(factsOfPdf(bytes(deep), []).pages, null);
  const atDepth = `%PDF-1.4\n${"<< ".repeat(MAX_DICT_DEPTH)}/Type /Pages /Count 5${" >>".repeat(MAX_DICT_DEPTH)}`; // prettier-ignore
  assert.equal(factsOfPdf(bytes(atDepth), []).pages, 5, "at the depth cap it is still read");
  const many = `%PDF-1.4\n${"<<>>".repeat(MAX_DICTIONARIES)}<< /Type /Pages /Count 5 >>`;
  assert.equal(factsOfPdf(bytes(many), []).pages, null);
});
