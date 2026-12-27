// A live session's random `key` (#156): a UUID set at creation, distinct, unchanged by a re-attach.
// No SDK query starts: `run` is a stub. Doubles only.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
const { handleConnection } = await import("./session.js");
const { registerLive, liveSessions } = await import("./registry.js");
const { teardown } = await import("./connection.js");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => {
  for (const ls of liveSessions()) teardown(ls);
  mock.restoreAll();
});

const socket = () =>
  /** @type {import("ws").WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: () => {},
      send: () => {},
      close: () => {},
    })
  );
/** @param {string} [resume] */
const connect = (resume) => {
  mock.method(console, "log", () => {});
  const url = resume ? `/?resume=${resume}` : "/";
  handleConnection(
    socket(),
    /** @type {import("node:http").IncomingMessage} */ ({ url }),
    () => {},
  );
};

test("a new session gets a UUID key; two sessions get different keys", () => {
  connect();
  connect();
  const [a, b] = liveSessions();
  assert.match(a?.key ?? "", UUID);
  assert.match(b?.key ?? "", UUID);
  assert.notEqual(a?.key, b?.key);
});

test("the key is unchanged after a re-attach", () => {
  connect();
  const ls = liveSessions()[0];
  assert.ok(ls);
  const before = ls.key;
  ls.id = "sess-key";
  registerLive("sess-key", ls);
  connect("sess-key");
  assert.equal(liveSessions().length, 1);
  assert.equal(liveSessions()[0]?.key, before);
});
