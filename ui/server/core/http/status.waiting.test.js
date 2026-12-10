// The status's `waitingKey` (#91): the id of the card a waiting project shows, and the stream event
// a new card sends even when its text is the same. Pure statusPayload calls over fake sessions.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { statusPayload } = await import("./status.js");
const { makeStatusStream } = await import("./status-stream.js");

/** @typedef {import("./status.js").StatusSession} StatusSession */

const ENV = { name: "alpha", path: "/p/alpha", domain: "webapp", port: 3117, pid: 42 };
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const BOOT = "boot-a";

/** A permission card as makeWaitFor builds it. @param {number} id @param {string} [boot] */
const card = (id, boot = BOOT) => ({
  type: "permission",
  resolve: () => {},
  msg: { type: "permission", id, toolName: "Bash", boot },
});

/** @param {[number, unknown][]} [pending] @param {number} [activitySeq] @returns {StatusSession} */
function fake(pending = [], activitySeq = 0) {
  return /** @type {StatusSession} */ (
    /** @type {unknown} */ ({
      pending: new Map(pending),
      busy: { value: false },
      lastLine: "",
      runningAgents: 0,
      activitySeq,
    })
  );
}

/** @param {StatusSession[]} sessions */
const keyOf = (sessions) => statusPayload(sessions, NOW, ENV).waitingKey;

test("waitingKey: waiting gives a key; not waiting gives none", () => {
  const p = statusPayload([fake([[1, card(1)]])], NOW, ENV);
  assert.equal(p.state, "waiting");
  assert.match(p.waitingKey ?? "", /^boot-a:\d+:1$/);
  const idle = statusPayload([fake()], NOW, ENV);
  assert.equal(idle.state, "idle");
  assert.equal("waitingKey" in idle, false);
});

test("waitingKey: the same card seen twice gives the same key", () => {
  const s = fake([[1, card(1)]]);
  assert.equal(keyOf([s]), keyOf([s]));
});

test("waitingKey: a second card in the same session changes the key to the newest card's", () => {
  const s = fake([[1, card(1)]]);
  const first = keyOf([s]);
  s.pending.set(2, card(2));
  const second = keyOf([s]);
  assert.notEqual(second, first);
  assert.match(second ?? "", /:2$/);
});

test("waitingKey: two sessions each with card id 1 give different keys", () => {
  const a = fake([[1, card(1)]], 1);
  const b = fake([[1, card(1)]], 2);
  // b is the most recently active, so it is the one shown; then a.
  const keyB = keyOf([a, b]);
  b.pending.clear();
  const keyA = keyOf([a, b]);
  assert.notEqual(keyA, keyB);
});

test("waitingKey: the same card id after a server restart gives a different key", () => {
  // Session numbers restart with the process too, so the same number stands for both runs here.
  const s = fake([[1, card(1, "boot-a")]]);
  const before = keyOf([s]);
  s.pending.set(1, card(1, "boot-b"));
  assert.notEqual(keyOf([s]), before);
});

/** A stream over a status source the test changes, with a response that records its writes; the
 * test's teardown closes it (which clears the stream's recheck interval).
 * @param {import("node:test").TestContext} t @param {StatusSession[]} sessions */
function openStream(t, sessions) {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  const stream = makeStatusStream({
    payload: () => statusPayload(sessions, NOW, ENV),
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  });
  /** @type {string[]} */
  const writes = [];
  const res = {
    destroyed: false,
    writeHead: () => res,
    on: () => res,
    off: () => res,
    end: () => res,
  };
  const write = (/** @type {string} */ chunk) => writes.push(chunk) > 0;
  stream.handle(
    /** @type {import("node:http").IncomingMessage} */ (/** @type {unknown} */ ({ headers: {} })),
    /** @type {import("node:http").ServerResponse} */ (/** @type {unknown} */ ({ ...res, write })),
  );
  t.after(() => {
    stream.closeAll();
  });
  const notify = () => {
    for (const l of listeners) l();
  };
  return { writes, notify };
}

test("stream: a card replaced by one with the same text sends one more event; no change sends none", (t) => {
  const s = fake([[1, card(1)]]);
  const { writes, notify } = openStream(t, [s]);
  assert.equal(writes.length, 1);
  notify();
  assert.equal(writes.length, 1, "an unchanged status sends no event");
  s.pending.delete(1);
  s.pending.set(2, card(2));
  notify();
  assert.equal(writes.length, 2, "a new card with the same text sends an event");
  const parsed = /** @type {unknown} */ (JSON.parse(writes[1]?.slice("data: ".length) ?? ""));
  const sent = /** @type {Record<string, unknown>} */ (parsed);
  assert.equal(sent.lastLine, "Bash");
  assert.match(String(sent.waitingKey), /:2$/);
});
