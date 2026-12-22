// The chat timeline (#176): each chat message is stamped once with the server time and the session's
// counter; a keyed entry keeps its place when carried again; a board card sits at its task's
// created time; a server turn is never the owner's; owner-only entries stay out of a log.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ANSWERED_CARD_NOTE, TIMELINE_SIZE, createTimeline, entryOrder, withoutOwnerEntries } from "./chat-timeline.js"; // prettier-ignore

/** @typedef {import("./types.js").Task} Task */

/** A clock that ticks 10 ms per read, from 1000. */
const clock = () => {
  let t = 1000;
  return () => (t += 10);
};
/** @param {string} text */
const said = (text) => ({ type: "event", message: { type: "assistant", message: { content: [{ type: "text", text }] } } }); // prettier-ignore
/** @param {Partial<Task>} t @returns {Task} */
const question = (t) =>
  /** @type {Task} */ ({ id: "q1", kind: "question", title: "Go?", status: "pending", created: "1970-01-01T00:00:00.500Z", preset: "develop", ...t }); // prettier-ignore

test("each chat message is stamped with the time now and the next counter; others pass unchanged", () => {
  const tl = createTimeline({ now: clock() });
  const policy = { type: "policy", value: "ask" };
  assert.equal(tl.stamp(policy), policy);
  assert.deepEqual(tl.stamp(said("hi")).entries, [{ kind: "agent", who: "main", text: "hi", at: 1010, seq: 1 }]); // prettier-ignore
  assert.deepEqual(tl.stamp({ type: "status", text: "s" }).entries, [{ kind: "banner", text: "s", at: 1020, seq: 2 }]); // prettier-ignore
  assert.deepEqual(tl.stamp({ type: "user_ack", cid: "c1", text: "go" }).entries, [{ kind: "user", cid: "c1", text: "go", at: 1030, seq: 3 }]); // prettier-ignore
});

test("a server turn (a user message in an event: Pulse, a nudge) is never made the owner's entry", () => {
  const tl = createTimeline({ now: clock() });
  const pulse = { type: "event", message: { type: "user", message: { content: "Pulse beat: 2 found" } } }; // prettier-ignore
  assert.equal(tl.stamp(pulse).entries, undefined);
  assert.deepEqual(tl.entries(), []);
});

test("a replayed card keeps its place; an applied answer's note goes on it; an unknown card's result adds nothing", () => {
  const tl = createTimeline({ now: clock() });
  const card = { type: "ask", id: 7, boot: "B" };
  const [first] = tl.stamp(card).entries ?? [];
  tl.stamp(said("later"));
  assert.deepEqual(tl.stamp(card).entries, [first]);
  const done = tl.stamp({
    type: "reply_result",
    id: 7,
    applied: true,
    boot: "B",
    note: "Answered",
  });
  assert.deepEqual(done.entries, [{ ...first, note: "Answered" }]);
  assert.equal(tl.stamp({ type: "reply_result", id: 9, applied: true, boot: "B", note: "x" }).entries, undefined); // prettier-ignore
});

test("a board question the chat shows sits at its task's created time and keeps its place, also answered", () => {
  const tl = createTimeline({ now: clock() });
  tl.stamp(said("before"));
  const open = question({});
  const [board] = tl.stamp({ type: "tasks", tasks: [open] }).entries ?? [];
  assert.deepEqual(board, { kind: "board", taskId: "q1", text: "Go?", at: 500, seq: 2 });
  assert.deepEqual(tl.entries().map((e) => e.kind), ["board", "agent"]); // prettier-ignore
  const answered = { ...open, status: "done", answer: "yes" };
  assert.deepEqual(tl.stamp({ type: "tasks", tasks: [answered] }).entries, [board]);
  // a question the chat rule does not show (no preset, no wait) gets no entry
  const plain = question({ id: "q2", preset: undefined });
  assert.deepEqual(tl.stamp({ type: "tasks", tasks: [answered, plain] }).entries, [board]);
});

test("the Plan card is placed by the first non-empty TodoWrite, keeps that place and carries the latest list", () => {
  const tl = createTimeline({ now: clock() });
  /** @param {unknown[]} todos */
  const todo = (todos) => ({ type: "event", message: { type: "assistant", message: { content: [{ type: "tool_use", name: "TodoWrite", input: { todos } }] } } }); // prettier-ignore
  const a = [{ content: "a", status: "pending" }];
  const b = [
    { content: "a", status: "completed" },
    { content: "b", status: "in_progress" },
  ];
  assert.equal(tl.stamp(todo([])).entries, undefined);
  const [plan] = tl.stamp(todo(a)).entries ?? [];
  assert.deepEqual(plan, { kind: "plan", todos: a, at: 1010, seq: 1 });
  tl.stamp(said("between"));
  assert.deepEqual(tl.stamp(todo(b)).entries, [{ ...plan, todos: b }], "same place, latest list");
  assert.equal(tl.stamp(todo([])).entries, undefined, "an empty list keeps the last one");
  assert.deepEqual(tl.entries()[0], { ...plan, todos: b }, "what a history sends");
  assert.deepEqual(tl.saved().entries[0], { ...plan, todos: b }, "what the chat file keeps");
});

