// startSession with no socket (#168, continue after a restart): the session is built detached, runs,
// has its idle grace armed at birth, and a later `?resume=<id>` connect re-attaches to it instead of
// building a second one. `run` is a double: no SDK query starts.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { parseJSON } from "../../lib/json.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { handleConnection, startSession } = await import("./session.js");
const { liveSessions } = await import("./registry.js");
const { teardown } = await import("./connection.js");
const { hashKey } = await import("./key-hash.js");

afterEach(() => {
  for (const ls of liveSessions()) teardown(ls);
  mock.restoreAll();
});

test("a session started with no socket runs detached, listed, with the idle grace armed", () => {
  mock.method(console, "log", () => {});
  /** @type {Array<string | null>} */
  const runs = [];
  const ls = startSession({ resumeId: "sess-detached" }, (deps) => void runs.push(deps.resumeId));
  assert.deepEqual(runs, ["sess-detached"]);
  assert.equal(ls.conn.socket, null);
  assert.ok(ls.graceTimer, "the idle grace is armed at creation");
  assert.ok(liveSessions().includes(ls));
  assert.deepEqual(ls.conn.buffer, [], "no hello or session message is buffered for a page");
});

test("a ?resume=<id> connect right after the start (no SDK id yet) re-attaches, no second session", () => {
  mock.method(console, "log", () => {});
  const ls = startSession({ resumeId: "sess-later" }, () => {});
  const count = liveSessions().length;
  /** @type {unknown[]} */
  const runs = [];
  const ws = /** @type {import("ws").WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: () => {},
      send: () => {},
      close: () => {},
    })
  );
  const req = /** @type {import("node:http").IncomingMessage} */ ({
    url: "/?resume=sess-later&tab=t1&takeover=1",
  });
  handleConnection(ws, req, () => void runs.push(1));
  assert.deepEqual(runs, []);
  assert.equal(liveSessions().length, count);
  assert.equal(ls.conn.socket, ws);
  assert.equal(ls.graceTimer, null, "attached: the grace is cancelled");
});

/** A tab that stayed open through the restart reconnects to `id` with no takeover, sending
 * `key` (none when null). @param {string} id @param {string | null} key
 * @returns {{ ws: import("ws").WebSocket, closed: boolean }} */
function reconnectTab(id, key) {
  /** @type {Array<{ type: string }>} */
  const sent = [];
  const ws = /** @type {import("ws").WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: () => {},
      send: (/** @type {string} */ s) =>
        void sent.push(/** @type {{ type: string }} */ (parseJSON(s))),
      close: () => {},
    })
  );
  const keyPart = key === null ? "" : `session=${key}&`;
  const req = /** @type {import("node:http").IncomingMessage} */ ({
    url: `/?${keyPart}resume=${id}&tab=t-open`,
  });
  handleConnection(ws, req, () => {});
  return { ws, closed: sent.some((m) => m.type === "session_closed") };
}

const OLD_KEY = "11111111-1111-4111-8111-111111111111";

test("a tab reconnect with the key the session had before the restart attaches (#312)", () => {
  mock.method(console, "log", () => {});
  const ls = startSession({ resumeId: "sess-right", keyHash: hashKey(OLD_KEY) }, () => {});
  const tab = reconnectTab("sess-right", OLD_KEY);
  assert.equal(ls.conn.socket, tab.ws, "the tab that stayed open gets the session");
  assert.equal(tab.closed, false);
});

test("a tab reconnect with a wrong key or no key to a resumed session no tab holds is refused (#312)", () => {
  mock.method(console, "log", () => {});
  const ls = startSession({ resumeId: "sess-wrong", keyHash: hashKey(OLD_KEY) }, () => {});
  const wrong = reconnectTab("sess-wrong", "22222222-2222-4222-8222-222222222222");
  const none = reconnectTab("sess-wrong", null);
  assert.deepEqual([wrong.closed, none.closed], [true, true]);
  assert.equal(ls.conn.socket, null);
});

test("a session resumed from an old pause.json (no key hash) takes no reconnect without takeover (#312)", () => {
  mock.method(console, "log", () => {});
  const ls = startSession({ resumeId: "sess-old" }, () => {});
  const tab = reconnectTab("sess-old", OLD_KEY);
  assert.equal(tab.closed, true);
  assert.equal(ls.conn.socket, null);
});
