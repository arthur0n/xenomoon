// The detach/grace/teardown lifecycle — the seam that keeps sub-agents alive across a browser
// disconnect. Pure-state tests over hand-built LiveSession objects (no server, no SDK): the
// decisions here are where a wrong answer kills in-flight work.
// Static imports HOIST above any statement, so the env must be set via a dynamic import chain —
// config.js resolves a domain at import time and an unbound trunk would throw before the tests run.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
// A project dir that does not exist (never created), so LOG_DIR has no parent and the session log
// stream's open fails: the createLogger tests below need that, the lifecycle tests ignore it.
process.env.GAME_DIR = path.join(os.tmpdir(), `xenomoon-no-project-${process.pid}-${Date.now()}`);
import { parseJSON } from "../../lib/json.js";
const {
  createLogger,
  evaluateGrace,
  teardown,
  onSocketDetach,
  replayPending,
  flushBuffer,
  flushedMessage,
  makeWaitFor,
  BOOT,
  addPending,
  removePending,
} = await import("./connection.js");
const { trackSession, liveSessions } = await import("./registry.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("ws").WebSocket} WebSocket */

/** A minimal LiveSession the lifecycle functions accept, plus handles on its mock fns.
 * @returns {{ ls: LiveSession, closeInbox: ReturnType<typeof mock.fn>, endLog: ReturnType<typeof mock.fn> }} */
function makeLs() {
  const closeInbox = mock.fn();
  const endLog = mock.fn();
  const ls = /** @type {LiveSession} */ (
    /** @type {unknown} */ ({
      id: "sess-1",
      conn: { socket: null, buffer: [] },
      inbox: { close: closeInbox },
      pending: new Map(),
      abort: new AbortController(),
      session: {},
      busy: { value: false },
      send: () => {},
      log: () => {},
      endLog,
      graceTimer: null,
      announced: true,
      done: false,
      resync: () => {},
      lastLine: "",
      runningAgents: 0,
      activitySeq: 0,
    })
  );
  return { ls, closeInbox, endLog };
}

/** A socket double: OPEN, records what it was sent.
 * @returns {{ ws: WebSocket, sent: string[] }} */
function makeSocket() {
  /** @type {string[]} */
  const sent = [];
  const ws = /** @type {WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      send: (/** @type {string} */ s) => sent.push(s),
    })
  );
  return { ws, sent };
}

test("evaluateGrace: detached+idle arms the reaper; attached or busy cancels it", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { ls } = makeLs();
  evaluateGrace(ls); // detached, idle → timer armed
  assert.notEqual(ls.graceTimer, null);
  ls.busy.value = true;
  evaluateGrace(ls); // a turn started mid-grace → timer cancelled, session kept
  assert.equal(ls.graceTimer, null);
  ls.busy.value = false;
  ls.conn.socket = makeSocket().ws;
  evaluateGrace(ls); // attached → no timer either
  assert.equal(ls.graceTimer, null);
  ls.conn.socket = null;
  evaluateGrace(ls, () => false); // nothing holds it open (#192)
  t.mock.timers.tick(75_000); // idle grace expires → teardown fires
  assert.equal(ls.done, true);
  assert.equal(ls.abort.signal.aborted, true);
});

test("evaluateGrace: a held session is not ended at the grace end, it waits again (#192)", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { ls } = makeLs();
  let held = true;
  evaluateGrace(ls, () => held);
  t.mock.timers.tick(75_000);
  assert.equal(ls.done, false, "held: not ended");
  assert.notEqual(ls.graceTimer, null, "held: the timer waits again");
  t.mock.timers.tick(75_000 * 3);
  assert.equal(ls.done, false, "still held after several graces");
  held = false;
  t.mock.timers.tick(75_000);
  assert.equal(ls.done, true, "no longer held: ended at the next grace end");
  assert.equal(ls.graceTimer, null);
});

test("evaluateGrace: a hold check that throws counts as held and does not throw out of the timer (#192)", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { ls } = makeLs();
  evaluateGrace(ls, () => {
    throw new TypeError("board entry is null");
  });
  assert.doesNotThrow(() => {
    t.mock.timers.tick(75_000);
  });
  assert.equal(ls.done, false, "unreadable = held");
  assert.notEqual(ls.graceTimer, null, "the timer waits again");
});

