// Tests for the chat screen's pure decisions (chat-view.js): entry keys, card placement,
// stick-to-bottom, agent head.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agentHead,
  chatKey,
  chatRows,
  extendsDrawn,
  nextPlan,
  shouldScrollAfter,
  shouldStickToBottom,
} from "./chat-view.js";
import { reduce } from "../../core/reducer.js";
import { initialState } from "../../core/state.js";

/** @typedef {import("./chat-view.js").ChatEntry} ChatEntry */
/** @typedef {import("../../../../lib/types.js").ServerMsg} ServerMsg */
/** @typedef {import("./chat-view.js").Todo} Todo */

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

/** @typedef {import("./chat-view.js").Approval} Approval */

/** @param {number} id @param {number} at @param {Partial<Approval>} [more] @returns {Approval} */
const card = (id, at, more = {}) => ({
  id,
  key: `b#${id}#${at}`,
  kind: "permission",
  boot: "b",
  replay: "{}",
  at,
  ...more,
});

/** @type {ChatEntry[]} */
const threeEntries = [
  { kind: "user", text: "q", cid: "c1" },
  { kind: "agent", text: "a" },
  { kind: "agent", text: "b" },
];

/** @param {ReturnType<typeof chatRows>} rows @returns {string[]} */
const rowKeys = (rows) => rows.map((r) => r.key);

void test("chat rows: no approvals gives one entry row per chat entry, keyed by chatKey", () => {
  const rows = chatRows(threeEntries, []);
  assert.deepEqual(rowKeys(rows), keysOf(threeEntries));
  assert.deepEqual(
    rows.map((r) => (r.type === "entry" ? r.entry : null)),
    threeEntries,
  );
});

void test("chat rows: a card sits after the first `at` entries", () => {
  const rows = chatRows(threeEntries, [card(1, 2), card(2, 0)]);
  assert.deepEqual(rowKeys(rows), ["card:b#2#0", "u:c1", "agent:1", "card:b#1#2", "agent:2"]);
});

void test("chat rows: cards with the same `at` keep their order in approvals", () => {
  const rows = chatRows(threeEntries, [card(5, 1), card(3, 1), card(4, 1)]);
  assert.deepEqual(rowKeys(rows), [
    "u:c1",
    "card:b#5#1",
    "card:b#3#1",
    "card:b#4#1",
    "agent:1",
    "agent:2",
  ]);
});

void test("chat rows: an `at` past the end of the chat puts the card last, order kept", () => {
  const rows = chatRows(threeEntries, [card(1, 9), card(2, 3), card(3, 4)]);
  assert.deepEqual(rowKeys(rows), [
    "u:c1",
    "agent:1",
    "agent:2",
    "card:b#1#9",
    "card:b#2#3",
    "card:b#3#4",
  ]);
});

void test("chat rows: two cards sharing a server id get distinct keys from their `key`", () => {
  const rows = chatRows(threeEntries, [
    card(1, 1, { key: "boot1#1#0" }),
    card(1, 1, { key: "boot2#1#1" }),
  ]);
  const keys = rowKeys(rows);
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(keys.slice(1, 3), ["card:boot1#1#0", "card:boot2#1#1"]);
});

void test("chat rows: cards after a replaced chat (reducer at 0, 0) stay A, B above new text", () => {
  // Real reducer run: 3 status, A, empty history, A again, B, then a new status (#127 review).
  /** @param {object} m @returns {ServerMsg} */
  const msg = (m) => /** @type {ServerMsg} */ (m);
  /** @param {number} id */
  const perm = (id) =>
    msg({ type: "permission", id, boot: "b", toolName: "Bash", input: { command: "ls" } });
  const status = msg({ type: "status", text: "s" });
  let s = initialState();
  for (const m of [status, status, status, perm(1), msg({ type: "history", items: [] })])
    s = reduce(s, m);
  s = reduce(reduce(s, perm(1)), perm(2));
  /** @param {ReturnType<typeof chatRows>} rows */
  const shape = (rows) => rows.map((r) => (r.type === "card" ? `card ${r.approval.id}` : "entry"));
  assert.deepEqual(shape(chatRows(s.chat, s.approvals)), ["card 1", "card 2"]);
  s = reduce(s, status);
  assert.deepEqual(shape(chatRows(s.chat, s.approvals)), ["card 1", "card 2", "entry"]);
});

void test("plan row: without a plan the rows are the same as before", () => {
  const cards = [card(1, 2), card(2, 0)];
  assert.deepEqual(chatRows(threeEntries, cards, undefined), chatRows(threeEntries, cards));
  assert.equal(
    chatRows(threeEntries, cards).some((r) => r.type === "todo"),
    false,
  );
});

