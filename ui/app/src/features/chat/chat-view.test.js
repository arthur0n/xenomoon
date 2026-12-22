// Tests for the chat screen's pure decisions (chat-view.js): row keys, the rows of each chat entry
// (cards, board cards, the Plan card in their place; pending turns last), stick-to-bottom, when the
// view scrolls (#176), agent head.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agentHead,
  chatKey,
  chatRows,
  planTodos,
  shouldScrollAfter,
  shouldStickToBottom,
} from "./chat-view.js";
import { reduce } from "../../core/reducer.js";
import { initialState } from "../../core/state.js";
import { ENDED_CARD_NOTE, createTimeline } from "../../../../lib/chat-timeline.js";

/** @typedef {import("./chat-view.js").ChatEntry} ChatEntry */
/** @typedef {import("./chat-view.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").ServerMsg} ServerMsg */
/** @typedef {import("./chat-view.js").Todo} Todo */

/** An entry at counter `seq` (time seq × 10). @param {ChatEntry["kind"]} kind @param {number} seq
 * @param {Partial<ChatEntry>} [more] @returns {ChatEntry} */
const entry = (kind, seq, more = {}) => ({ kind, seq, at: seq * 10, text: `t${seq}`, ...more });

void test("a user turn with a cid is keyed by its cid; every other entry by its counter", () => {
  assert.equal(chatKey(entry("user", 3, { cid: "c1" })), "u:c1");
  assert.equal(chatKey(entry("user", 3)), "e:3");
  assert.equal(chatKey(entry("agent", 4)), "e:4");
});

void test("an entry keeps its key when an earlier one is inserted above it", () => {
  const before = [entry("agent", 2), entry("banner", 3)];
  const after = [entry("user", 1, { cid: "c1" }), ...before];
  const keys = (/** @type {ChatEntry[]} */ chat) => chatRows(chat, []).map((r) => r.key);
  assert.deepEqual(keys(after).slice(1), keys(before));
});

void test("the view sticks to the bottom only within 80 px of it", () => {
  assert.equal(shouldStickToBottom({ scrollTop: 421, scrollHeight: 1000, clientHeight: 500 }), true); // prettier-ignore
  assert.equal(shouldStickToBottom({ scrollTop: 420, scrollHeight: 1000, clientHeight: 500 }), false); // prettier-ignore
  assert.equal(shouldStickToBottom({ scrollTop: 500, scrollHeight: 1000, clientHeight: 500 }), true); // prettier-ignore
});

void test("scroll: a new last row scrolls only near the bottom; a change above or nothing new never scrolls", () => {
  const drawn = ["e:1", "e:2"];
  /** @param {string[]} keys @param {boolean} nearBottom */
  const scrolls = (keys, nearBottom, thinkingAppeared = false) =>
    shouldScrollAfter({ drawn, rows: keys.map((key) => ({ key })), nearBottom, thinkingAppeared });
  assert.equal(scrolls(["e:1", "e:2", "e:3"], true), true);
  assert.equal(scrolls(["e:1", "e:2", "e:3"], false), false);
  assert.equal(scrolls(["e:0", "e:1", "e:2"], true), false); // inserted above
  assert.equal(scrolls(["e:1", "e:2"], true), false);
  assert.equal(scrolls(["e:1", "e:2"], true, true), true); // the thinking row appeared
  assert.equal(scrolls(["e:1", "e:2"], false, true), false);
});