test("evaluateGrace: by default the hold reads the session and the board through the tasks feature", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { useFeatures } = await import("./feature-port.js");
  /** @type {import("./feature-port.js").BoardRead} */
  let board = { ok: true, tasks: [] };
  useFeatures(/** @type {never} */ ({ tasks: { readTasksChecked: () => board } }));
  const asked = makeLs();
  asked.ls.key = "k-asker";
  board = { ok: false };
  evaluateGrace(asked.ls);
  t.mock.timers.tick(75_000);
  assert.equal(asked.ls.done, false, "an unreadable board holds");
  board = { ok: true, tasks: [/** @type {never} */ ({ id: "q", kind: "question", status: "pending", askedBy: "k-asker" })] }; // prettier-ignore
  t.mock.timers.tick(75_000);
  assert.equal(asked.ls.done, false, "its open board question holds");
  board = { ok: true, tasks: [] };
  t.mock.timers.tick(75_000);
  assert.equal(asked.ls.done, true, "nothing holds: ended");
});

test("teardown: settles pending, aborts, idempotent", () => {
  const { ls, closeInbox, endLog } = makeLs();
  /** @type {unknown[]} */
  const replies = [];
  ls.pending.set(1, {
    type: "permission",
    resolve: (/** @type {unknown} */ v) => replies.push(v),
    msg: /** @type {OutMsg} */ ({}),
  });
  ls.pending.set(2, {
    type: "form",
    resolve: (/** @type {unknown} */ v) => replies.push(v),
    msg: /** @type {OutMsg} */ ({}),
  });
  teardown(ls);
  teardown(ls); // second call must be a no-op
  assert.deepEqual(replies, [{ allow: false }, { cancelled: true }]);
  assert.equal(ls.pending.size, 0);
  assert.equal(closeInbox.mock.callCount(), 1);
  assert.equal(endLog.mock.callCount(), 1);
  assert.equal(ls.abort.signal.aborted, true);
});

test("onSocketDetach: nulls the socket only for the CURRENT socket — a stale close is a no-op", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { ls } = makeLs();
  const oldWs = makeSocket().ws;
  const newWs = makeSocket().ws;
  ls.conn.socket = newWs;
  onSocketDetach(oldWs, ls); // stale close from a replaced socket
  assert.equal(ls.conn.socket, newWs);
  assert.equal(ls.graceTimer, null);
  onSocketDetach(newWs, ls); // the real detach
  assert.equal(ls.conn.socket, null);
  assert.notEqual(ls.graceTimer, null);
});

test("waitFor keeps the wire message; replayPending re-sends open cards", async () => {
  /** @type {import("./connection.js").Pending} */
  const pending = new Map();
  /** @type {OutMsg[]} */
  const out = [];
  const waitFor = makeWaitFor((o) => out.push(o), { pending, activitySeq: 0 });
  const p = waitFor("permission", { toolName: "Bash" });
  assert.equal(out.length, 1);
  const { ls } = makeLs();
  ls.pending = pending;
  ls.send = (o) => out.push(o);
  replayPending(ls); // a re-attached client gets the SAME card again
  assert.deepEqual(out[1], out[0]);
  pending.get(1)?.resolve({ allow: true });
  assert.deepEqual(await p, { allow: true });
});

test("flushBuffer: drains in order to an OPEN socket, else leaves the buffer", () => {
  const { ls } = makeLs();
  ls.conn.buffer = /** @type {OutMsg[]} */ ([{ type: "a" }, { type: "b" }]);
  flushBuffer(ls); // no socket → untouched
  assert.equal(ls.conn.buffer.length, 2);
  const { ws, sent } = makeSocket();
  ls.conn.socket = ws;
  flushBuffer(ls);
  assert.deepEqual(
    sent.map((s) => /** @type {{ type: string }} */ (parseJSON(s)).type),
    ["a", "b"],
  );
  assert.equal(ls.conn.buffer.length, 0);
});

/** A pending entry whose resolve records nothing. @returns {import("./connection.js").PendingEntry} */
const entry = () => ({ type: "ask", resolve: () => {}, msg: /** @type {OutMsg} */ ({}) });

test("addPending stores the entry and bumps activitySeq", () => {
  const target = {
    pending: /** @type {import("./connection.js").Pending} */ (new Map()),
    activitySeq: 0,
  };
  const e = entry();
  addPending(target, 7, e);
  assert.equal(target.pending.get(7), e);
  const first = target.activitySeq;
  assert.ok(first > 0);
  addPending(target, 8, entry());
  assert.ok(target.activitySeq > first);
});