test("an open board question or open card older than the window is never cut; a settled one is", () => {
  const tl = createTimeline({ now: clock() });
  const [board] = tl.stamp({ type: "tasks", tasks: [question({})] }).entries ?? [];
  const [card] = tl.stamp({ type: "ask", id: 1, boot: "B" }).entries ?? [];
  const [done] = tl.stamp({ type: "ask", id: 2, boot: "B" }).entries ?? [];
  tl.stamp({ type: "reply_result", id: 2, boot: "B", applied: true, note: "ok" });
  for (let i = 0; i < 60; i++) tl.stamp(said(`m${i}`));
  const kept = tl.entries();
  assert.equal(kept.length, TIMELINE_SIZE + 2);
  assert.deepEqual(kept.slice(0, 2), [board, card]);
  assert.ok(!kept.some((e) => e.seq === done?.seq), "an answered card falls out");
  const back = createTimeline({ saved: tl.saved(), now: clock() });
  assert.deepEqual(back.stamp({ type: "tasks", tasks: [question({})] }).entries, [board]);
  // the question answered: the next snapshot settles it, and the next cut drops it
  tl.stamp({ type: "tasks", tasks: [question({ status: "done", answer: "yes" })] });
  tl.stamp(said("later"));
  assert.ok(!tl.entries().some((e) => e.kind === "board"));
});

test("a card answered with no note or an empty note is settled (ANSWERED_CARD_NOTE), so the window holds 50", () => {
  const tl = createTimeline({ now: clock() });
  for (const id of [1, 2, 3]) tl.stamp({ type: "ask", id, boot: "B" });
  tl.stamp({ type: "reply_result", id: 1, boot: "B", applied: true });
  tl.stamp({ type: "reply_result", id: 2, boot: "B", applied: true, note: "" });
  const [three] = tl.stamp({ type: "reply_result", id: 3, boot: "B", applied: true }).entries ?? []; // prettier-ignore
  assert.equal(three?.note, ANSWERED_CARD_NOTE);
  for (let i = 0; i < 60; i++) tl.stamp(said(`m${i}`));
  assert.equal(tl.entries().length, TIMELINE_SIZE);
});

test("an owner-only banner is marked, and a log copy drops it from any message's entries", () => {
  const tl = createTimeline({ now: clock() });
  const out = tl.stamp({ type: "status", text: "rule", ownerRule: true });
  assert.equal(out.entries?.[0]?.owner, true);
  const mixed = { type: "history", entries: [{ ...out.entries?.[0] }, { kind: "banner", at: 1, seq: 9 }] }; // prettier-ignore
  assert.deepEqual(withoutOwnerEntries(mixed), { type: "history", entries: [{ kind: "banner", at: 1, seq: 9 }] }); // prettier-ignore
  assert.deepEqual(withoutOwnerEntries(out), { type: "status", text: "rule", ownerRule: true });
});

test("the timeline keeps the last TIMELINE_SIZE entries in chat order; a seeded transcript comes first", () => {
  const tl = createTimeline({ now: clock() });
  for (let i = 0; i < TIMELINE_SIZE + 5; i++) tl.stamp(said(`m${i}`));
  const kept = tl.entries();
  assert.equal(kept.length, TIMELINE_SIZE);
  assert.equal(kept[0]?.text, "m5");
  assert.deepEqual([...kept].sort(entryOrder), kept);
  const resumed = createTimeline({ now: clock() });
  resumed.seed([
    { role: "user", text: "old" },
    { role: "assistant", text: "old answer" },
  ]);
  resumed.stamp(said("new"));
  assert.deepEqual(resumed.entries(), [
    { kind: "user", text: "old", at: 1010, seq: 1 },
    { kind: "agent", who: "main", text: "old answer", at: 1020, seq: 2 },
    { kind: "agent", who: "main", text: "new", at: 1030, seq: 3 },
  ]);
});

test("the two banners that name an agent come written: a background denial and a settled worker", () => {
  const tl = createTimeline({ now: clock() });
  const denied = tl.stamp({ type: "permission_denied", toolName: "Write", agent: "xenomoon:developer", target: "/p/a.js", background: true }); // prettier-ignore
  assert.match(denied.entries?.[0]?.text ?? "", /^Developer couldn't use Write on `\/p\/a\.js` — auto-denied/); // prettier-ignore
  assert.equal(denied.entries?.[0]?.paths, true);
  const anon = tl.stamp({ type: "permission_denied", toolName: "Bash", agent: "background", background: true }); // prettier-ignore
  assert.match(anon.entries?.[0]?.text ?? "", /^A background agent couldn't use Bash —/);
  const ended = { type: "system", subtype: "task_notification", status: "completed", summary: "all green" }; // prettier-ignore
  const done = tl.stamp({ type: "event", message: ended, agent: "researcher" });
  assert.equal(done.entries?.[0]?.text, "Researcher completed — all green");
  assert.equal(tl.stamp({ type: "event", message: { ...ended, summary: undefined } }).entries?.[0]?.text, "Project · Agent completed"); // prettier-ignore
});
