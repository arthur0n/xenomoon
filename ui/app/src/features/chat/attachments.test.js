// Tests for the pasted-image rules (attachments.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  JPEG_QUALITY,
  MAX_IMAGE_BYTES,
  addAttachments,
  attachmentOf,
  chatImages,
  dataOf,
  dropKind,
  filesPayload,
  imagesPayload,
  pastedImageFiles,
  removeAttachment,
  resizePlan,
} from "./attachments.js";
import { deflateSync } from "node:zlib";
import { drawOnWhite } from "./image-read.js";
import { inflate } from "./file-read.js";
import { sortDropped } from "./composer-files.js";
import { WHY } from "../../../../lib/dropped-files.js";

/** @param {string} kind @param {string} type @param {unknown} file */
const item = (kind, type, file) => ({
  kind,
  type,
  getAsFile: () => /** @type {File | null} */ (file),
});

void test("a paste yields only image files the browser hands over, in order", () => {
  const a = { name: "a" };
  const b = { name: "b" };
  const files = pastedImageFiles([
    item("string", "text/plain", null),
    item("file", "image/png", a),
    item("file", "application/pdf", { name: "pdf" }),
    item("file", "image/jpeg", null),
    item("file", "image/gif", b),
  ]);
  assert.equal(files.length, 2);
  assert.equal(files[0], a);
  assert.equal(files[1], b);
  assert.deepEqual(pastedImageFiles([item("string", "text/plain", null)]), []);
});

void test("exactly 4 MB and 2000 px is kept as pasted", () => {
  assert.deepEqual(resizePlan({ size: MAX_IMAGE_BYTES, width: 2000, height: 1500 }), {
    keep: true,
  });
  assert.deepEqual(resizePlan({ size: 10, width: 1500, height: 2000 }), { keep: true });
});

void test("4 MB + 1 byte at small pixels is re-encoded as JPEG at its own size", () => {
  assert.deepEqual(resizePlan({ size: MAX_IMAGE_BYTES + 1, width: 800, height: 600 }), {
    keep: false,
    width: 800,
    height: 600,
    type: "image/jpeg",
    quality: JPEG_QUALITY,
  });
  assert.equal(JPEG_QUALITY, 0.85);
});

void test("a long side over 2000 px scales to 2000, rounded; a 0x0 image does not divide by zero", () => {
  assert.deepEqual(resizePlan({ size: 10, width: 4000, height: 1000 }), {
    keep: false,
    width: 2000,
    height: 500,
    type: "image/jpeg",
    quality: 0.85,
  });
  const plan = resizePlan({ size: 10, width: 3001, height: 2999 });
  assert.ok(!plan.keep);
  assert.equal(plan.width, 2000);
  assert.equal(plan.height, 1999); // 2999 * 2000 / 3001 = 1998.67 → 1999
  assert.deepEqual(resizePlan({ size: 10, width: 0, height: 0 }), { keep: true });
  const big = resizePlan({ size: MAX_IMAGE_BYTES + 1, width: 0, height: 0 });
  assert.ok(!big.keep);
  assert.equal(big.width, 0);
  assert.equal(big.height, 0);
});

void test("dataOf keeps everything after the first comma only", () => {
  assert.equal(dataOf("data:image/png;base64,AB,C=,D"), "AB,C=,D");
  assert.deepEqual(attachmentOf("image/png", "data:image/png;base64,QQ=="), {
    media_type: "image/png",
    data: "QQ==",
    dataUrl: "data:image/png;base64,QQ==",
  });
});

void test("add appends in order; remove by index keeps the others' references", () => {
  const a = attachmentOf("image/png", "data:image/png;base64,A");
  const b = attachmentOf("image/png", "data:image/png;base64,B");
  const c = attachmentOf("image/jpeg", "data:image/jpeg;base64,C");
  const list = addAttachments([a], [b, c]);
  assert.deepEqual(list, [a, b, c]);
  const left = removeAttachment(list, 1);
  assert.equal(left.length, 2);
  assert.equal(left[0], a);
  assert.equal(left[1], c);
  assert.equal(list.length, 3);
});

