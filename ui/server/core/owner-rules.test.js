// The owner's two switches per session (#222): off by default, set and read per SDK session id, a
// click before the id is kept on its own session and saved under its own id, a resume loads them,
// and the file keeps the newest 50 sessions and 20 lines each. Real start path: `run` is a double.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
const PROJ = mkdtempSync(path.join(os.tmpdir(), "xm-owner-rules-"));
process.env.GAME_DIR = PROJ;
import { parseJSON } from "../../lib/json.js";
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const rules = await import("./owner-rules.js");
const { handleConnection } = await import("./session.js");
const { liveSessions } = await import("./registry.js");
const { teardown, buildSessionHooks } = await import("./connection.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {{ type: string, findings?: boolean, design?: boolean, lines?: unknown[] }} Wire */

after(() => {
  rmSync(PROJ, { recursive: true, force: true });
});
beforeEach(() => {
  mock.method(console, "log", () => {});
});
afterEach(() => {
  for (const ls of liveSessions()) teardown(ls);
  mock.restoreAll();
});

/** A fresh project dir per test. */
const dir = () => mkdtempSync(path.join(PROJ, "p-"));

/** The saved file's session ids, oldest first. @param {string} d */
const savedIds = (d) =>
  Object.keys(
    /** @type {{ sessions: object }} */ (
      parseJSON(readFileSync(path.join(d, ".xenomoon", "owner-rules.json"), "utf8"))
    ).sessions,
  );

/** Connect a page on `url` through the real start path; returns its live session and what it was sent.
 * @param {string} url */
function connect(url) {
  /** @type {Wire[]} */
  const sent = [];
  /** @type {Record<string, Array<(arg?: unknown) => void>>} */
  const handlers = {};
  const ws = /** @type {import("ws").WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: (/** @type {string} */ n, /** @type {(arg?: unknown) => void} */ fn) => {
        (handlers[n] ??= []).push(fn);
      },
      send: (/** @type {string} */ s) => sent.push(/** @type {Wire} */ (parseJSON(s))),
      close: () => {},
    })
  );
  handleConnection(ws, /** @type {import("node:http").IncomingMessage} */ ({ url }), () => {});
  const ls = liveSessions().at(-1);
  assert.ok(ls);
  /** @param {object} m */
  const click = (m) => {
    for (const fn of handlers.message ?? []) fn(Buffer.from(JSON.stringify(m)));
  };
  return { ls, sent, click };
}

/** The id hook of a live session (connection.js onSessionId) and its resync. @param {LiveSession} ls */
const hooks = (ls) =>
  buildSessionHooks({ ls, send: ls.send, session: ls.session, runningByTask: new Map() });

test("a new session starts with both switches off and no line", () => {
  const { ls } = connect("/");
  assert.deepEqual(ls.ownerRules, { findings: false, design: false, lines: [] });
  assert.deepEqual(rules.readOwnerRules("never-saved", dir()), rules.defaultRules());
  assert.deepEqual(rules.ownerSwitches({}), { findings: false, design: false });
});

test("set and read: a click on a session with an id is saved, read back and sent as the snapshot", () => {
  const d = dir();
  /** @type {Wire[]} */
  const sent = [];
  const holder = { id: "s-1", ownerRules: rules.defaultRules() };
  rules.setOwnerRules(holder, { findings: true }, (m) => sent.push(/** @type {Wire} */ (m)), d);
  assert.deepEqual(rules.readOwnerRules("s-1", d), { findings: true, design: false, lines: [] });
  assert.deepEqual(rules.ownerSwitches(holder), { findings: true, design: false });
  assert.deepEqual(sent, [{ type: "ownerRules", findings: true, design: false, lines: [] }]);
});

test("a switch the file could not take is not changed: the session and the snapshot keep the old value", () => {
  const d = dir();
  const holder = { id: "s-1", ownerRules: rules.defaultRules() };
  rules.setOwnerRules(holder, { design: true }, () => {}, d);
  /** @type {Wire[]} */
  const sent = [];
  const folder = path.join(d, ".xenomoon");
  chmodSync(folder, 0o500); // the file stays readable, no new file can be written beside it
  try {
    rules.setOwnerRules(holder, { design: false }, (m) => sent.push(/** @type {Wire} */ (m)), d);
  } finally {
    chmodSync(folder, 0o700);
  }
  assert.equal(holder.ownerRules.design, true, "the session keeps the saved value");
  assert.deepEqual(sent, [{ type: "ownerRules", findings: false, design: true, lines: [] }]);
  assert.equal(
    rules.readOwnerRules("s-1", d).design,
    true,
    "what a resume loads is what was shown",
  );
});

test("ownerOnly: the snapshot, the click and the rule's notice; a plain status line is not", () => {
  assert.equal(rules.ownerOnly({ type: "ownerRules" }), true);
  assert.equal(rules.ownerOnly({ type: "owner_rules" }), true);
  assert.equal(rules.ownerOnly({ type: "status", ownerRule: true }), true);
  assert.equal(rules.ownerOnly({ type: "status" }), false);
});

test("two id-less sessions keep their own switches; each is saved under its own id when it comes", () => {
  const a = connect("/");
  const b = connect("/");
  a.click({ type: "owner_rules", findings: true });
  b.click({ type: "owner_rules", design: true });
  assert.deepEqual(rules.ownerSwitches(a.ls), { findings: true, design: false });
  assert.deepEqual(rules.ownerSwitches(b.ls), { findings: false, design: true });
  assert.equal(rules.readOwnerRules("sdk-a").findings, false, "nothing saved before the id");
  hooks(a.ls).onSessionId("sdk-a");
  hooks(b.ls).onSessionId("sdk-b");
  assert.deepEqual(rules.readOwnerRules("sdk-a"), { findings: true, design: false, lines: [] });
  assert.deepEqual(rules.readOwnerRules("sdk-b"), { findings: false, design: true, lines: [] });
  assert.deepEqual(a.sent.filter((m) => m.type === "ownerRules").at(-1), {
    type: "ownerRules",
    findings: true,
    design: false,
    lines: [],
  });
});

test("a resumed session loads its saved switches and lines, and resync sends them to the page", () => {
  rules.saveOwnerRules("sdk-r", {
    findings: false,
    design: true,
    lines: [{ at: "2026-12-19T00:00:00.000Z", text: "one" }],
  });
  const { ls, sent } = connect("/?resume=sdk-r");
  assert.deepEqual(rules.ownerSwitches(ls), { findings: false, design: true });
  hooks(ls).resync();
  assert.deepEqual(sent.at(-1), {
    type: "ownerRules",
    findings: false,
    design: true,
    lines: [{ at: "2026-12-19T00:00:00.000Z", text: "one" }],
  });
});

test("the file keeps the newest 50 sessions and the newest 20 lines of each", () => {
  const d = dir();
  for (let i = 0; i < 52; i++) rules.saveOwnerRules(`s${i}`, rules.defaultRules(), d);
  const ids = savedIds(d);
  assert.equal(ids.length, 50);
  assert.equal(ids[0], "s2");
  assert.equal(ids.at(-1), "s51");
  const holder = { id: "s0", ownerRules: rules.defaultRules(), send: () => {} };
  for (let i = 0; i < 21; i++) rules.addOwnerRuleLine(holder, `line ${i}`, d);
  const lines = rules.readOwnerRules("s0", d).lines.map((l) => l.text);
  assert.equal(lines.length, 20);
  assert.equal(lines[0], "line 1");
  assert.equal(holder.ownerRules.lines.length, 20, "the live session keeps 20 too");
  assert.equal(savedIds(d).at(-1), "s0", "a write makes the session the newest");
});
