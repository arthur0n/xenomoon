// The board fan-out of createLogger's `send` (#156): a `tasks` message from one session also reaches
// every other tracked session through that session's own page delivery; the resync snapshot is
// page-only. Each case reads what the sockets and buffers really received.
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
const { createLogger, buildSessionHooks } = await import("./connection.js");
const { trackSession, untrackSession } = await import("./registry.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("ws").WebSocket} WebSocket */
/** @typedef {{ type: string }} Wire */

/** @type {Array<{ ls: LiveSession, end: () => void }>} */
let made = [];

beforeEach(() => {
  mock.method(console, "log", () => {});
  mock.method(console, "warn", () => {});
});
afterEach(() => {
  for (const m of made) {
    untrackSession(m.ls);
    m.end();
  }
  made = [];
  mock.restoreAll();
});

/** A session with its own logger, socket double (or none: detached) and buffer, tracked.
 * @param {{ attached?: boolean }} [opts] */
function makeSession({ attached = true } = {}) {
  /** @type {Wire[]} */
  const sent = [];
  const ws = /** @type {WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      send: (/** @type {string} */ s) => sent.push(/** @type {Wire} */ (parseJSON(s))),
    })
  );
  const conn = { socket: attached ? ws : null, buffer: /** @type {OutMsg[]} */ ([]) };
  const { send, end } = createLogger(conn);
  const ls = /** @type {LiveSession} */ (/** @type {unknown} */ ({ conn, send }));
  trackSession(ls);
  made.push({ ls, end });
  return { ls, conn, send, sent };
}

const TASKS = /** @type {OutMsg} */ ({ type: "tasks", tasks: [] });

test("A1: a tasks message through A's send reaches B's socket once and A's socket once", () => {
  const a = makeSession();
  const b = makeSession();
  a.send(TASKS);
  assert.deepEqual(a.sent, [{ type: "tasks", tasks: [] }]);
  assert.deepEqual(b.sent, [{ type: "tasks", tasks: [] }]);
});

test("A2: a detached B gets the tasks message in its buffer, nothing on a socket", () => {
  const a = makeSession();
  const b = makeSession({ attached: false });
  a.send(TASKS);
  assert.deepEqual(b.conn.buffer, [TASKS]);
  assert.deepEqual(a.conn.buffer, []);
});

test("A3: a message that is not tasks does not reach B (socket and buffer stay empty)", () => {
  const a = makeSession();
  const b = makeSession();
  const c = makeSession({ attached: false });
  a.send({ type: "status", text: "hi" });
  // A's own page gets it, with its chat entry stamped by A's deliver (#176)
  const [own] = /** @type {{ type?: string, text?: string, entries?: { kind: string }[] }[]} */ (a.sent); // prettier-ignore
  assert.deepEqual([own?.type, own?.text, own?.entries?.map((e) => e.kind)], ["status", "hi", ["banner"]]); // prettier-ignore
  assert.equal(a.sent.length, 1);
  assert.deepEqual(b.sent, []);
  assert.deepEqual(c.conn.buffer, []);
});

test("A4: resync of A sends its tasks snapshot to A only; B's socket gets nothing", () => {
  const a = makeSession();
  const b = makeSession();
  buildSessionHooks({
    ls: a.ls,
    send: a.send,
    session: /** @type {any} */ ({ policy: "default" }),
    runningByTask: new Map(),
  });
  a.ls.resync();
  assert.ok(a.sent.some((m) => m.type === "tasks"));
  assert.ok(a.sent.length >= 2);
  assert.deepEqual(b.sent, []);
  assert.deepEqual(b.conn.buffer, []);
});

test("A5: a session that is no longer tracked gets nothing", () => {
  const a = makeSession();
  const b = makeSession();
  const c = makeSession({ attached: false });
  untrackSession(b.ls);
  untrackSession(c.ls);
  a.send(TASKS);
  assert.deepEqual(a.sent, [{ type: "tasks", tasks: [] }]);
  assert.deepEqual(b.sent, []);
  assert.deepEqual(c.conn.buffer, []);
});
