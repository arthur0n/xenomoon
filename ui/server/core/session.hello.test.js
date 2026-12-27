// The fresh-start path of handleConnection (no live session to re-attach): the first message the
// page gets is `hello {buildId, boot}`, sent before the session starts (resync, status, history).
// The session start is a double (handleConnection's `run`), so no SDK query starts.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
import { parseJSON } from "../../lib/json.js";
const { handleConnection } = await import("./session.js");
const { teardown, BOOT } = await import("./connection.js");
const { readBuildId } = await import("./app-build.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("ws").WebSocket} WebSocket */
/** @typedef {{ type: string, buildId?: string | null, boot?: string }} Wire */
/** @typedef {{ ls: LiveSession, send: (obj: Record<string, unknown>) => void }} RunDeps */

/** @type {LiveSession[]} */
let made = [];

beforeEach(() => {
  mock.method(console, "log", () => {});
  mock.method(console, "warn", () => {});
});
afterEach(() => {
  for (const ls of made) teardown(ls); // closes the log, drops the status tracking
  made = [];
  mock.restoreAll();
});

/** Open a fresh connection on an OPEN socket double; `run` stands in for runSession.
 * @param {(deps: RunDeps, sent: Wire[]) => void} run */
function connect(run) {
  /** @type {Wire[]} */
  const sent = [];
  const ws = /** @type {WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: () => {},
      send: (/** @type {string} */ s) => sent.push(/** @type {Wire} */ (parseJSON(s))),
      close: () => {},
    })
  );
  const req = /** @type {import("node:http").IncomingMessage} */ ({ url: "/" });
  handleConnection(ws, req, (deps) => {
    made.push(deps.ls);
    run(/** @type {RunDeps} */ (/** @type {unknown} */ (deps)), sent);
  });
  return sent;
}

test("fresh start: hello is the first message, before anything the session sends", () => {
  const sent = connect(({ send }) => {
    send({ type: "policy", value: "x" });
    send({ type: "status", text: "session starting" });
  });
  assert.deepEqual(
    sent.map((m) => m.type),
    ["hello", "session", "policy", "status"],
  );
});

test("fresh start: hello is already sent when the session starts, with the build id and boot", () => {
  /** @type {Wire[]} */
  let atStart = [];
  /** @type {string} */
  let key = "";
  connect((deps, sent) => {
    atStart = [...sent];
    key = deps.ls.key;
  });
  assert.deepEqual(atStart, [
    { type: "hello", buildId: readBuildId(), boot: BOOT },
    { type: "session", id: null, key },
  ]);
});
