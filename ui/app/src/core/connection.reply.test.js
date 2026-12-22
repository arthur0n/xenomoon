// connection.js and a card reply (#132): a reply stays held until its reply_result, so a connection
// that drops after ws.send accepted the frame sends it again after the next hello, unchanged (old
// boot included); an acknowledged reply is never sent again; other messages leave once sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStore } from "./store.js";
import { makeConnection } from "./connection.js";
import { answerApproval } from "../features/approvals/approval-actions.js";

/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */

function harness() {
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
    /** @param {object} msg */
    receive(msg) {
      this.onmessage?.({ data: JSON.stringify(msg) });
    }
  }
  const store = makeStore();
  const conn = makeConnection({
    store,
    host: "h:1",
    WebSocket: FakeSocket,
    setTimeout: (fn) => timers.push(fn),
    buildId: "page-1",
    reload: () => {},
    storage: null,
  });
  const last = () => /** @type {FakeSocket} */ (sockets.at(-1));
  /** Open a socket (the first, or the next after a close), not greeted yet. */
  const open = () => {
    if (!sockets.length) conn.start();
    else timers.shift()?.();
    last().readyState = 1;
    last().onopen?.();
  };
  /** Open a socket and greet it. @param {string} boot */
  const greet = (boot) => {
    open();
    last().receive({ type: "hello", buildId: "page-1", boot });
  };
  const drop = () => {
    last().readyState = 3;
    last().onclose?.();
  };
  return { conn, store, last, open, greet, drop };
}

const reply = { type: "reply", id: 7, boot: "boot-A", payload: { values: { name: "x" } } };
const frame = JSON.stringify(reply);
const card = /** @type {ServerMsg} */ ({
  type: "form",
  id: 7,
  boot: "boot-A",
  agent: "main",
  input: { title: "t" },
});

void test("a reply sent but not acknowledged goes out again after the next hello, unchanged", () => {
  const h = harness();
  h.greet("boot-A");
  h.conn.send(reply);
  assert.deepEqual(h.last().sent, [frame], "ws.send accepted it");
  h.drop();
  h.greet("boot-A");
  assert.deepEqual(h.last().sent, [frame], "the second socket got the resend after its hello");
});

void test("nothing is resent before the new socket's hello is checked", () => {
  const h = harness();
  h.greet("boot-A");
  h.conn.send(reply);
  h.drop();
  h.open();
  assert.deepEqual(h.last().sent, [], "open but not greeted: the reply waits");
  h.last().receive({ type: "hello", buildId: "page-1", boot: "boot-A" });
  assert.deepEqual(h.last().sent, [frame]);
});

void test("an acknowledged reply is sent once and never again; an unacknowledged one goes again", () => {
  const h = harness();
  const reply2 = { ...reply, id: 8 };
  h.greet("boot-A");
  h.conn.send(reply);
  h.conn.send(reply2);
  assert.deepEqual(h.last().sent, [frame, JSON.stringify(reply2)], "both went out once");
  h.last().receive({ type: "reply_result", id: 7, applied: true });
  h.drop();
  h.greet("boot-A");
  assert.deepEqual(h.last().sent, [JSON.stringify(reply2)], "only card 8 is resent");
});

void test("a reply stamped with an older boot is sent as it is after a hello with a new boot", () => {
  const h = harness();
  h.greet("boot-A");
  h.conn.send(reply);
  h.drop();
  h.greet("boot-B");
  assert.deepEqual(h.last().sent, [frame], "not restamped: the server answers restarted");
  assert.equal(h.conn.boot(), "boot-B");
});

void test("other messages leave once sent; a held reply keeps its place in the order", () => {
  const h = harness();
  h.conn.send({ n: 1 });
  h.conn.send(reply);
  h.conn.send({ n: 2 });
  h.greet("boot-A");
  assert.deepEqual(h.last().sent, ['{"n":1}', frame, '{"n":2}']);
  h.drop();
  h.greet("boot-A");
  assert.deepEqual(h.last().sent, [frame], "only the unacknowledged reply goes again");
});

void test("a card answered before a drop settles on the resend's result; a second result changes nothing", () => {
  const h = harness();
  h.greet("boot-A");
  h.last().receive(card);
  const first = h.store.getState().approvals[0];
  assert.ok(first);
  answerApproval({ store: h.store, send: h.conn.send }, first, reply.payload, "✓ Submitted");
  h.drop();
  h.greet("boot-A");
  h.last().receive(card); // the live session replays the still-pending card
  assert.ok(h.store.getState().approvals[0]?.sending, "the replay keeps it sending");
  // the card's reply carries its note (#176), so the resent frame is the reply with it
  assert.deepEqual(h.last().sent, [JSON.stringify({ ...reply, note: "✓ Submitted" })]);
  h.last().receive({ type: "reply_result", id: 7, applied: true });
  const settled = h.store.getState();
  assert.deepEqual(settled.approvals[0]?.settled, { note: "✓ Submitted" });
  assert.equal(settled.approvals.length, 1);
  h.last().receive({ type: "reply_result", id: 7, applied: true });
  assert.equal(h.store.getState().approvals, settled.approvals, "the repeat result is a no-op");
  h.drop();
  h.greet("boot-A");
  assert.deepEqual(h.last().sent, [], "acknowledged: no further resend");
});