void test("an agent entry without `who` is the main agent: Hive, H", () => {
  assert.deepEqual(agentHead({ kind: "agent", text: "x" }), { agent: "main", label: "Hive", initial: "H" }); // prettier-ignore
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

/** @param {number} id @param {Partial<Approval>} [more] @returns {Approval} */
const card = (id, more = {}) => ({ id, key: `b#${id}#0`, kind: "permission", boot: "b", replay: "{}", ...more }); // prettier-ignore

/** @param {ReturnType<typeof chatRows>} rows @returns {string[]} */
const rowKeys = (rows) => rows.map((r) => r.key);

void test("chat rows: a card entry draws its card where it sits; a card with no entry is not drawn", () => {
  const chat = [entry("user", 1, { cid: "c1" }), entry("card", 2, { id: 7, boot: "b" }), entry("agent", 3)]; // prettier-ignore
  assert.deepEqual(rowKeys(chatRows(chat, [card(7), card(8)])), ["u:c1", "card:b#7#0", "e:3"]);
});

void test("chat rows: a card entry draws every screen of its card, settled one first, with the approval object", () => {
  const settled = card(7, { settled: { note: "Replaced by a newer screen" } });
  const next = card(7, { key: "b#7#1" });
  const rows = chatRows([entry("card", 1, { id: 7, boot: "b" })], [settled, next]);
  assert.deepEqual(rowKeys(rows), ["card:b#7#0", "card:b#7#1"]);
  assert.equal(rows[0]?.type === "card" && rows[0].approval, settled);
});

void test("chat rows after a reload: an answered card with no screen here shows its note in its place; an open one nothing", () => {
  const chat = [entry("card", 1, { id: 7, boot: "b", note: "Allowed" }), entry("card", 2, { id: 8, boot: "b" })]; // prettier-ignore
  assert.deepEqual(chatRows(chat, []), [{ type: "entry", key: "e:1", entry: { kind: "banner", text: "Allowed" } }]); // prettier-ignore
});

void test("after a server restart a card the history ends wins over the open card this page kept: the row draws the note and the approval settles", () => {
  const open = card(7);
  const ended = entry("card", 1, { id: 7, boot: "b", note: ENDED_CARD_NOTE });
  assert.deepEqual(chatRows([ended], [open]), [{ type: "entry", key: "e:1", entry: { kind: "banner", text: ENDED_CARD_NOTE } }]); // prettier-ignore
  const start = { ...initialState(), chat: [entry("card", 1, { id: 7, boot: "b" })], approvals: [open] }; // prettier-ignore
  const s = reduce(start, /** @type {ServerMsg} */ ({ type: "history", entries: [ended] }));
  assert.deepEqual(s.approvals[0]?.settled, { note: ENDED_CARD_NOTE });
  const rows = chatRows(s.chat, s.approvals);
  assert.deepEqual(rows.map((r) => r.type === "card" && r.approval.settled?.note), [ENDED_CARD_NOTE]); // prettier-ignore
});

void test("chat rows: an owner turn with no text draws only with the pictures this page typed", () => {
  const bare = entry("user", 1, { cid: "c1", text: "" });
  assert.deepEqual(chatRows([bare], []), []);
  assert.deepEqual(rowKeys(chatRows([{ ...bare, images: ["data:a"] }], [])), ["u:c1"]);
});

void test("chat rows: board and plan entries become their cards; pending turns come last", () => {
  const chat = [entry("board", 1, { taskId: "t1" }), entry("plan", 2), entry("agent", 3)];
  const rows = chatRows(chat, [], [{ cid: "c9", text: "typed" }]);
  assert.deepEqual(rowKeys(rows), ["b:t1", "todo", "e:3", "u:c9"]);
  assert.deepEqual(rows.at(-1)?.type === "entry" && rows.at(-1), { type: "entry", key: "u:c9", entry: { kind: "user", text: "typed", cid: "c9" } }); // prettier-ignore
});

void test("plan list: the newest non-empty list; an empty one keeps the shown list", () => {
  /** @type {Todo[]} */
  const a = [{ content: "a", status: "pending" }];
  assert.equal(planTodos([], a), a);
  assert.equal(planTodos(a, []), a);
});

void test("a board question sits at its task's created time, before later and after earlier messages", () => {
  let t = 1_000;
  const tl = createTimeline({ now: () => (t += 1_000) });
  /** @param {object} m @returns {ServerMsg} */
  const live = (m) => /** @type {ServerMsg} */ (tl.stamp(/** @type {{ type: string }} */ (m)));
  const task = { id: "t1", kind: "question", title: "Go?", owner: "user", status: "pending", preset: "branches", created: new Date(2_500).toISOString() }; // prettier-ignore
  let s = reduce(initialState(), live({ type: "status", text: "before" })); // at 2000
  s = reduce(s, live({ type: "status", text: "after" })); // at 3000
  s = reduce(s, live({ type: "tasks", tasks: [task] })); // stamped later, placed at 2500
  const rows = chatRows(s.chat, []);
  assert.deepEqual(rows.map((r) => (r.type === "board" ? `board ${r.taskId}` : r.key)), ["e:1", "board t1", "e:2"]); // prettier-ignore
  assert.equal(reduce(s, live({ type: "tasks", tasks: [task] })).chat, s.chat); // the next snapshot changes nothing
});
