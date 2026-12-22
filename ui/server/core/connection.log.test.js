// The session log (#222): the owner's switches snapshot, his click and the rule's chat notice
// never reach .xenomoon/logs/session-*.ndjson (an agent can read that file); a plain status line
// still does. Its own file: connection.test.js runs with a log dir that cannot open.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { once } from "node:events";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
const PROJ = mkdtempSync(path.join(os.tmpdir(), "xm-session-log-"));
process.env.GAME_DIR = PROJ;
const { LOG_DIR } = await import("./config.js");
const { createLogger } = await import("./connection.js");

after(() => {
  rmSync(PROJ, { recursive: true, force: true });
});

test("createLogger: ownerRules, owner_rules and the rule's notice stay out of the log; a status line is written", async (t) => {
  t.mock.method(console, "log", () => {});
  mkdirSync(LOG_DIR, { recursive: true });
  const logger = createLogger({ socket: null, buffer: [] });
  logger.send({ type: "ownerRules", findings: true, design: true, lines: [] });
  logger.log("in", { type: "owner_rules", findings: true });
  logger.send({ type: "status", text: "#84 Design: answered by your rule", ownerRule: true });
  logger.send({ type: "status", text: "plain line" });
  // #176: an owner-only chat entry carried by any message is dropped from the log copy
  const owned = { at: 1, seq: 1, kind: "banner", text: "secret owner note", owner: true };
  logger.log("out", { type: "history", entries: [owned, { at: 1, seq: 2, kind: "banner", text: "kept note" }] }); // prettier-ignore
  await once(logger.end(), "finish");
  const file = readdirSync(LOG_DIR).find((f) => f.startsWith("session-"));
  assert.ok(file);
  const text = readFileSync(path.join(LOG_DIR, file), "utf8");
  assert.match(text, /plain line/);
  assert.match(text, /kept note/);
  assert.doesNotMatch(text, /ownerRules|owner_rules|your rule|ownerRule|secret owner note/);
});
