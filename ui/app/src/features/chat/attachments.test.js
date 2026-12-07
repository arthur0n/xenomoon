// Tests for the pasted-image rules (attachments.js) against ui/client/features/chat/composer.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  JPEG_QUALITY,
  MAX_IMAGE_BYTES,
  addAttachments,
  attachmentOf,
  chatImages,
  dataOf,
  imagesPayload,
  pastedImageFiles,
  removeAttachment,
  resizePlan,
} from "./attachments.js";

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
