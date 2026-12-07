import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addSlots,
  canSendNow,
  failSlot,
  readyAttachments,
  removeSlot,
  resolveSlot,
} from "./attachment-slots.js";

/** @param {string} n */
const att = (n) => ({ media_type: "image/png", data: n, dataUrl: `data:image/png;base64,${n}` });

void test("paste order is kept when reads complete in reverse", () => {
  let list = addSlots([], [1, 2]);
  list = resolveSlot(list, 2, att("b"));
  list = resolveSlot(list, 1, att("a"));
  assert.deepEqual(
    readyAttachments(list).map((a) => a.data),
    ["a", "b"],
  );
});

void test("a late result after the list was cleared is ignored (same reference)", () => {
  const cleared = /** @type {import("./attachment-slots.js").Slot[]} */ ([]);
  assert.equal(resolveSlot(cleared, 1, att("a")), cleared);
  assert.equal(failSlot(cleared, 1), cleared);
  const other = addSlots([], [5]);
  assert.equal(resolveSlot(other, 1, att("a")), other);
});

void test("a slot removed while reading stays gone when its result arrives", () => {
  let list = addSlots([], [1, 2]);
  list = removeSlot(list, 1);
  const before = list;
  list = resolveSlot(list, 1, att("a"));
  assert.equal(list, before);
  assert.deepEqual(
    list.map((s) => s.id),
    [2],
  );
});

void test("a failed slot is dropped and the others of its paste are kept", () => {
  let list = addSlots([], [1, 2, 3]);
  list = resolveSlot(list, 1, att("a"));
  list = failSlot(list, 2);
  list = resolveSlot(list, 3, att("c"));
  assert.deepEqual(
    list.map((s) => s.id),
    [1, 3],
  );
  assert.deepEqual(
    readyAttachments(list).map((a) => a.data),
    ["a", "c"],
  );
});

void test("canSendNow is false while any slot is reading", () => {
  assert.equal(canSendNow([]), true);
  let list = addSlots([], [1, 2]);
  list = resolveSlot(list, 1, att("a"));
  assert.equal(canSendNow(list), false);
  list = resolveSlot(list, 2, att("b"));
  assert.equal(canSendNow(list), true);
});

void test("readyAttachments skips reading slots and keeps paste order", () => {
  let list = addSlots([], [1, 2, 3]);
  list = resolveSlot(list, 3, att("c"));
  list = resolveSlot(list, 1, att("a"));
  assert.deepEqual(
    readyAttachments(list).map((a) => a.data),
    ["a", "c"],
  );
});
