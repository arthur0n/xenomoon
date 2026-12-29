// connection.js with a fake WebSocket and a recorded timer: no real socket, no real wait.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStore } from "./store.js";
import { MAX_RECONNECT_ATTEMPTS, makeConnection } from "./connection.js";

/** @typedef {import("./connection.js").SocketLike} SocketLike */

/** @param {{ search?: string, onMessage?: (m: import("../../../lib/types.js").ServerMsg) => void, buildId?: string, address?: () => string }} [opts] */
function harness({ search = "", onMessage, buildId, address = () => "?session=k" } = {}) {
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
  /** @type {Map<string, string>} */
  const kv = new Map();
  let reloads = 0;
  const conn = makeConnection({
    store,
    host: "h:1",
    search,
    WebSocket: FakeSocket,
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    onMessage,
    buildId,
    reload: () => void (reloads += 1),
    storage: { getItem: (k) => kv.get(k) ?? null, setItem: (k, v) => void kv.set(k, v) },
    tabId: "t1",
    address,
  });
  const last = () => /** @type {FakeSocket} */ (sockets.at(-1));
  return { store, conn, sockets, timers, last, reloads: () => reloads };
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
  assert.equal(harness().conn.url(), "ws://h:1/?tab=t1&takeover=1");
  const h = harness({ search: "?resume=a b/c" });
  assert.equal(h.conn.url(), "ws://h:1/?resume=a%20b%2Fc&tab=t1&takeover=1");
  h.store.update((s) => ({ ...s, session: { ...s.session, id: "s&2" } }));
  h.conn.start();
  assert.equal(h.last().url, "ws://h:1/?resume=s%262&tab=t1&takeover=1");
});

void test("#192 every connect carries the tab id; takeover=1 only until the session message came", () => {
  const h = harness();
  h.conn.start();
  assert.equal(h.last().url, "ws://h:1/?tab=t1&takeover=1");
  h.last().close();
  h.timers[0]?.fn();
  assert.equal(h.last().url, "ws://h:1/?tab=t1&takeover=1", "no session yet: still a takeover");
  h.last().onmessage?.({ data: '{"type":"session","id":null,"key":"k4"}' });
  h.last().close();
  h.timers[1]?.fn();
  assert.equal(h.last().url, "ws://h:1/?session=k4&tab=t1", "after the session: tab, no takeover");
});

