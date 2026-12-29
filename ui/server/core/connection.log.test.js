// The session log (#222): the owner's switches snapshot, his click and the rule's chat notice
// never reach .xenomoon/logs/session-*.ndjson (an agent can read that file); a plain status line
// still does. Its own file: connection.test.js runs with a log dir that cannot open.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { once } from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
const PROJ = testTempDir("xm-session-log-");
process.env.GAME_DIR = PROJ;
const { LOG_DIR } = await import("./config.js");
const { createLogger, teardown } = await import("./connection.js");
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { handleConnection } = await import("./session.js");
const { liveSessions } = await import("./registry.js");
const { parseJSON } = await import("../../lib/json.js");

/** An open socket double that keeps the parsed messages it was sent.
 * @returns {{ ws: import("ws").WebSocket, sent: Array<{ type: string, key?: string }> }} */
function socket() {
  /** @type {Array<{ type: string, key?: string }>} */
  const sent = [];
  const ws = /** @type {import("ws").WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: () => {},
      send: (/** @type {string} */ s) => void sent.push(/** @type {{ type: string }} */ (parseJSON(s))), // prettier-ignore
      close: () => {},
    })
  );
  return { ws, sent };
}

/** @param {string} url @param {import("ws").WebSocket} ws */
const connect = (url, ws) => {
  handleConnection(ws, /** @type {import("node:http").IncomingMessage} */ ({ url }), () => {});
};

test("the session message is logged without the key, on the start and on a reattach; the socket gets the key (#312)", async (t) => {
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  mkdirSync(LOG_DIR, { recursive: true });
  const before = new Set(readdirSync(LOG_DIR));
  const first = socket();
  connect("/?tab=tab-a&takeover=1", first.ws);
  const ls = liveSessions().at(-1);
  assert.ok(ls);
  const again = socket();
  connect(`/?session=${ls.key}&tab=tab-a`, again.ws);
  for (const s of [first, again]) {
    assert.equal(s.sent.find((m) => m.type === "session")?.key, ls.key, "the socket gets the key");
  }
  /** @type {() => unknown} */
  const endLog = ls.endLog; // createLogger's end: it returns the log stream
  await once(/** @type {import("node:stream").Writable} */ (endLog()), "finish");
  teardown(ls);
  const file = readdirSync(LOG_DIR).find((f) => f.startsWith("session-") && !before.has(f));
  assert.ok(file);
  const lines = readFileSync(path.join(LOG_DIR, file), "utf8").trim().split("\n");
  const logged = lines
    .map((l) => /** @type {{ type: string, key?: string }} */ (parseJSON(l)))
    .filter((m) => m.type === "session");
  assert.equal(logged.length, 2, "the start's and the reattach's session messages are logged");
  assert.ok(logged.every((m) => !("key" in m)));
  assert.doesNotMatch(lines.join("\n"), new RegExp(ls.key));
});

test("createLogger: ownerRules, owner_rules and the rule's notice stay out of the log; a status line is written", async (t) => {
  t.mock.method(console, "log", () => {});
  mkdirSync(LOG_DIR, { recursive: true });
  const earlier = new Set(readdirSync(LOG_DIR));
  const logger = createLogger({ socket: null, buffer: [] });
  logger.send({ type: "ownerRules", findings: true, design: true, lines: [] });
  logger.log("in", { type: "owner_rules", findings: true });
  logger.send({ type: "status", text: "#84 Design: answered by your rule", ownerRule: true });
  logger.send({ type: "status", text: "plain line" });
  // #176: an owner-only chat entry carried by any message is dropped from the log copy
  const owned = { at: 1, seq: 1, kind: "banner", text: "secret owner note", owner: true };
  logger.log("out", { type: "history", entries: [owned, { at: 1, seq: 2, kind: "banner", text: "kept note" }] }); // prettier-ignore
  await once(logger.end(), "finish");
  const file = readdirSync(LOG_DIR).find((f) => f.startsWith("session-") && !earlier.has(f));
  assert.ok(file);
  const text = readFileSync(path.join(LOG_DIR, file), "utf8");
  assert.match(text, /plain line/);
  assert.match(text, /kept note/);
  assert.doesNotMatch(text, /ownerRules|owner_rules|your rule|ownerRule|secret owner note/);
});
