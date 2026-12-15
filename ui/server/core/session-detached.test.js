// startSession with no socket (#168, continue after a restart): the session is built detached, runs,
// has its idle grace armed at birth, and a later `?resume=<id>` connect re-attaches to it instead of
// building a second one. `run` is a double: no SDK query starts.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, after, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.GAME_DIR = path.join(os.tmpdir(), `xenomoon-no-project-${process.pid}-${Date.now()}`);
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { handleConnection, startSession } = await import("./session.js");
const { liveSessions } = await import("./registry.js");
const { teardown } = await import("./connection.js");

afterEach(() => {
  for (const ls of liveSessions()) teardown(ls);
  mock.restoreAll();
});
after(() => {
  rmSync(/** @type {string} */ (process.env.GAME_DIR), { recursive: true, force: true });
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
