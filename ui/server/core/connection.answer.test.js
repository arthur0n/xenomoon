// applyAnswer, the one path that resolves a card from an owner reply, and its receipts (#132): a
// repeat gets the first result, a tool refusal keeps the card open, an ended card answers "the
// screen ended", the receipts are bounded. Pure-state tests over hand-built holders.
// Static imports HOIST above any statement, so the env must be set via a dynamic import chain —
// config.js resolves a domain at import time and an unbound trunk would throw before the tests run.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
const { applyAnswer, endCard, teardown, makeWaitFor, BOOT, MAX_RECEIPTS, NOT_APPLIED } =
  await import("./connection.js");

/** @typedef {import("./connection.js").PendingHolder} PendingHolder */
/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */

/** A holder with one open card (id 1) raised under BOOT; `apply` is its tool's applier, if any.
 * @param {import("./connection.js").PendingEntry["apply"]} [apply] */
function holderWithCard(apply) {
  const resolve = mock.fn();
  /** @type {PendingHolder} */
  const holder = { pending: new Map(), activitySeq: 0 };
  const msg = /** @type {OutMsg} */ ({ type: "form", id: 1, boot: BOOT });
  holder.pending.set(
    1,
    apply ? { type: "form", resolve, msg, apply } : { type: "form", resolve, msg },
  );
  return { holder, resolve };
}

test("a repeat of an applied reply gets the original result back and never resolves twice", () => {
  const { holder, resolve } = holderWithCard();
  const reply = { id: 1, boot: BOOT, payload: { values: { a: "x" } } };
  const first = applyAnswer(holder, reply);
  const again = applyAnswer(holder, { ...reply, payload: { values: { a: "x" } } });
  assert.deepEqual(first, { id: 1, applied: true });
  assert.deepEqual(again, first);
  assert.equal(resolve.mock.callCount(), 1);
  assert.equal(holder.pending.has(1), false);
});

test("another reply on an answered card is not applied and resolves nothing", () => {
  const { holder, resolve } = holderWithCard();
  applyAnswer(holder, { id: 1, boot: BOOT, payload: { allow: true } });
  const other = applyAnswer(holder, { id: 1, boot: BOOT, payload: { allow: false } });
  assert.deepEqual(other, { id: 1, applied: false, reason: NOT_APPLIED.answered });
  assert.equal(resolve.mock.callCount(), 1);
  assert.deepEqual(resolve.mock.calls[0]?.arguments, [{ allow: true }]);
});

test("a reply the card's tool refuses is not applied, the card stays open, and a corrected reply applies", async () => {
  /** @type {OutMsg[]} */
  const out = [];
  /** @type {PendingHolder} */
  const holder = { pending: new Map(), activitySeq: 0 };
  const waitFor = makeWaitFor((o) => out.push(o), holder);
  const answered = waitFor("design", {}, (reply) =>
    reply.values?.ok ? { applied: true } : { applied: false, reason: "incomplete answer" },
  );
  const seq = holder.activitySeq;
  const refused = applyAnswer(holder, { id: 1, boot: BOOT, payload: { values: {} } });
  assert.deepEqual(refused, { id: 1, applied: false, reason: "incomplete answer" });
  assert.equal(holder.pending.has(1), true);
  assert.equal(holder.activitySeq, seq);
  const ok = applyAnswer(holder, { id: 1, boot: BOOT, payload: { values: { ok: true } } });
  assert.deepEqual(ok, { id: 1, applied: true });
  assert.deepEqual(await answered, { values: { ok: true } });
  assert.equal(holder.pending.has(1), false);
});

test("a card ended by endCard answers every later reply 'not applied: the screen ended'", () => {
  const { holder, resolve } = holderWithCard();
  endCard(holder, 1, { cancelled: true });
  assert.deepEqual(resolve.mock.calls[0]?.arguments, [{ cancelled: true }]);
  const late = applyAnswer(holder, { id: 1, boot: BOOT, payload: { values: {} } });
  assert.deepEqual(late, { id: 1, applied: false, reason: NOT_APPLIED.ended });
  assert.equal(resolve.mock.callCount(), 1);
});

test("teardown ends every open card through the receipt: a later reply is not applied, the screen ended", () => {
  const { holder, resolve } = holderWithCard();
  const ls = /** @type {LiveSession} */ (
    /** @type {unknown} */ ({
      id: null,
      inbox: { close: () => {} },
      conn: { socket: null, buffer: [] },
      pending: holder.pending,
      abort: new AbortController(),
      session: {},
      endLog: () => {},
      graceTimer: null,
      done: false,
      activitySeq: 0,
    })
  );
  teardown(ls);
  assert.deepEqual(resolve.mock.calls[0]?.arguments, [{ cancelled: true }]);
  const late = applyAnswer(ls, { id: 1, boot: BOOT, payload: { values: {} } });
  assert.deepEqual(late, { id: 1, applied: false, reason: NOT_APPLIED.ended });
  assert.equal(resolve.mock.callCount(), 1);
});

test("receipts are bounded: past MAX_RECEIPTS the oldest card is forgotten, the newest kept", () => {
  /** @type {PendingHolder} */
  const holder = { pending: new Map(), activitySeq: 0 };
  for (let id = 1; id <= MAX_RECEIPTS + 1; id++) {
    const msg = /** @type {OutMsg} */ ({ type: "form", id, boot: BOOT });
    holder.pending.set(id, { type: "form", resolve: () => {}, msg });
    applyAnswer(holder, { id, boot: BOOT, payload: {} });
  }
  const oldest = applyAnswer(holder, { id: 1, boot: BOOT, payload: {} });
  const newest = applyAnswer(holder, { id: MAX_RECEIPTS + 1, boot: BOOT, payload: {} });
  assert.deepEqual(oldest, { id: 1, applied: false, reason: NOT_APPLIED.unknown });
  assert.deepEqual(newest, { id: MAX_RECEIPTS + 1, applied: true });
});
