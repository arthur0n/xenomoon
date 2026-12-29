// The chat in one time order, live and after a reload (#176): one sample of every server message
// type, each stamped by the server's deliver (ui/lib/chat-timeline.js createTimeline) and folded by
// the page's reducer, gives the rows in time order; a wait card sits at its asked time though it
// arrives later; a change above the reader never scrolls; a fresh page fed what a re-attach sends
// (the timeline as `history`, the board, the open cards) has the same chat, and a buffered message
// sent again is not doubled. SAMPLES is keyed by message type, so tsc fails when a new type has no
// sample here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reduce } from "./reducer.js";
import { initialState } from "./state.js";
import { createTimeline } from "../../../lib/chat-timeline.js";
import { chatRows, shouldScrollAfter } from "../features/chat/chat-view.js";

/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */
/** @typedef {import("../../../lib/types.js").Task} Task */

/** A wait card asked at 25 ms: after the owner's turn (20), before main's answer (30). @type {Task} */
const WAIT = { id: "w1", kind: "question", wait: true, issue: 84, title: "#84 waits for you", owner: "user", status: "pending", created: new Date(25).toISOString(), options: ["build"] }; // prettier-ignore
const s0 = initialState();

/** One sample per server message type, in the order the server sends them here.
 * @type {{ [K in ServerMsg["type"]]: Extract<ServerMsg, { type: K }> }} */
const SAMPLES = {
  hello: { type: "hello", buildId: null, boot: "b" },
  session: { type: "session", id: "s1", key: "k1" },
  policy: { type: "policy", value: "ask" },
  status: { type: "status", text: "session starting" },
  user_ack: { type: "user_ack", cid: "c1", text: "go" },
  event: { type: "event", message: { type: "assistant", message: { content: [{ type: "text", text: "On it." }, { type: "tool_use", id: "t", name: "TodoWrite", input: { todos: [{ content: "a", status: "pending" }] } }] } } }, // prettier-ignore
  ask: { type: "ask", id: 1, boot: "b", input: { questions: [] } },
  tasks: { type: "tasks", tasks: [WAIT] },
  form: { type: "form", id: 2, boot: "b", input: { title: "t", fields: [] } },
  design: { type: "design", id: 3, boot: "b", input: { screen: "findings", issue: 84, title: "x", findings: [] } }, // prettier-ignore
  permission: { type: "permission", id: 4, boot: "b", toolName: "Bash", input: { command: "ls" } },
  reply_result: { type: "reply_result", id: 4, applied: true, boot: "b", note: "Allowed" },
  permission_denied: { type: "permission_denied", toolName: "Write", target: "/p/a.js", background: true }, // prettier-ignore
  task_refused: { type: "task_refused", id: "w1" },
  running: { type: "running", agents: [] },
  promotions: { type: "promotions", items: [] },
  context: { type: "context", percentage: 1, totalTokens: 1, maxTokens: 100 },
  compactHint: { type: "compactHint", show: true },
  hermes: { type: "hermes", phase: "done", text: "" },
  extAgent: { type: "extAgent", agentId: "kimi", label: "Kimi", phase: "done", text: "" },
  autonomousMode: { type: "autonomousMode", payload: s0.autonomousMode },
  pulse: { type: "pulse", payload: { ...s0.pulse, seen: {} } },
  idle: { type: "idle" },
  setup_started: { type: "setup_started" },
  session_names: { type: "session_names" },
  ownerRules: { type: "ownerRules", findings: false, design: false, lines: [] },
  history: { type: "history", entries: [] }, // the live run sends the timeline's entries at that point
  session_closed: { type: "session_closed", reason: "gone" },
};

/** The page after every sample, each stamped as the server's deliver stamps it (a clock of 10 ms a
 * reading), from a page where the owner's turn "go" is pending. `sent`: every message as sent. */
function liveRun() {
  let t = 0;
  const timeline = createTimeline({ now: () => (t += 10) });
  const { stamp } = timeline;
  /** @type {import("./state.js").State} */
  const start = { ...s0, pendingTurns: [{ cid: "c1", text: "go" }] };
  /** @type {ServerMsg[]} */
  const sent = Object.values(SAMPLES).map((m) =>
    m.type === "history" ? { type: "history", entries: timeline.entries() } : stamp(m),
  );
  return { state: sent.reduce(reduce, start), stamp, timeline, sent };
}

/** A fresh page after a reload of the live run: what the server's re-attach sends (session.js
 * reattach) — hello, session, the timeline as `history`, the board snapshot (resync) and the open
 * cards replayed (replayPending: the ask, the form, the design; the permission card was answered),
 * each through the same deliver stamp. */