void test("a BMP or SVG is always re-encoded as JPEG at its own size; a small PNG is kept", () => {
  for (const type of ["image/bmp", "image/svg+xml"]) {
    assert.deepEqual(resizePlan({ size: 10, type, width: 300, height: 200 }), {
      keep: false,
      width: 300,
      height: 200,
      type: "image/jpeg",
      quality: JPEG_QUALITY,
    });
  }
  assert.deepEqual(resizePlan({ size: 10, type: "image/png", width: 300, height: 200 }), {
    keep: true,
  });
});

void test("every JPEG is drawn on white first, so a clear pixel never turns black", () => {
  /** @type {string[]} */
  const calls = [];
  const ctx = {
    fillStyle: "",
    /** @param {number[]} a */
    fillRect: (...a) => {
      calls.push(`fill ${ctx.fillStyle} ${a.join(",")}`);
    },
    /** @param {unknown[]} a */
    drawImage: (...a) => {
      calls.push(`draw ${a.slice(1).join(",")}`);
    },
  };
  drawOnWhite(/** @type {never} */ (ctx), /** @type {never} */ ({}), { width: 4, height: 3 });
  assert.deepEqual(calls, ["fill #ffffff 0,0,4,3", "draw 0,0,4,3"]);
});

void test("a dropped file is taken as an image (by type), a PDF, a text file, or nothing", () => {
  assert.equal(dropKind({ name: "a.heic", type: "image/heic" }), "image");
  assert.equal(dropKind({ name: "a.bmp", type: "image/bmp" }), "image");
  assert.equal(dropKind({ name: "a.pdf", type: "" }), "pdf");
  assert.equal(dropKind({ name: "x", type: "application/pdf" }), "pdf");
  assert.equal(dropKind({ name: "main.py", type: "" }), "text");
  for (const name of ["a.zip", "movie.mp4", "setup.exe"]) {
    assert.equal(dropKind({ name, type: "" }), null, name);
  }
});

void test("a dropped image goes the paste way; other kinds are refused by name", () => {
  const heic = new File(["x"], "photo.heic", { type: "image/heic" });
  const notes = new File(["x"], "notes.md", { type: "" });
  const zip = new File(["x"], "a.zip", { type: "application/zip" });
  const sorted = sortDropped([heic, notes, zip]);
  assert.deepEqual(sorted.images, [heic]);
  assert.deepEqual(sorted.docs, [{ file: notes, kind: "text" }]);
  assert.deepEqual(sorted.refused, [{ name: "a.zip", why: WHY.type }]);
});

void test("the page's inflate stops past its bound and rejects; within it, it returns the bytes", async () => {
  const data = new Uint8Array(deflateSync(new Uint8Array(100_000).fill(32)));
  await assert.rejects(inflate(data, 50_000));
  assert.equal((await inflate(data, 100_000)).length, 100_000);
});

void test("the files payload is name, kind and content only", () => {
  const f = { name: "a.txt", kind: /** @type {const} */ ("text"), bytes: 2, content: "hi" };
  assert.deepEqual(filesPayload([f]), [{ name: "a.txt", kind: "text", content: "hi" }]);
});

void test("the chat gets data URLs; the payload gets media_type + data only", () => {
  const list = [
    attachmentOf("image/png", "data:image/png;base64,A"),
    attachmentOf("image/jpeg", "data:image/jpeg;base64,B"),
  ];
  assert.deepEqual(chatImages(list), ["data:image/png;base64,A", "data:image/jpeg;base64,B"]);
  assert.deepEqual(imagesPayload(list), [
    { media_type: "image/png", data: "A" },
    { media_type: "image/jpeg", data: "B" },
  ]);
});
