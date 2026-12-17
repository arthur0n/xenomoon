// plainText: the markdown marks of agent text dropped for the hub's one-line display, words kept.
import assert from "node:assert/strict";
import { test } from "node:test";
import { plainText } from "./plain-text.js";

void test("a list marker and bold marks go; the issue reference stays", () => {
  assert.equal(plainText("- **#311:** no hourly deploy run"), "#311: no hourly deploy run");
  assert.equal(plainText("* item"), "item");
  assert.equal(plainText("1. first step"), "first step");
});

void test("a heading mark goes, an issue reference at the start does not", () => {
  assert.equal(plainText("## Plan for today"), "Plan for today");
  assert.equal(plainText("#311 is done"), "#311 is done");
});

void test("underline-bold and code marks go, the words stay", () => {
  assert.equal(plainText("run __now__ with `npm test`"), "run now with npm test");
});

void test("plain text is left as it is", () => {
  assert.equal(plainText("Pick one - a or b"), "Pick one - a or b");
  assert.equal(plainText(""), "");
});
