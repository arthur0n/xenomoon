// broadcastBoard (#191): a board change with no sending session (the outside landing sweep)
// reaches every tracked live session's page, an attached one on its socket, a detached one in its
// buffer; an untracked one gets nothing.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
import { parseJSON } from "../../lib/json.js";
const { createLogger, broadcastBoard } = await import("./connection.js");
const { trackSession, untrackSession } = await import("./registry.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */

/** @type {Array<{ ls: LiveSession, end: () => void }>} */
let made = [];

afterEach(() => {
  for (const m of made) {
    untrackSession(m.ls);
    m.end();
  }
  made = [];
  mock.restoreAll();
});

/** A tracked session with a socket double (or none: detached). @param {boolean} attached */
function makeSession(attached) {
  mock.method(console, "log", () => {});
  mock.method(console, "warn", () => {});
  /** @type {unknown[]} */
  const sent = [];
  const ws = /** @type {import("ws").WebSocket} */ (
    /** @type {unknown} */ ({ readyState: 1, OPEN: 1, send: (/** @type {string} */ s) => sent.push(parseJSON(s)) }) // prettier-ignore
  );
  const conn = { socket: attached ? ws : null, buffer: /** @type {OutMsg[]} */ ([]) };
  const { end } = createLogger(conn);
  const ls = /** @type {LiveSession} */ (/** @type {unknown} */ ({ conn }));
  trackSession(ls);
  made.push({ ls, end });
  return { ls, conn, sent };
}

const TASKS = /** @type {OutMsg} */ ({ type: "tasks", tasks: [] });

test("broadcastBoard: every tracked session gets the tasks message once; an untracked one none", () => {
  const a = makeSession(true);
  const b = makeSession(false);
  const c = makeSession(true);
  untrackSession(c.ls);
  broadcastBoard(TASKS);
  assert.deepEqual(a.sent, [{ type: "tasks", tasks: [] }]);
  assert.deepEqual(b.conn.buffer, [TASKS]);
  assert.deepEqual(c.sent, []);
});