void test("#192 without an injected tab id each connection makes its own page id, kept across reconnects", () => {
  /** @type {string[]} */
  const urls = [];
  /** @param {string} u */
  const make = (u) => void urls.push(u);
  const one = makeConnection({
    store: makeStore(),
    host: "h",
    WebSocket: /** @type {any} */ (make),
  });
  const two = makeConnection({
    store: makeStore(),
    host: "h",
    WebSocket: /** @type {any} */ (make),
  });
  const tab = (/** @type {string} */ u) =>
    new URL(u.replace("ws:", "http:")).searchParams.get("tab");
  assert.ok(tab(one.url()));
  assert.equal(tab(one.url()), tab(one.url()));
  assert.notEqual(tab(one.url()), tab(two.url()));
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

void test("close clears busy and thinking and retries 10 times with capped backoff, then says the server is away", () => {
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
  assert.deepEqual(h.store.getState().running, []);
  assert.equal(h.store.getState().session.status, "server away — trying again");
});

void test("#312 after 10 tries an 11th close still retries in 15 s; the next open works and says running", () => {
  const h = harness();
  h.conn.start();
  for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i += 1) {
    h.last().close();
    h.timers[i]?.fn();
  }
  h.last().close(); // the 11th
  assert.equal(h.timers.length, MAX_RECONNECT_ATTEMPTS + 1);
  assert.equal(h.timers.at(-1)?.ms, 15_000);
  h.timers.at(-1)?.fn();
  h.last().open();
  assert.deepEqual(h.store.getState().connection, { open: true });
  assert.equal(h.store.getState().session.status, "running");
});

void test("#312 the agent's start message clears a per-run field and keeps the id and key", () => {
  const h = harness();
  h.store.update((s) => ({
    ...s,
    session: { ...s.session, id: "s1", key: "k1", compactHint: true },
  }));
  h.store.dispatch({ type: "event", message: { type: "system", subtype: "init", model: "m" } });
  assert.deepEqual(h.store.getState().session, {
    id: "s1",
    key: "k1",
    model: "m",
    status: "running",
  });
});

void test("#312 after the agent's start message a lost server reconnects to the same session with resume", () => {
  const h = harness();
  h.conn.start();
  h.last().open();
  h.last().onmessage?.({ data: '{"type":"hello","buildId":null,"boot":"b"}' });
  h.last().onmessage?.({ data: '{"type":"session","id":"s1","key":"k1"}' });
  const init = { type: "event", message: { type: "system", subtype: "init", model: "m" } };
  h.last().onmessage?.({ data: JSON.stringify(init) });
  h.last().close();
  h.timers[0]?.fn();
  assert.equal(h.last().url, "ws://h:1/?session=k1&resume=s1&tab=t1");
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

void test("#156 url sends ?session and ?resume from the page query; the store's key and id win after a server announce", () => {
  const h = harness({ search: "?session=k1&resume=r1" });
  assert.equal(h.conn.url(), "ws://h:1/?session=k1&resume=r1&tab=t1&takeover=1");
  h.conn.start();
  assert.equal(h.last().url, "ws://h:1/?session=k1&resume=r1&tab=t1&takeover=1");
  h.last().open();
  h.last().onmessage?.({ data: '{"type":"session","id":"r2","key":"k 2"}' });
  assert.equal(h.conn.url(), "ws://h:1/?session=k%202&resume=r2&tab=t1");
  h.last().close();
  h.timers[0]?.fn();
  assert.equal(h.last().url, "ws://h:1/?session=k%202&resume=r2&tab=t1");
});

void test("#156 a key announced before any SDK id reconnects with ?session only", () => {
  const h = harness();
  h.conn.start();
  h.last().onmessage?.({ data: '{"type":"session","id":null,"key":"k3"}' });
  h.last().close();
  h.timers[0]?.fn();
  assert.equal(h.last().url, "ws://h:1/?session=k3&tab=t1");
});

/** A started connection whose server said hello, then `session_closed` with `reason`.
 * @param {string} reason */
function closedHarness(reason) {
  const h = harness();
  h.conn.start();
  h.last().open();
  h.last().onmessage?.({ data: '{"type":"hello","buildId":null,"boot":"b"}' });
  h.last().onmessage?.({ data: JSON.stringify({ type: "session_closed", reason }) });
  return h;
}

void test("#156 after session_closed the close event schedules no reconnect and no socket is built", () => {
  const h = closedHarness("stopped");
  h.last().close();
  assert.equal(h.timers.length, 0);
  assert.equal(h.sockets.length, 1);
  assert.notEqual(h.store.getState().session.status, "reconnecting…");
  assert.equal(h.store.getState().connection.open, false);
});

void test("#156 after session_closed send puts nothing on the socket, and nothing queued flushes later", () => {
  const h = closedHarness("replaced");
  const sock = h.last();
  h.conn.send({ n: 1 });
  h.conn.send({ type: "reply", id: 1 });
  sock.onmessage?.({ data: '{"type":"hello","buildId":null,"boot":"b"}' });
  sock.onopen?.();
  assert.deepEqual(sock.sent, []);
});

void test("#156 a message queued before session_closed is not flushed after it", () => {
  const h = harness();
  h.conn.start();
  h.conn.send({ n: 1 }); // held: no hello yet
  h.last().open();
  h.last().onmessage?.({ data: '{"type":"session_closed","reason":"gone"}' });
  h.last().onmessage?.({ data: '{"type":"hello","buildId":null,"boot":"b"}' });
  assert.deepEqual(h.last().sent, []);
});

void test("#156 session_closed puts the reason in the store's session.closed, for each reason", () => {
  for (const reason of ["stopped", "replaced", "gone"]) {
    assert.equal(closedHarness(reason).store.getState().session.closed, reason);
  }
});

/** A page on build page-1 that holds a card reply while a rebuilt server (page-2) greets it: the
 * reload waits for the reply_result or the wait timer. */
function reloadScheduled() {
  const h = harness({ buildId: "page-1" });
  h.conn.start();
  h.last().open();
  h.last().onmessage?.({ data: '{"type":"hello","buildId":"page-1","boot":"a"}' });
  h.last().close();
  h.conn.send({ type: "reply", id: 7 }); // held: the socket is down
  h.timers[0]?.fn();
  h.last().open();
  h.last().onmessage?.({ data: '{"type":"hello","buildId":"page-2","boot":"b"}' });
  assert.equal(h.reloads(), 0, "the reload is scheduled, not run");
  return h;
}

void test("#156 a reload scheduled for a held reply does not run after session_closed: not on the frame, the result or the timer", () => {
  const h = reloadScheduled();
  const wait = h.timers.at(-1);
  assert.ok(wait);
  h.last().onmessage?.({ data: '{"type":"session_closed","reason":"stopped"}' });
  assert.equal(h.reloads(), 0, "not when session_closed arrives");
  h.last().onmessage?.({ data: '{"type":"reply_result","id":7,"applied":true}' });
  assert.equal(h.reloads(), 0, "not when the held reply is acknowledged");
  wait.fn();
  assert.equal(h.reloads(), 0, "not when the wait timer runs");
});

void test("#156 without session_closed the same scheduled reload does run on the wait timer (the guard is the difference)", () => {
  const h = reloadScheduled();
  h.timers.at(-1)?.fn();
  assert.equal(h.reloads(), 1);
});

void test("#156 a reconnect scheduled by a close does not build a socket once session_closed arrived", () => {
  const h = harness();
  h.conn.start();
  h.last().open();
  const old = h.last();
  old.close(); // schedules the reconnect
  assert.equal(h.timers.length, 1);
  old.onmessage?.({ data: '{"type":"session_closed","reason":"replaced"}' });
  h.timers[0]?.fn();
  assert.equal(h.sockets.length, 1, "no new socket was created");
});
