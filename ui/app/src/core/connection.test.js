// connection.js with a fake WebSocket and a recorded timer: no real socket, no real wait.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStore } from "./store.js";
import { MAX_RECONNECT_ATTEMPTS, makeConnection } from "./connection.js";

/** @typedef {import("./connection.js").SocketLike} SocketLike */

/** @param {{ search?: string, onMessage?: (m: import("../../../lib/types.js").ServerMsg) => void }} [opts] */
function harness({ search = "", onMessage } = {}) {
  /** @type {FakeSocket[]} */
  const sockets = [];
  /** @type {{ fn: () => void, ms: number }[]} */
  const timers = [];
  /** @implements {SocketLike} */
  class FakeSocket {
    readyState = 0;
    /** @type {string[]} */
    sent = [];
    /** @type {(() => void) | null} */ onopen = null;
    /** @type {(() => void) | null} */ onclose = null;
    /** @type {((ev: { data: unknown }) => void) | null} */ onmessage = null;
    /** @type {(() => void) | null} */ onerror = null;
    /** @param {string} url */
    constructor(url) {
      this.url = url;
      sockets.push(this);
    }
    /** @param {string} data */
    send(data) {
      this.sent.push(data);
    }
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  }
  const store = makeStore();
  const conn = makeConnection({
    store,
    host: "h:1",
    search,
    WebSocket: FakeSocket,
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    onMessage,
  });
  const last = () => /** @type {FakeSocket} */ (sockets.at(-1));
  return { store, conn, sockets, timers, last };
}

void test("importing and making a connection constructs no socket until start()", async () => {
  let built = 0;
  const saved = globalThis.WebSocket;
  globalThis.WebSocket = /** @type {any} */ (
    class {
      constructor() {
        built += 1;
      }
    }
  );
  try {
    await import(`./connection.js?fresh=${Date.now()}`);
    const h = harness();
    assert.equal(built + h.sockets.length, 0);
    h.conn.start();
    assert.equal(h.sockets.length, 1);
    assert.equal(built, 0);
  } finally {
    globalThis.WebSocket = saved;
  }
});

void test("url carries ?resume from the page query, then from the store's session id", () => {
  assert.equal(harness().conn.url(), "ws://h:1/");
  const h = harness({ search: "?resume=a b/c" });
  assert.equal(h.conn.url(), "ws://h:1/?resume=a%20b%2Fc");
  h.store.update((s) => ({ ...s, session: { ...s.session, id: "s&2" } }));
  h.conn.start();
  assert.equal(h.last().url, "ws://h:1/?resume=s%262");
});

void test("send queues while the socket is down and flushes in order once open and greeted", () => {
  const h = harness();
  h.conn.send({ n: 1 });
  h.conn.start();
  h.conn.send({ n: 2 });
  assert.deepEqual(h.last().sent, []);
  h.last().open();
  h.last().onmessage?.({ data: '{"type":"hello","buildId":null,"boot":"b"}' });
  h.conn.send({ n: 3 });
  assert.deepEqual(h.last().sent, ['{"n":1}', '{"n":2}', '{"n":3}']);
});

void test("open marks the connection open and turns reconnecting back to running", () => {
  const h = harness();
  h.conn.start();
  h.last().close();
  assert.equal(h.store.getState().session.status, "reconnecting…");
  h.timers[0]?.fn();
  h.last().open();
  assert.deepEqual(h.store.getState().connection, { open: true });
  assert.equal(h.store.getState().session.status, "running");
});

void test("close clears busy and thinking and retries 10 times with capped backoff, then ends", () => {
  const h = harness();
  h.conn.start();
  h.store.update((s) => ({ ...s, busy: true, thinking: { active: true, label: "t" } }));
  h.store.update((s) => ({
    ...s,
    running: [{ id: "a", label: "a", desc: "", started: 0, background: false }],
  }));
  for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i += 1) {
    h.last().close();
    h.timers[i]?.fn();
  }
  const s = h.store.getState();
  assert.deepEqual([s.busy, s.thinking.active, s.running.length], [false, false, 1]);
  assert.deepEqual(
    h.timers.map((t) => t.ms),
    [1000, 2000, 4000, 8000, 15000, 15000, 15000, 15000, 15000, 15000],
  );
  h.last().close();
  assert.equal(h.timers.length, MAX_RECONNECT_ATTEMPTS);
  assert.deepEqual(h.store.getState().running, []);
  assert.equal(h.store.getState().session.status, "ended — refresh for a new session");
});

void test("a successful open resets the retry count", () => {
  const h = harness();
  h.conn.start();
  h.last().close();
  h.timers[0]?.fn();
  h.last().open();
  h.last().close();
  assert.deepEqual(
    h.timers.map((t) => t.ms),
    [1000, 1000],
  );
});

void test("every parsed message reaches store.dispatch, then onMessage", () => {
  /** @type {unknown[]} */
  const seen = [];
  const h = harness({ onMessage: (/** @type {unknown} */ m) => seen.push(m) });
  h.conn.start();
  h.last().onmessage?.({ data: '{"type":"policy","value":"auto"}' });
  assert.equal(h.store.getState().policy, "auto");
  assert.deepEqual(seen, [{ type: "policy", value: "auto" }]);
});

void test("a malformed frame is dropped: no dispatch, no onMessage, no throw", () => {
  let calls = 0;
  const h = harness({ onMessage: () => (calls += 1) });
  h.conn.start();
  const before = h.store.getState();
  h.last().onmessage?.({ data: "{not json" });
  assert.equal(h.store.getState(), before);
  assert.equal(calls, 0);
});
