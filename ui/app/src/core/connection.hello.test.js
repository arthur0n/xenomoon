// connection.js and the server's hello (#132): the outbox is held until the hello is checked, a
// differing build id reloads the page once per server id, and the hello's boot stays readable.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStore } from "./store.js";
import { RELOAD_GUARD_KEY, makeConnection } from "./connection.js";

/** @param {{ buildId?: string | null }} [opts] */
function harness({ buildId = "page-1" } = {}) {
  /** @type {FakeSocket[]} */
  const sockets = [];
  /** @type {(() => void)[]} */
  const timers = [];
  class FakeSocket {
    readyState = 0;
    /** @type {string[]} */
    sent = [];
    /** @type {(() => void) | null} */ onopen = null;
    /** @type {(() => void) | null} */ onclose = null;
    /** @type {((ev: { data: unknown }) => void) | null} */ onmessage = null;
    /** @type {(() => void) | null} */ onerror = null;
    constructor() {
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
    /** @param {object} msg */
    receive(msg) {
      this.onmessage?.({ data: JSON.stringify(msg) });
    }
  }
  /** @type {Map<string, string>} */
  const kept = new Map();
  const storage = {
    /** @param {string} k */ getItem: (k) => kept.get(k) ?? null,
    /** @param {string} k @param {string} v */ setItem: (k, v) => void kept.set(k, v),
  };
  const reloads = { count: 0 };
  const conn = makeConnection({
    store: makeStore(),
    host: "h:1",
    WebSocket: FakeSocket,
    setTimeout: (fn) => timers.push(fn),
    buildId,
    reload: () => (reloads.count += 1),
    storage,
  });
  const last = () => /** @type {FakeSocket} */ (sockets.at(-1));
  return { conn, last, timers, kept, reloads };
}

/** @param {string | null} buildId @param {string} [boot] */
const hello = (buildId, boot = "boot-A") => ({ type: "hello", buildId, boot });

void test("the outbox is held until the hello is checked, on the first and on a reconnected socket", () => {
  const h = harness();
  h.conn.start();
  h.conn.send({ n: 1 });
  h.last().open();
  h.conn.send({ n: 2 });
  assert.deepEqual(h.last().sent, [], "open but not greeted: nothing goes out");
  h.last().receive(hello("page-1"));
  assert.deepEqual(h.last().sent, ['{"n":1}', '{"n":2}']);
  h.last().close();
  h.conn.send({ n: 3 });
  h.timers[0]?.();
  h.last().open();
  h.conn.send({ n: 4 });
  assert.deepEqual(h.last().sent, [], "the new socket waits for its own hello");
  h.last().receive(hello("page-1", "boot-B"));
  assert.deepEqual(h.last().sent, ['{"n":3}', '{"n":4}']);
  assert.equal(h.reloads.count, 0);
});

void test("a differing build id reloads once and keeps the outbox held; the same id again releases it", () => {
  const h = harness();
  h.conn.start();
  h.conn.send({ n: 1 });
  h.last().open();
  h.last().receive(hello("server-2"));
  assert.equal(h.reloads.count, 1);
  assert.equal(h.kept.get(RELOAD_GUARD_KEY), "server-2");
  assert.deepEqual(h.last().sent, [], "nothing goes to a server that runs other code");
  // The reloaded page meets the same server: the guard stops a second reload.
  const again = harness();
  again.kept.set(RELOAD_GUARD_KEY, "server-2");
  again.conn.start();
  again.conn.send({ n: 1 });
  again.last().open();
  again.last().receive(hello("server-2"));
  assert.equal(again.reloads.count, 0, "no loop");
  assert.deepEqual(again.last().sent, ['{"n":1}']);
});

void test("a null build id on either side never reloads and releases the outbox", () => {
  /** @type {[string | null, string | null][]} */
  const pairs = [
    [null, "server-2"],
    ["page-1", null],
  ];
  for (const [page, server] of pairs) {
    const h = harness({ buildId: page });
    h.conn.start();
    h.conn.send({ n: 1 });
    h.last().open();
    h.last().receive(hello(server));
    assert.equal(h.reloads.count, 0, `page ${page} server ${server}`);
    assert.deepEqual(h.last().sent, ['{"n":1}']);
  }
});

void test("boot() is null before a hello and then the boot of the latest hello", () => {
  const h = harness();
  h.conn.start();
  assert.equal(h.conn.boot(), null);
  h.last().open();
  h.last().receive(hello("page-1", "boot-A"));
  assert.equal(h.conn.boot(), "boot-A");
  h.last().close();
  h.timers[0]?.();
  h.last().open();
  h.last().receive(hello("page-1", "boot-B"));
  assert.equal(h.conn.boot(), "boot-B");
});