void test("plan row: after the first `at` entries, after cards with a smaller or equal `at`", () => {
  const rows = chatRows(threeEntries, [card(3, 2), card(1, 1), card(2, 2)], { at: 2 });
  assert.deepEqual(rowKeys(rows), [
    "u:c1",
    "card:b#1#1",
    "agent:1",
    "card:b#3#2",
    "card:b#2#2",
    "todo",
    "agent:2",
  ]);
  assert.deepEqual(rowKeys(chatRows(threeEntries, [card(4, 3)], { at: 1 })), [
    "u:c1",
    "todo",
    "agent:1",
    "agent:2",
    "card:b#4#3",
  ]);
});

void test("plan row: an `at` past the end puts it last, after the end cards", () => {
  const rows = chatRows(threeEntries, [card(1, 9), card(2, 3)], { at: 7 });
  assert.deepEqual(rowKeys(rows).slice(3), ["card:b#1#9", "card:b#2#3", "todo"]);
});

void test("plan row: its key collides with no entry or card key", () => {
  // A chat entry of an unknown kind "todo" would be keyed "todo:0", never "todo".
  const odd = /** @type {ChatEntry} */ (/** @type {unknown} */ ({ kind: "todo", text: "x" }));
  const chat = [odd, ...threeEntries];
  const rows = chatRows(chat, [card(1, 0, { key: "todo" })], { at: 0 });
  const keys = rowKeys(rows);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(keys.filter((k) => k === "todo").length, 1);
});

void test("chat rows: a settled card is still placed, with its approval object", () => {
  const settled = card(7, 1, { settled: { note: "✕ Denied — not run", denied: true } });
  const rows = chatRows(threeEntries, [settled]);
  const row = rows[1];
  assert.equal(row?.type, "card");
  assert.equal(row?.type === "card" && row.approval, settled);
});

void test("plan place: first todos set it, later todos keep it, a shorter chat lowers it for good", () => {
  /** @type {Todo[]} */
  const a = [{ content: "a", status: "pending" }];
  /** @type {Todo[]} */
  const b = [{ content: "b", status: "pending" }];
  const first = nextPlan(null, a, 3);
  assert.deepEqual(first, { at: 3, todos: a });
  const later = nextPlan(first, b, 5);
  assert.deepEqual(later, { at: 3, todos: b });
  const emptied = nextPlan(later, [], 0);
  assert.deepEqual(emptied, { at: 0, todos: b });
  assert.equal(nextPlan(emptied, [], 4), emptied); // growth after that keeps the place
});

void test("plan place: unchanged input returns the same plan; no plan and no todos stays none", () => {
  /** @type {Todo[]} */
  const a = [{ content: "a", status: "pending" }];
  const plan = nextPlan(null, a, 2);
  assert.equal(nextPlan(plan, a, 2), plan);
  assert.equal(nextPlan(plan, [], 2), plan);
  assert.equal(nextPlan(null, [], 2), null);
});

/** An ask_card message for task `taskId` (ui/server/mcp-tools/ask-tool.js askCardMsg).
 * @param {string} taskId @returns {ServerMsg} */
const askCard = (taskId) => ({
  type: "ask_card",
  taskId,
  question: `q ${taskId}?`,
  options: [],
  preset: "branches",
  agent: "main",
});
/** @param {string} text @returns {ServerMsg} */
const statusMsg = (text) => ({ type: "status", text });

void test("ask_card places the board card in the timeline; later messages go below it", () => {
  let s = reduce(initialState(), statusMsg("before"));
  s = reduce(s, askCard("t1"));
  s = reduce(s, statusMsg("after"));
  const rows = chatRows(s.chat, []);
  assert.deepEqual(
    rows.map((r) => (r.type === "board" ? `board ${r.taskId}` : r.key)),
    ["banner:0", "board t1", "banner:2"],
  );
  assert.equal(rows[1]?.key, "b:t1");
});

void test("a second ask_card for the same task adds nothing (same state)", () => {
  const s1 = reduce(reduce(initialState(), askCard("t1")), statusMsg("x"));
  assert.equal(reduce(s1, askCard("t1")), s1);
  assert.equal(reduce(s1, askCard("t2")).chat.length, 3);
});

void test("an appended board entry scrolls like a message: near the bottom only", () => {
  const before = reduce(initialState(), statusMsg("a"));
  const after = reduce(before, askCard("t1"));
  const update = { drawn: before.chat, chat: after.chat, thinkingAppeared: false };
  assert.equal(shouldScrollAfter({ ...update, nearBottom: true }), true);
  assert.equal(shouldScrollAfter({ ...update, nearBottom: false }), false);
});
