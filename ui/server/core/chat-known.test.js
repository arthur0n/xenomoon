// #339: a chat is known in either chat folder; one folder as a string still works.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { chatKnown } from "./chat-known.js";

test("a chat in the custom folder or the ordinary one is known; one in neither is not", () => {
  const root = testTempDir("chat-known-");
  const custom = path.join(root, "my-name");
  const plain = path.join(root, "-alpha-app");
  mkdirSync(custom);
  mkdirSync(plain);
  writeFileSync(path.join(custom, "new-chat.jsonl"), "");
  writeFileSync(path.join(plain, "old-chat.jsonl"), "");
  assert.equal(chatKnown("new-chat", [custom, plain]), true);
  assert.equal(chatKnown("old-chat", [custom, plain]), true);
  assert.equal(chatKnown("gone-chat", [custom, plain]), false);
  assert.equal(chatKnown("old-chat", plain), true, "one folder as a string");
});
