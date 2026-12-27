// Autonomous Mode across sessions in connection.js (#156): teardown of the holder hands the one
// check loop on, an `autonomousMode` message reaches every other page once, and the page-only
// resync snapshot at attach does not. Each case reads the loop doubles' calls and what sockets got.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
// A project dir that does not exist: the session log stream cannot open (warned, swallowed below).
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
import { parseJSON } from "../../lib/json.js";
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { createLogger, buildSessionHooks, teardown } = await import("./connection.js");
const { trackSession, untrackSession, liveSessions } = await import("./registry.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("ws").WebSocket} WebSocket */
/** @typedef {{ type: string }} Wire */

/** @type {Array<() => void>} */
let ends = [];

beforeEach(() => {
  mock.method(console, "log", () => {});
  mock.method(console, "warn", () => {});
});
afterEach(() => {
  for (const ls of liveSessions()) untrackSession(ls);
  for (const end of ends) end();
  ends = [];
  mock.restoreAll();
});

/** A tracked session with a logger, a socket double and a loop double (calls recorded).
 * @param {number} [seq] */
function makeSession(seq = 0) {
  /** @type {Wire[]} */
  const sent = [];
  const ws = /** @type {WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      send: (/** @type {string} */ s) => sent.push(/** @type {Wire} */ (parseJSON(s))),
      close: () => {}, // teardown closes an attached page's socket (#156)
    })
  );
  const conn = { socket: ws, buffer: /** @type {OutMsg[]} */ ([]) };
  const { send, end } = createLogger(conn);
  ends.push(end);
  /** @type {string[]} */
  const calls = [];
  let armed = false;
  const loop = {
    arm: () => {
      calls.push("arm");
      armed = true;
    },
    disarm: () => {
      calls.push("disarm");
      armed = false;
    },
    isArmed: () => armed,
  };
  const ls = /** @type {LiveSession} */ (
    /** @type {unknown} */ ({
      conn,
      send,
      done: false,
      activitySeq: seq,
      session: { autonomousLoop: loop, policy: "default" },
      graceTimer: null,
      pending: new Map(),
      inbox: { close: () => {} },
      abort: new AbortController(),
      endLog: () => {},
      id: null,
    })
  );
  trackSession(ls);
  return { ls, conn, send, sent, loop, calls };
}

const MODE = /** @type {OutMsg} */ ({ type: "autonomousMode", payload: /** @type {never} */ ({}) });

test("teardown of the holder arms the other live session with the highest activitySeq, no third", () => {
  const holder = makeSession(5);
  const low = makeSession(1);
  const high = makeSession(9);
  holder.loop.arm();
  holder.calls.length = 0;
  teardown(holder.ls);
  assert.deepEqual(holder.calls, ["disarm"]);
  assert.deepEqual(high.calls, ["arm"]);
  assert.deepEqual(low.calls, []);
});

test("teardown of a session that was not the holder arms nothing", () => {
  const holder = makeSession(5);
  const leaver = makeSession(8);
  const other = makeSession(9);
  holder.loop.arm();
  holder.calls.length = 0;
  teardown(leaver.ls);
  assert.deepEqual(leaver.calls, ["disarm"]);
  assert.deepEqual(holder.calls, []);
  assert.deepEqual(other.calls, []);
});

test("teardown of the holder with no other live session arms nothing", () => {
  const holder = makeSession(5);
  holder.loop.arm();
  teardown(holder.ls);
  assert.deepEqual(holder.calls, ["arm", "disarm"]);
});

test("an autonomousMode message through A's send reaches B's socket exactly once", () => {
  const a = makeSession();
  const b = makeSession();
  a.send(MODE);
  assert.deepEqual(a.sent, [{ type: "autonomousMode", payload: {} }]);
  assert.deepEqual(b.sent, [{ type: "autonomousMode", payload: {} }]);
});

test("the resync snapshot of A's attach sends autonomousMode to A only", () => {
  const a = makeSession();
  const b = makeSession();
  buildSessionHooks({
    ls: a.ls,
    send: a.send,
    session: /** @type {any} */ (a.ls.session),
    runningByTask: new Map(),
  });
  a.ls.resync();
  assert.equal(a.sent.filter((m) => m.type === "autonomousMode").length, 1);
  assert.deepEqual(b.sent, []);
  assert.deepEqual(b.conn.buffer, []);
});