test("removePending removes the entry and bumps activitySeq", () => {
  const target = {
    pending: /** @type {import("./connection.js").Pending} */ (new Map()),
    activitySeq: 0,
  };
  addPending(target, 1, entry());
  const before = target.activitySeq;
  removePending(target, 1);
  assert.equal(target.pending.size, 0);
  assert.ok(target.activitySeq > before);
});

test("removePending of an unknown id changes nothing, activitySeq included", () => {
  const target = {
    pending: /** @type {import("./connection.js").Pending} */ (new Map()),
    activitySeq: 0,
  };
  addPending(target, 1, entry());
  const before = target.activitySeq;
  removePending(target, 99);
  assert.equal(target.pending.size, 1);
  assert.equal(target.activitySeq, before);
});

test("makeWaitFor sends the wire message and registers it through addPending", () => {
  const target = {
    pending: /** @type {import("./connection.js").Pending} */ (new Map()),
    activitySeq: 0,
  };
  /** @type {OutMsg[]} */
  const out = [];
  void makeWaitFor((o) => out.push(o), target)("form", { title: "x" });
  assert.deepEqual(out, [{ type: "form", id: 1, title: "x", boot: BOOT }]);
  assert.deepEqual(target.pending.get(1)?.msg, out[0]);
  assert.ok(target.activitySeq > 0);
});

test("makeWaitFor: every card of one waitFor carries the same non-empty boot, equal to BOOT (#115)", () => {
  const target = {
    pending: /** @type {import("./connection.js").Pending} */ (new Map()),
    activitySeq: 0,
  };
  /** @type {Array<OutMsg & { boot?: string }>} */
  const out = [];
  const waitFor = makeWaitFor((o) => out.push(o), target);
  void waitFor("form", { title: "a" });
  void waitFor("ask", { title: "b" });
  assert.equal(out.length, 2);
  assert.equal(typeof BOOT, "string");
  assert.ok(BOOT.length > 0);
  assert.equal(out[0]?.boot, BOOT);
  assert.equal(out[1]?.boot, BOOT);
});

test("replayPending re-sends a card with its boot unchanged (#115)", () => {
  const { ls } = makeLs();
  /** @type {Array<OutMsg & { boot?: string }>} */
  const out = [];
  void makeWaitFor((o) => out.push(o), ls)("permission", { toolName: "Bash" });
  ls.send = (o) => out.push(o);
  replayPending(ls);
  assert.equal(out.length, 2);
  assert.equal(out[1]?.boot, BOOT);
  assert.deepEqual(out[1], out[0]);
});

test("makeWaitFor: a payload carrying its own boot cannot override the server's (#115)", () => {
  const target = {
    pending: /** @type {import("./connection.js").Pending} */ (new Map()),
    activitySeq: 0,
  };
  /** @type {Array<OutMsg & { boot?: string }>} */
  const out = [];
  void makeWaitFor((o) => out.push(o), target)("form", /** @type {never} */ ({ boot: "forged" }));
  assert.equal(out[0]?.boot, BOOT);
  assert.deepEqual(target.pending.get(1)?.msg, out[0]);
});

test("teardown untracks the session, empties pending and bumps activitySeq", () => {
  const { ls } = makeLs();
  trackSession(ls);
  assert.equal(liveSessions().includes(ls), true);
  addPending(ls, 1, entry());
  const before = ls.activitySeq;
  teardown(ls);
  assert.equal(liveSessions().includes(ls), false);
  assert.equal(ls.pending.size, 0);
  assert.ok(ls.activitySeq > before);
});

/** A logger on a detached conn whose stream cannot open, plus a promise for its first warn. */
function failingLogger(/** @type {import("node:test").TestContext} */ t) {
  t.mock.method(console, "log", () => {});
  /** @type {(v?: unknown) => void} */
  let warnedOnce = () => {};
  const warned = new Promise((resolve) => (warnedOnce = resolve));
  const warn = t.mock.method(console, "warn", () => {
    warnedOnce();
  });
  const conn = { socket: null, buffer: /** @type {OutMsg[]} */ ([]) };
  return { logger: createLogger(conn), conn, warn, warned };
}

test("createLogger: a log stream that cannot open warns once and the connection keeps working", async (t) => {
  const { logger, conn, warn, warned } = failingLogger(t);
  logger.send({ type: "status" });
  await warned;
  assert.doesNotThrow(() => {
    logger.log("in", { type: "user_input" });
    logger.send({ type: "status" });
    logger.end();
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0]?.arguments[0]), /session-.*\.ndjson.*ENOENT/);
  assert.equal(conn.buffer.length, 2);
});

