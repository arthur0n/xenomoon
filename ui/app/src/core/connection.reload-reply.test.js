// connection.js (#132): a hello with another build id reloads the page, but a held card reply is
// sent first on that connection; the reload waits for its reply_result, at most RELOAD_WAIT_MS.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStore } from "./store.js";
import { backoffMs, makeConnection, RELOAD_WAIT_MS } from "./connection.js";

function harness() {
  /** @type {{ send: (d: string) => void, sent: string[], readyState: number, onopen: (() => void) | null, onmessage: ((ev: { data: unknown }) => void) | null, onclose: (() => void) | null, onerror: (() => void) | null }[]} */
  const sockets = [];
  /** A virtual clock: a timer fires when the clock reaches its deadline, never by its place in the list.
   * @type {{ fn: () => void, ms: number, at: number }[]} */
  const timers = [];
  let now = 0;
  /** @type {string[][]} the frames the socket had received when each reload ran */
  const reloads = [];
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
  }
  const store = makeStore();
  /** @type {Map<string, string>} */
  const kv = new Map();
  const conn = makeConnection({
    store,
    host: "h:1",
    WebSocket: FakeSocket,
    setTimeout: (fn, ms) => timers.push({ fn, ms, at: now + ms }),
    buildId: "page-1",
    reload: () => reloads.push([...(sockets.at(-1)?.sent ?? [])]),
    storage: { getItem: (k) => kv.get(k) ?? null, setItem: (k, v) => void kv.set(k, v) },
    address: () => "?session=k", // the page's address already holds its key (#192)
  });
  const last = () => /** @type {FakeSocket} */ (sockets.at(-1));
  /** @param {object} msg */
  const receive = (msg) => last().onmessage?.({ data: JSON.stringify(msg) });
  /** Move the clock on by `ms`, firing every timer whose deadline falls inside, earliest first. @param {number} ms */
  const advance = (ms) => {
    const target = now + ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      now = due.at;
      due.fn();
    }
    now = target;
  };
  const open = () => {
    if (!sockets.length) conn.start();
    else advance(backoffMs(1)); // the reconnect timer, armed by the drop, comes due (nothing later does)
    last().readyState = 1;
    last().onopen?.();
  };
  const drop = () => {
    last().readyState = 3;
    last().onclose?.();
  };
  return { conn, last, receive, open, drop, advance, sockets, timers, reloads };
}

const reply = { type: "reply", id: 7, boot: "boot-A", payload: { values: { name: "x" } } };
const frame = JSON.stringify(reply);

/** Answer a card, lose the connection before delivery, reconnect to a rebuilt server. */
function answeredThenRebuilt() {
  const h = harness();
  h.open();
  h.receive({ type: "hello", buildId: "page-1", boot: "boot-A" });
  h.drop(); // dropped: the answer below is held
  h.conn.send(reply);
  h.open();
  h.receive({ type: "hello", buildId: "page-2", boot: "boot-B" });
  return h;
}

void test("a rebuilt server first gets the held reply; the page reloads on its reply_result", () => {
  const h = answeredThenRebuilt();
  h.conn.send({ type: "other" });
  assert.deepEqual(h.last().sent, [frame], "the reply went out; the other message stays held");
  assert.deepEqual(h.reloads, [], "no reload before the result");
  h.receive({ type: "reply_result", id: 7, applied: true });
  assert.deepEqual(h.reloads, [[frame]], "one reload, after the reply was sent");
  assert.equal(
    h.timers.filter((t) => t.ms === RELOAD_WAIT_MS).length,
    1,
    "the wait timer is armed",
  );
  h.advance(RELOAD_WAIT_MS);
  assert.equal(h.reloads.length, 1, "the wait timer reloads nothing twice");
});

void test("a reply_result that never comes reloads the page after the bounded wait", () => {
  const h = answeredThenRebuilt();
  assert.deepEqual(h.reloads, []);
  assert.equal(
    h.timers.filter((t) => t.ms === RELOAD_WAIT_MS).length,
    1,
    "one wait timer of RELOAD_WAIT_MS",
  );
  h.advance(RELOAD_WAIT_MS - 1);
  assert.deepEqual(h.reloads, [], "not before the wait is over");
  h.advance(1);
  assert.deepEqual(h.reloads, [[frame]], "reloaded once, after the reply was sent");
});

void test("with no held reply a rebuilt server reloads the page at once", () => {
  const h = harness();
  h.open();
  h.receive({ type: "hello", buildId: "page-2", boot: "boot-B" });
  assert.deepEqual(h.reloads, [[]]);
});

void test("a reconnect while a reload is pending sends the held reply only; the page reloads once", () => {
  const h = answeredThenRebuilt();
  const first = h.last();
  h.conn.send({ type: "other" });
  h.drop(); // dropped before the reply_result or the wait timer
  h.open(); // the reconnect timer fires: a further socket, its reply_result is not the first's
  assert.equal(h.sockets.length, 3, "a new socket, not the old one reopened");
  assert.notEqual(h.last(), first);
  assert.equal(h.reloads.length, 0, "reconnecting does not fire the reload wait");
  h.receive({ type: "hello", buildId: "page-2", boot: "boot-B" }); // the guard already holds page-2
  assert.deepEqual(h.last().sent, [frame], "second socket: the held reply only, never the other");
  assert.deepEqual(first.sent, [frame], "the first socket got the reply once and nothing else");
  h.conn.send({ type: "more" });
  assert.deepEqual(h.last().sent, [frame], "a message sent now stays held as well");
  h.receive({ type: "reply_result", id: 7, applied: true });
  assert.equal(h.reloads.length, 1, "one reload, on the result");
  assert.equal(
    h.timers.filter((t) => t.ms === RELOAD_WAIT_MS).length,
    1,
    "the first hello's wait timer is still armed",
  );
  h.advance(RELOAD_WAIT_MS); // its deadline passes
  assert.equal(h.reloads.length, 1, "the wait timer reloads nothing twice");
});