function reloadRun() {
  const live = liveRun();
  const { stamp } = live;
  /** @type {ServerMsg[]} */
  const sent = [
    SAMPLES.hello,
    SAMPLES.session,
    { type: "history", entries: live.timeline.entries() },
    stamp(SAMPLES.tasks),
    stamp(SAMPLES.ask),
    stamp(SAMPLES.form),
    stamp(SAMPLES.design),
  ];
  return { live, state: sent.reduce(reduce, s0) };
}

/** @param {ReturnType<typeof chatRows>} rows */
const shape = (rows) => rows.map((r) => (r.type === "entry" ? r.entry.kind : r.type));

void test("every server message fed live gives the chat rows in time order, each once", () => {
  const { state } = liveRun();
  const rows = chatRows(state.chat, state.approvals, state.pendingTurns);
  assert.deepEqual(shape(rows), ["banner", "user", "board", "agent", "todo", "card", "card", "card", "card", "banner"]); // prettier-ignore
  assert.deepEqual(state.pendingTurns, []);
  assert.deepEqual(state.chat.map((e) => e.at), [...state.chat.map((e) => e.at)].sort((a, b) => a - b)); // prettier-ignore
});

void test("the wait card sits at its asked time, before main's answer, though it arrived after it", () => {
  const { state } = liveRun();
  const kinds = state.chat.map((e) => e.kind);
  assert.equal(kinds.indexOf("board"), kinds.indexOf("agent") - 1);
  assert.equal(state.chat.find((e) => e.kind === "board")?.at, 25);
});

void test("a reload shows the same chat as live: the same entries, the same rows in the same order", () => {
  const { live, state } = reloadRun();
  assert.deepEqual(state.chat, live.state.chat);
  const rows = chatRows(state.chat, state.approvals, state.pendingTurns);
  // the answered permission card: live its settled card, after a reload its answer note in its place
  assert.deepEqual(shape(rows), ["banner", "user", "board", "agent", "todo", "card", "card", "card", "banner", "banner"]); // prettier-ignore
  const liveRows = chatRows(live.state.chat, live.state.approvals, live.state.pendingTurns);
  assert.deepEqual(rows.map((r) => r.key).slice(0, 8), liveRows.map((r) => r.key).slice(0, 8));
  const note = rows[8];
  assert.equal(note?.type === "entry" ? note.entry.text : null, "Allowed");
});

void test("after a reload the open cards stay at their asked time, not at the tail", () => {
  const { live, state } = reloadRun();
  const asked = (/** @type {import("./state.js").State} */ s) => s.chat.filter((e) => e.kind === "card").map((e) => [e.id, e.at, e.seq]); // prettier-ignore
  assert.deepEqual(asked(state), asked(live.state));
  const kinds = state.chat.map((e) => e.kind);
  assert.notEqual(kinds.at(-1), "card"); // the denial banner, asked after them, stays last
});

void test("a message buffered while the page loads, sent again after the history, is not doubled", () => {
  const { live, state } = reloadRun();
  const buffered = live.sent.filter((m) => m.type === "user_ack" || m.type === "event" || m.type === "status" || m.type === "permission_denied"); // prettier-ignore
  assert.equal(buffered.length, 4);
  assert.equal(buffered.reduce(reduce, state).chat, state.chat);
});

void test("an entry inserted above never scrolls; a new last entry scrolls when the reader is near the bottom", () => {
  const { state, stamp } = liveRun();
  /** @param {import("./state.js").State} s */
  const rowsOf = (s) => chatRows(s.chat, s.approvals, s.pendingTurns);
  const drawn = rowsOf(state).map((r) => r.key);
  const earlier = { ...WAIT, id: "w2", created: new Date(15).toISOString() };
  const above = reduce(state, stamp({ type: "tasks", tasks: [WAIT, earlier] }));
  assert.equal(shape(rowsOf(above)).indexOf("board"), 1); // in place, above the reader
  assert.equal(shouldScrollAfter({ drawn, rows: rowsOf(above), nearBottom: true, thinkingAppeared: false }), false); // prettier-ignore
  const below = reduce(state, stamp({ type: "status", text: "later" }));
  assert.equal(shouldScrollAfter({ drawn, rows: rowsOf(below), nearBottom: true, thinkingAppeared: false }), true); // prettier-ignore
  assert.equal(shouldScrollAfter({ drawn, rows: rowsOf(below), nearBottom: false, thinkingAppeared: false }), false); // prettier-ignore
});
