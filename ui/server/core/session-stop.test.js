// stopSession / stopSessionByKey (#156): the page gets `session_closed` "stopped", then its socket
// closes; open cards settle; the abort signal fires; the session leaves both registries; a later
// close event of the old socket neither detaches nor re-arms anything. Real start path, `run` double.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
import { parseJSON } from "../../lib/json.js";
const { handleConnection } = await import("./session.js");
const { registerLive, getLive, liveSessions } = await import("./registry.js");
const { teardown, stopSession, stopSessionByKey } = await import("./connection.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("ws").WebSocket} WebSocket */

beforeEach(() => {
  mock.method(console, "log", () => {});
});
afterEach(() => {
  for (const ls of liveSessions()) teardown(ls);
  mock.restoreAll();
});

/** A live session on an OPEN socket double. `events` records sends and closes in order;
 * `fire(name)` runs the handlers the server registered with `ws.on(name, …)`. */
function start() {
  /** @type {string[]} */
  const events = [];
  /** @type {Record<string, Array<() => void>>} */
  const handlers = {};
  const ws = /** @type {WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: (/** @type {string} */ name, /** @type {() => void} */ fn) => {
        (handlers[name] ??= []).push(fn);
      },
      send: (/** @type {string} */ s) => {
        const m = /** @type {{ type: string, reason?: string }} */ (parseJSON(s));
        events.push(m.reason ? `${m.type}:${m.reason}` : m.type);
      },
      close: (/** @type {number | undefined} */ code) => {
        events.push(`close:${code}`);
      },
    })
  );
  handleConnection(ws, /** @type {import("node:http").IncomingMessage} */ ({ url: "/" }), () => {});
  const ls = liveSessions().at(-1);
  assert.ok(ls);
  ls.id = "sess-stop";
  registerLive("sess-stop", ls);
  events.length = 0;
  return {
    ls,
    events,
    fire: (/** @type {string} */ name) => {
      for (const f of handlers[name] ?? []) f();
    },
  };
}

test("stopSession: session_closed stopped first, then the socket close; session untracked and gone from the live map", () => {
  const { ls, events } = start();
  stopSession(ls);
  assert.deepEqual(events, ["session_closed:stopped", "close:1000"]);
  assert.equal(liveSessions().includes(ls), false);
  assert.equal(getLive("sess-stop"), undefined);
  assert.equal(ls.conn.socket, null);
});

test("stopSession: the abort signal is aborted and an open card is settled (cancelled)", () => {
  const { ls } = start();
  /** @type {unknown[]} */
  const settled = [];
  ls.pending.set(5, {
    type: "ask",
    resolve: (/** @type {unknown} */ v) => settled.push(v),
    msg: /** @type {never} */ ({ type: "ask", id: 5 }),
  });
  stopSession(ls);
  assert.equal(ls.abort.signal.aborted, true);
  assert.deepEqual(settled, [{ cancelled: true }]);
  assert.equal(ls.pending.size, 0);
});

test("stopSession: the old socket's later close event detaches nothing and arms no timer", () => {
  const { ls, fire } = start();
  stopSession(ls);
  const timers = mock.method(globalThis, "setTimeout", () => 0);
  fire("close");
  assert.equal(timers.mock.callCount(), 0);
  assert.equal(ls.graceTimer, null);
  assert.equal(ls.conn.socket, null);
  assert.equal(liveSessions().includes(ls), false);
});

test("stopSessionByKey: true and the session stopped for a live key; false for an unknown key, nothing stopped", () => {
  const { ls, events } = start();
  const other = start();
  assert.equal(stopSessionByKey("no-such-key"), false);
  assert.deepEqual(events, []);
  assert.equal(stopSessionByKey(ls.key), true);
  assert.deepEqual(events, ["session_closed:stopped", "close:1000"]);
  assert.equal(liveSessions().includes(ls), false);
  assert.equal(liveSessions().includes(other.ls), true);
  assert.equal(stopSessionByKey(ls.key), false); // already gone
});

test("stopSession on a detached session (no socket) still ends it without sending", () => {
  const { ls, events } = start();
  ls.conn.socket = null;
  stopSession(ls);
  assert.deepEqual(events, []);
  assert.equal(ls.abort.signal.aborted, true);
  assert.equal(liveSessions().includes(ls), false);
});

test("teardown of a session whose page is still attached: exactly one session_closed gone, then the close; the socket is detached", () => {
  const { ls, events } = start();
  teardown(ls);
  assert.deepEqual(events, ["session_closed:gone", "close:1000"]);
  assert.equal(ls.conn.socket, null);
  teardown(ls); // idempotent: the page is not told twice
  assert.deepEqual(events, ["session_closed:gone", "close:1000"]);
});

test("stopSession: the page gets exactly one session_closed in total, and its reason is stopped", () => {
  const { ls, events } = start();
  stopSession(ls);
  assert.deepEqual(
    events.filter((e) => e.startsWith("session_closed")),
    ["session_closed:stopped"],
  );
});
