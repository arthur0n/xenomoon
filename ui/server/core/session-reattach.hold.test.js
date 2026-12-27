// #192: a page finds its session again by its key after a server restart (cold resume keeps the
// key), a resume, a detach, and with an open card. Real handleConnection, `run` a double (no SDK
// query), mocked timers for the 75 s idle grace; the board is absent (readable, empty).
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
import { parseJSON } from "../../lib/json.js";
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { handleConnection } = await import("./session.js");
const { liveSessions, findByKey } = await import("./registry.js");
const { teardown, BOOT } = await import("./connection.js");

/** @typedef {{ type: string, id?: string | number | null, key?: string, reason?: string }} Wire */

const KEY = randomUUID();
const GRACE = 75_000;

beforeEach(() => {
  mock.method(console, "log", () => {});
});
afterEach(() => {
  for (const ls of liveSessions()) teardown(ls);
  mock.restoreAll();
});

/** Connect a socket double on `url`; `close()` fires its close handlers (a detach). @param {string} url */
function connect(url) {
  /** @type {Wire[]} */
  const sent = [];
  /** @type {Array<() => void>} */
  const onClose = [];
  const ws = /** @type {import("ws").WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: (/** @type {string} */ name, /** @type {() => void} */ fn) => {
        if (name === "close") onClose.push(fn);
      },
      send: (/** @type {string} */ s) => sent.push(/** @type {Wire} */ (parseJSON(s))),
      close: () => {},
    })
  );
  /** @type {Array<string | null>} */
  const runs = [];
  handleConnection(ws, /** @type {import("node:http").IncomingMessage} */ ({ url }), (deps) => {
    runs.push(deps.resumeId);
  });
  const close = () => {
    for (const fn of onClose) fn();
  };
  return { sent, runs, close };
}

test("restart: ?session=<valid key>&resume=x with no live session cold-resumes x and keeps the key", () => {
  const c = connect(`/?session=${KEY}&resume=x`);
  assert.deepEqual(c.runs, ["x"]);
  assert.deepEqual(c.sent[1], { type: "session", id: "x", key: KEY });
  assert.equal(findByKey(KEY)?.id, "x");
});

test("restart: a key that is not a valid key is not kept; the session gets a new one", () => {
  const c = connect("/?session=not-a-key&resume=x");
  assert.deepEqual(c.runs, ["x"]);
  assert.notEqual(c.sent[1]?.key, "not-a-key");
  assert.equal(findByKey("not-a-key"), undefined);
});

test("resume: after the cold resume, ?session=<key> re-attaches to it, no second session", () => {
  connect(`/?session=${KEY}&resume=x`);
  const count = liveSessions().length;
  const again = connect(`/?session=${KEY}`);
  assert.deepEqual(again.runs, []);
  assert.equal(liveSessions().length, count);
  assert.deepEqual(again.sent[1], { type: "session", id: "x", key: KEY });
});

test("detach: a quiet detached session ends at the grace end; one with a text wait stays and re-attaches", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const quiet = connect("/");
  const quietKey = /** @type {string} */ (quiet.sent[1]?.key);
  const waiting = connect("/");
  const waitKey = /** @type {string} */ (waiting.sent[1]?.key);
  const ls = findByKey(waitKey);
  assert.ok(ls?.textWait);
  ls.textWait.line = "Shall I go on?";
  quiet.close();
  waiting.close();
  t.mock.timers.tick(GRACE * 2);
  assert.equal(findByKey(quietKey), undefined, "the quiet one ended");
  assert.equal(findByKey(waitKey), ls, "the waiting one is still live");
  const back = connect(`/?session=${waitKey}`);
  assert.deepEqual(back.runs, []);
  assert.equal(back.sent[1]?.key, waitKey);
});

test("open card: a detached session with an open card outlives the grace and gets the card again", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = connect("/");
  const key = /** @type {string} */ (first.sent[1]?.key);
  const ls = findByKey(key);
  assert.ok(ls);
  const msg = { type: "ask", id: 7, boot: BOOT };
  ls.pending.set(7, { type: "ask", resolve: () => {}, msg });
  first.close();
  t.mock.timers.tick(GRACE * 3);
  assert.equal(findByKey(key), ls, "still live");
  const back = connect(`/?session=${key}`);
  // the card again, with its chat entry (its place, stamped by deliver, #176)
  const { entries, ...card } = /** @type {{ entries?: { kind: string, id?: number }[] }} */ (back.sent.at(-1)); // prettier-ignore
  assert.deepEqual(card, msg);
  assert.deepEqual(entries?.map((e) => [e.kind, e.id]), [["card", 7]]); // prettier-ignore
});
