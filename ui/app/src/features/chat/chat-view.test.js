// Tests for the chat screen's pure decisions (chat-view.js): entry keys, stick-to-bottom, agent head.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agentHead,
  chatKey,
  extendsDrawn,
  shouldScrollAfter,
  shouldStickToBottom,
} from "./chat-view.js";

/** @typedef {import("./chat-view.js").ChatEntry} ChatEntry */

/** @param {readonly ChatEntry[]} chat @returns {string[]} */
const keysOf = (chat) => chat.map((e, i) => chatKey(e, i));

void test("a user turn with a cid is keyed by its cid, wherever it sits", () => {
  const user = /** @type {ChatEntry} */ ({ kind: "user", text: "hi", cid: "c1" });
  assert.equal(chatKey(user, 0), "u:c1");
  assert.equal(chatKey(user, 7), "u:c1");
});

void test("entries without a cid are keyed by kind and position; keys are unique", () => {
  /** @type {ChatEntry[]} */
  const chat = [
    { kind: "banner", text: "new session" },
    { kind: "user", text: "from history" },
    { kind: "agent", who: "main", text: "a" },
    { kind: "user", text: "typed", cid: "c9" },
    { kind: "agent", text: "b" },
  ];
  assert.deepEqual(keysOf(chat), ["banner:0", "user:1", "agent:2", "u:c9", "agent:4"]);
});

void test("an array that only grows keeps every earlier key", () => {
  /** @type {ChatEntry[]} */
  const before = [
    { kind: "user", text: "q", cid: "c1" },
    { kind: "agent", text: "a" },
  ];
  /** @type {ChatEntry[]} */
  const after = [...before, { kind: "user", text: "q2", cid: "c2" }, { kind: "agent", text: "a2" }];
  assert.deepEqual(keysOf(after).slice(0, before.length), keysOf(before));
});

void test("the view sticks to the bottom only within 80 px of it", () => {
  assert.equal(
    shouldStickToBottom({ scrollTop: 421, scrollHeight: 1000, clientHeight: 500 }),
    true,
  );
  assert.equal(
    shouldStickToBottom({ scrollTop: 420, scrollHeight: 1000, clientHeight: 500 }),
    false,
  );
  assert.equal(
    shouldStickToBottom({ scrollTop: 500, scrollHeight: 1000, clientHeight: 500 }),
    true,
  );
});

void test("a list extends the drawn one only when it keeps the same entry objects in order", () => {
  /** @type {ChatEntry[]} */
  const drawn = [
    { kind: "user", text: "q" },
    { kind: "agent", text: "a" },
  ];
  assert.equal(extendsDrawn(drawn, [...drawn, { kind: "agent", text: "b" }]), true);
  assert.equal(extendsDrawn(drawn, drawn), true);
  assert.equal(
    extendsDrawn(
      drawn,
      drawn.map((e) => ({ ...e })),
    ),
    false,
  ); // equal text, new objects
  assert.equal(extendsDrawn(drawn, drawn.slice(0, 1)), false);
});

void test("a replaced list scrolls even far from the bottom; an extended one only near it", () => {
  /** @type {ChatEntry[]} */
  const drawn = [{ kind: "user", text: "q" }];
  const grown = [...drawn, /** @type {ChatEntry} */ ({ kind: "agent", text: "a" })];
  const replaced = [/** @type {ChatEntry} */ ({ kind: "user", text: "q" })];
  const at = (chat = grown, nearBottom = false, thinkingAppeared = false) =>
    shouldScrollAfter({ drawn, chat, nearBottom, thinkingAppeared });
  assert.equal(at(replaced), true);
  assert.equal(at(grown), false);
  assert.equal(at(grown, true), true);
});

void test("a thinking row that appears scrolls; an unchanged list does not", () => {
  /** @type {ChatEntry[]} */
  const chat = [{ kind: "user", text: "q" }];
  const args = { drawn: chat, chat, nearBottom: true };
  assert.equal(shouldScrollAfter({ ...args, thinkingAppeared: true }), true);
  assert.equal(shouldScrollAfter({ ...args, thinkingAppeared: false }), false);
});

void test("an agent entry without `who` is the main agent: Hive, H", () => {
  assert.deepEqual(agentHead({ kind: "agent", text: "x" }), {
    agent: "main",
    label: "Hive",
    initial: "H",
  });
});

void test("a named agent keeps its id and shows its display label and initial", () => {
  assert.deepEqual(agentHead({ kind: "agent", who: "xenomoon:developer", text: "x" }), {
    agent: "xenomoon:developer",
    label: "Developer",
    initial: "D",
  });
  assert.deepEqual(agentHead({ kind: "agent", who: "p-bug-triage", text: "x" }), {
    agent: "p-bug-triage",
    label: "Project · Bug Triage",
    initial: "B",
  });
});
