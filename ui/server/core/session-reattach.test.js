// Drives the real re-attach path: handleConnection(ws, ?resume=<id>) on a hand-built live session
// in the registry. Proves the order hello, session, history (the window), flushed buffer, resync,
// replay.
// No SDK query starts: the live branch returns before runSession. Doubles only, no server, no disk.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
import { parseJSON } from "../../lib/json.js";
const { handleConnection } = await import("./session.js");
const { registerLive } = await import("./registry.js");
const { teardown, BOOT } = await import("./connection.js");
const { readBuildId } = await import("./app-build.js");
const { createTimeline } = await import("../../lib/chat-timeline.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("ws").WebSocket} WebSocket */
/** @typedef {{ type: string, reason?: string, key?: string, id?: string | number, entries: import("../../lib/types.js").ChatEntry[], message: { message: { content: unknown[] } }, buildId?: string | null, boot?: string }} Wire */

const ID = "sess-reattach";
/** @type {LiveSession[]} */
let made = [];

beforeEach(() => {
  mock.method(console, "log", () => {});
});
afterEach(() => {
  for (const ls of made) teardown(ls); // clears the grace timer, drops the registry entry
  made = [];
  mock.restoreAll();
});

/** A socket double: OPEN, records what it was sent and how it was closed. */
function makeSocket() {
  /** @type {Wire[]} */
  const sent = [];
  /** @type {Array<[number, string]>} */
  const closed = [];
  const ws = /** @type {WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: () => {},
      send: (/** @type {string} */ s) => sent.push(/** @type {Wire} */ (parseJSON(s))),
      close: (/** @type {number} */ code, /** @type {string} */ reason) => {
        closed.push([code, reason]);
      },
    })
  );
  return { ws, sent, closed };
}

const mainEvent = () => ({
  type: "event",
  message: {
    type: "assistant",
    parent_tool_use_id: null,
    message: {
      content: [
        { type: "text", text: "hello" },
        { type: "tool_use", id: "tu1", name: "Read", input: {} },
      ],
    },
  },
});

/** A registered live session: 3 window items, buffer [status, main event, result], detached. */
function liveSession() {
  const chat = createTimeline();
  chat.seed([
    { role: "user", text: "one" },
    { role: "assistant", text: "two" },
    { role: "user", text: "three" },
  ]);
  /** @type {LiveSession} */
  const ls = /** @type {LiveSession} */ (
    /** @type {unknown} */ ({
      key: "key-reattach",
      id: ID,
      conn: {
        socket: null,
        buffer: [{ type: "status", text: "s" }, mainEvent(), { type: "result" }],
      },
      inbox: { close: () => {} },
      pending: new Map(),
      abort: new AbortController(),
      session: {},
      busy: { value: false },
      send: (/** @type {any} */ obj) => {
        const s = ls.conn.socket;
        if (s) s.send(JSON.stringify(obj));
      },
      endLog: () => {},
      graceTimer: null,
      announced: true,
      done: false,
      resync: () => {
        ls.send({ type: "marker" });
      },
      lastLine: "",
      runningAgents: 0,
      activitySeq: 0,
      chat,
    })
  );
  made.push(ls);
  registerLive(ID, ls);
  return ls;
}

/** @param {Wire[]} list @param {number} i @returns {Wire} */
function at(list, i) {
  const m = list[i];
  assert.ok(m, `message ${i} missing`);
  return m;
}

const attach = (/** @type {WebSocket} */ ws) => {
  handleConnection(
    ws,
    /** @type {import("node:http").IncomingMessage} */ ({ url: `/?resume=${ID}` }),
  );
};

test("re-attach sends hello, then session, then the timeline's 3 entries, then the buffer as it is, then resync", () => {
  liveSession();
  const { ws, sent } = makeSocket();
  attach(ws);
  const types = sent.map((m) => m.type);
  assert.deepEqual(types, ["hello", "session", "history", "status", "event", "result", "marker"]);
  assert.equal(at(sent, 1).id, ID);
  assert.deepEqual(at(sent, 2).entries.map((e) => [e.kind, e.text, e.seq]), [["user", "one", 1], ["agent", "two", 2], ["user", "three", 3]]); // prettier-ignore
  // a buffered message is sent whole: an entry it carries replaces the same counter on the page (#176)
  assert.deepEqual(at(sent, 4), mainEvent());
});

test("a second re-attach gets the window again and closes the first socket with 4000", () => {
  liveSession();
  const first = makeSocket();
  attach(first.ws);
  const second = makeSocket();
  attach(second.ws);
  assert.equal(at(second.sent, 0).type, "hello");
  assert.equal(at(second.sent, 1).type, "session");
  assert.equal(at(second.sent, 2).type, "history");
  assert.equal(at(second.sent, 2).entries.length, 3);
  assert.deepEqual(first.closed, [[4000, "session re-attached"]]);
});

test("the window sent is a snapshot: a later chat item does not change it", () => {
  const ls = liveSession();
  const { ws, sent } = makeSocket();
  attach(ws);
  const history = at(
    sent,
    sent.findIndex((m) => m.type === "history"),
  );
  ls.chat.stamp({ type: "event", message: { type: "assistant", message: { content: "four" } } });
  assert.equal(history.entries.length, 3);
  assert.equal(ls.chat.entries().length, 4);
});

test("re-attach: hello is the first message and carries the served build id and this run's boot", () => {
  liveSession();
  const { ws, sent } = makeSocket();
  attach(ws);
  assert.deepEqual(at(sent, 0), { type: "hello", buildId: readBuildId(), boot: BOOT });
  assert.equal(sent.filter((m) => m.type === "hello").length, 1);
});

test("re-attach with an open card: hello comes before session, buffer, resync and the replayed card", () => {
  const ls = liveSession();
  const card = { type: "ask", id: 7, boot: BOOT };
  ls.pending.set(7, { type: "ask", resolve: () => {}, msg: card });
  const { ws, sent } = makeSocket();
  attach(ws);
  const types = sent.map((m) => m.type);
  assert.deepEqual(types, [
    "hello",
    "session",
    "history",
    "status",
    "event",
    "result",
    "marker",
    "ask",
  ]);
  assert.equal(at(sent, 7).id, 7);
});

test("re-attach tells the page its key with the session id", () => {
  liveSession();
  const { ws, sent } = makeSocket();
  attach(ws);
  assert.deepEqual(at(sent, 1), { type: "session", id: ID, key: "key-reattach" });
});

test("a re-attach over an attached socket: the old page gets session_closed replaced, then close 4000", () => {
  liveSession();
  /** @type {string[]} */
  const order = [];
  const first = makeSocket();
  const send = first.ws.send.bind(first.ws);
  const close = first.ws.close.bind(first.ws);
  first.ws.send = (/** @type {string} */ s) => {
    order.push(`send:${/** @type {{ type: string }} */ (parseJSON(s)).type}`);
    send(s);
  };
  first.ws.close = (/** @type {number} */ code, /** @type {string} */ why) => {
    order.push(`close:${code}`);
    close(code, why);
  };
  attach(first.ws);
  order.length = 0;
  attach(makeSocket().ws);
  assert.deepEqual(order, ["send:session_closed", "close:4000"]);
  assert.deepEqual(first.sent.at(-1), { type: "session_closed", reason: "replaced" });
  assert.deepEqual(first.closed, [[4000, "session re-attached"]]);
});