test("createLogger: each logger owns its stream, a second one after a failure warns and works too", async (t) => {
  const first = failingLogger(t);
  first.logger.send({ type: "status" });
  await first.warned;
  /** @type {(v?: unknown) => void} */
  let secondWarned = () => {};
  const warned2 = new Promise((resolve) => (secondWarned = resolve));
  first.warn.mock.mockImplementation(() => {
    secondWarned();
  });
  const conn = { socket: null, buffer: /** @type {OutMsg[]} */ ([]) };
  const second = createLogger(conn);
  second.send({ type: "status" });
  await warned2;
  assert.doesNotThrow(() => second.end());
  assert.equal(first.warn.mock.callCount(), 2);
  assert.equal(conn.buffer.length, 1);
});

/** @param {unknown} o @returns {OutMsg} */
const out = (o) => /** @type {OutMsg} */ (o);
/** @param {unknown} o */
const env = (o) =>
  /** @type {{ message: { message: { content: Array<{ type: string }> } } }} */ (o);
const mainEvent = () =>
  out({
    type: "event",
    session_id: "s",
    message: {
      type: "assistant",
      uuid: "u1",
      parent_tool_use_id: null,
      message: {
        id: "msg_1",
        usage: { input_tokens: 3 },
        content: [
          { type: "text", text: "hello" },
          { type: "tool_use", id: "tu1", name: "Read", input: { a: 1 } },
          { type: "text", text: "bye" },
        ],
      },
    },
  });

test("flushedMessage: a main assistant event loses its text blocks, keeps tool_use, ids, usage and envelope", () => {
  const got = flushedMessage(mainEvent());
  assert.deepEqual(got, {
    type: "event",
    session_id: "s",
    message: {
      type: "assistant",
      uuid: "u1",
      parent_tool_use_id: null,
      message: {
        id: "msg_1",
        usage: { input_tokens: 3 },
        content: [{ type: "tool_use", id: "tu1", name: "Read", input: { a: 1 } }],
      },
    },
  });
});

test("flushedMessage: the input object is not mutated", () => {
  const input = mainEvent();
  const clone = structuredClone(input);
  const got = flushedMessage(input);
  assert.notEqual(got, input);
  assert.deepEqual(input, clone);
});

test("flushedMessage: string content comes out as an empty content array", () => {
  const got = env(
    flushedMessage(
      out({ type: "event", message: { type: "user", message: { role: "user", content: "hi" } } }),
    ),
  );
  assert.deepEqual(got.message.message.content, []);
});

test("flushedMessage: sub-agent, tool-only, result, status and tasks come back as the same object", () => {
  const cases = [
    {
      type: "event",
      message: {
        type: "assistant",
        parent_tool_use_id: "toolu_9",
        message: { content: [{ type: "text", text: "sub" }] },
      },
    },
    {
      type: "event",
      message: {
        type: "assistant",
        parent_tool_use_id: null,
        message: { content: [{ type: "tool_use", id: "t", name: "x", input: {} }] },
      },
    },
    { type: "event", message: { type: "result", subtype: "success" } },
    { type: "status", text: "working" },
    { type: "tasks", tasks: [] },
  ].map(out);
  for (const c of cases) assert.equal(flushedMessage(c), c);
});

test("flushedMessage: a buffered history is dropped", () => {
  assert.equal(flushedMessage(out({ type: "history", items: [] })), null);
});

test("flushBuffer sends status, the text-less event and result in order, drops history, empties the buffer", () => {
  const { ls } = makeLs();
  const { ws, sent } = makeSocket();
  ls.conn.socket = ws;
  const result = out({ type: "event", message: { type: "result", subtype: "success" } });
  const status = out({ type: "status", text: "s" });
  ls.conn.buffer = [status, out({ type: "history", items: [] }), mainEvent(), result];
  flushBuffer(ls);
  assert.equal(sent.length, 3);
  const [a, b, c] = sent.map((s) => env(parseJSON(s)));
  assert.deepEqual(a, status);
  assert.deepEqual(
    b?.message.message.content.map((x) => x.type),
    ["tool_use"],
  );
  assert.deepEqual(c, result);
  assert.deepEqual(ls.conn.buffer, []);
});
