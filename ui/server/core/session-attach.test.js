// handleConnection's attach rules for `?session=<key>` and `?resume=<id>` (#156): a live key
// re-attaches, an unknown key is refused with `session_closed` "gone" and no session, the key wins
// over the id, and the page is told its key. `run` is a double: no SDK query starts.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
import { parseJSON } from "../../lib/json.js";
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { handleConnection } = await import("./session.js");
const { registerLive, dropLive, liveSessions } = await import("./registry.js");
const { teardown, buildSessionHooks } = await import("./connection.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("ws").WebSocket} WebSocket */
/** @typedef {{ type: string, id?: string | null, key?: string, reason?: string }} Wire */

beforeEach(() => {
  mock.method(console, "log", () => {});
});
afterEach(() => {
  for (const ls of liveSessions()) teardown(ls);
  mock.restoreAll();
});

/** An OPEN socket double that records what it was sent and how it was closed. */
function makeSocket() {
  /** @type {Wire[]} */
  const sent = [];
  /** @type {Array<[number | undefined, string | undefined]>} */
  const closed = [];
  /** @type {Record<string, Array<(arg?: unknown) => void>>} */
  const handlers = {};
  const ws = /** @type {WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: (/** @type {string} */ name, /** @type {(arg?: unknown) => void} */ fn) => {
        (handlers[name] ??= []).push(fn);
      },
      send: (/** @type {string} */ s) => sent.push(/** @type {Wire} */ (parseJSON(s))),
      close: (/** @type {number | undefined} */ code, /** @type {string | undefined} */ why) => {
        closed.push([code, why]);
      },
    })
  );
  return { ws, sent, closed, handlers };
}

/** Connect on `url`; returns the socket double and the `run` calls (their resume ids).
 * @param {string} url */
function connect(url) {
  const s = makeSocket();
  /** @type {Array<string | null | undefined>} */
  const runs = [];
  handleConnection(s.ws, /** @type {import("node:http").IncomingMessage} */ ({ url }), (deps) => {
    runs.push(deps.resumeId);
  });
  return { ...s, runs };
}

/** A fresh session through the real start path, with its SDK id registered when `id` is given.
 * @param {string | null} id @returns {LiveSession} */
function liveSession(id) {
  connect("/");
  const ls = liveSessions().at(-1);
  assert.ok(ls);
  if (id) {
    ls.id = id;
    registerLive(id, ls);
  }
  return ls;
}

test("?session=<unknown>: session_closed gone, socket closed, run never called, no session tracked", () => {
  const before = liveSessions().length;
  const c = connect("/?session=no-such-key");
  assert.deepEqual(c.sent, [{ type: "session_closed", reason: "gone" }]);
  assert.equal(c.closed.length, 1);
  assert.deepEqual(c.runs, []);
  assert.equal(liveSessions().length, before);
});

test("?session=<live key> re-attaches: no run, no new session, the page gets its key", () => {
  const ls = liveSession(null);
  const count = liveSessions().length;
  const c = connect(`/?session=${ls.key}`);
  assert.deepEqual(c.runs, []);
  assert.equal(liveSessions().length, count);
  assert.equal(ls.conn.socket, c.ws);
  assert.equal(c.sent[0]?.type, "hello");
  assert.deepEqual(c.sent[1], { type: "session", id: null, key: ls.key });
  assert.deepEqual(c.closed, []);
});

test("?session=<unknown>&resume=x starts a session that resumes x", () => {
  const before = liveSessions().length;
  const c = connect("/?session=no-such-key&resume=x");
  assert.deepEqual(c.runs, ["x"]);
  assert.equal(liveSessions().length, before + 1);
  assert.equal(
    c.sent.some((m) => m.type === "session_closed"),
    false,
  );
});

test("both given and both live: the key wins over the resume id", () => {
  const byKey = liveSession("sess-by-key");
  const byId = liveSession("sess-by-id");
  const c = connect(`/?session=${byKey.key}&resume=sess-by-id`);
  assert.deepEqual(c.runs, []);
  assert.equal(byKey.conn.socket, c.ws);
  assert.notEqual(byId.conn.socket, c.ws);
});

test("a fresh start tells the page its key, with id null, right after hello", () => {
  const c = connect("/");
  const ls = liveSessions().at(-1);
  assert.deepEqual(
    c.sent.map((m) => m.type),
    ["hello", "session"],
  );
  assert.deepEqual(c.sent[1], { type: "session", id: null, key: ls?.key });
});

test("a fresh start that resumes x tells the page x and its key", () => {
  const c = connect("/?resume=x");
  assert.deepEqual(c.sent[1], { type: "session", id: "x", key: liveSessions().at(-1)?.key });
});

test("onSessionId announces the SDK id together with the session's key, once", () => {
  const ls = /** @type {LiveSession} */ (
    /** @type {unknown} */ ({ key: "key-hook", id: null, announced: false })
  );
  /** @type {Array<Record<string, unknown>>} */
  const sent = [];
  const { onSessionId } = buildSessionHooks({
    ls,
    send: (m) => sent.push(/** @type {Record<string, unknown>} */ (m)),
    session: /** @type {never} */ ({}),
    runningByTask: new Map(),
  });
  onSessionId("sess-hook");
  onSessionId("sess-hook");
  dropLive("sess-hook");
  assert.deepEqual(sent, [{ type: "session", id: "sess-hook", key: "key-hook" }]);
});

test("another tab reconnecting without takeover gets replaced; the owner tab keeps the session (#192)", () => {
  const owner = connect("/?tab=tab-a&takeover=1");
  const ls = liveSessions().at(-1);
  assert.ok(ls);
  const other = connect(`/?session=${ls.key}&tab=tab-b`);
  assert.deepEqual(other.sent, [{ type: "session_closed", reason: "replaced" }]);
  assert.equal(other.closed.length, 1);
  assert.equal(ls.conn.socket, owner.ws, "the owner's socket stays bound");
  assert.deepEqual(owner.closed, []);
});

test("takeover=1 from another tab takes the session; the earlier page gets replaced (#192)", () => {
  const owner = connect("/?tab=tab-a&takeover=1");
  const ls = liveSessions().at(-1);
  assert.ok(ls);
  const other = connect(`/?session=${ls.key}&tab=tab-b&takeover=1`);
  assert.equal(ls.conn.socket, other.ws);
  assert.deepEqual(owner.sent.at(-1), { type: "session_closed", reason: "replaced" });
  // tab-b is the owner now: tab-a's background reconnect is refused.
  const back = connect(`/?session=${ls.key}&tab=tab-a`);
  assert.deepEqual(back.sent, [{ type: "session_closed", reason: "replaced" }]);
  assert.equal(ls.conn.socket, other.ws);
});

test("the owner tab re-attaches without takeover (#192)", () => {
  connect("/?tab=tab-a&takeover=1");
  const ls = liveSessions().at(-1);
  assert.ok(ls);
  const again = connect(`/?session=${ls.key}&tab=tab-a`);
  assert.equal(ls.conn.socket, again.ws);
  assert.deepEqual(again.sent[1], { type: "session", id: null, key: ls.key });
});

test("two tabs resume one session: one run, the second tab gets replaced (#312)", () => {
  const first = connect("/?resume=x&session=no-key-1&tab=tab-a&takeover=1");
  const second = connect("/?resume=x&session=no-key-2&tab=tab-b");
  assert.deepEqual([...first.runs, ...second.runs], ["x"], "one run for the session");
  assert.deepEqual(second.sent, [{ type: "session_closed", reason: "replaced" }]);
  assert.deepEqual(first.closed, []);
});

test("a page that sends no tab takes over as before (#192)", () => {
  const owner = connect("/?tab=tab-a&takeover=1");
  const ls = liveSessions().at(-1);
  assert.ok(ls);
  const old = connect(`/?session=${ls.key}`);
  assert.equal(ls.conn.socket, old.ws);
  assert.deepEqual(owner.sent.at(-1), { type: "session_closed", reason: "replaced" });
});

test("a session marked done with its page still bound takes no message: nothing handled, sent or armed", () => {
  const c = connect("/");
  const ls = liveSessions().at(-1);
  assert.ok(ls);
  /** @type {string[]} */
  const calls = [];
  ls.session.autonomousLoop = {
    arm: () => void calls.push("arm"),
    disarm: () => void calls.push("disarm"),
    isArmed: () => false,
  };
  /** @type {unknown[]} */
  const pushed = [];
  const realInbox = ls.inbox;
  ls.inbox = /** @type {never} */ ({ push: (/** @type {unknown} */ m) => void pushed.push(m), close: () => {} }); // prettier-ignore
  c.sent.length = 0;
  ls.done = true; // ended, its socket not yet closed
  try {
    for (const msg of [
      { type: "autonomous_mode", action: "start", goal: "ship it" },
      { type: "task_update", op: "update", id: "t1", answer: "x" },
    ]) {
      for (const fn of c.handlers["message"] ?? []) fn(Buffer.from(JSON.stringify(msg)));
    }
    assert.deepEqual(pushed, [], "no turn reached the inbox");
    assert.deepEqual(c.sent, [], "nothing was sent to the page");
    assert.deepEqual(calls, [], "no check loop was armed");
  } finally {
    ls.done = false;
    ls.inbox = realInbox;
    rmSync(/** @type {string} */ (process.env.GAME_DIR), { recursive: true, force: true });
  }
});
