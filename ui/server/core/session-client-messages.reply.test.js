// Every reply the page sends to a card gets exactly one reply_result back (#132): applied, another
// boot (the server restarted), an unknown card. A "not applied" is read from the message the send
// double received, with the card still open and its resolve never called.
// Static imports HOIST above any statement, so the env must be set via a dynamic import chain —
// config.js resolves a domain at import time and an unbound trunk would throw before the tests run.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
process.env.GAME_DIR = path.join(os.tmpdir(), `xenomoon-no-project-${process.pid}-${Date.now()}`);
const { handleClientMessage } = await import("./session-client-messages.js");
const { createChatWindow } = await import("./chat-window.js");
const { BOOT, NOT_APPLIED } = await import("./connection.js");

/** @typedef {import("./session-client-messages.js").PendingHolder} PendingHolder */
/** @typedef {import("./session.js").SessionState} SessionState */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */

/** One open card (id 7, raised under BOOT) and a send double that records every message. */
function makeDeps() {
  const resolve = mock.fn();
  /** @type {PendingHolder} */
  const holder = {
    pending: new Map([
      [
        7,
        {
          type: "permission",
          resolve,
          msg: /** @type {OutMsg} */ ({ type: "permission", id: 7, boot: BOOT }),
        },
      ],
    ]),
    activitySeq: 0,
    chat: createChatWindow(),
  };
  /** @type {OutMsg[]} */
  const sent = [];
  const deps = {
    log: mock.fn(),
    send: (/** @type {OutMsg} */ o) => void sent.push(o),
    inbox: { push: mock.fn() },
    holder,
    session: /** @type {SessionState} */ (/** @type {unknown} */ ({})),
  };
  return { deps, holder, resolve, sent };
}

/** @param {number} id @param {unknown} boot */
const reply = (id, boot) =>
  Buffer.from(JSON.stringify({ type: "reply", id, boot, payload: { allow: true } }));

test("an applied reply gets one reply_result applied:true and resolves the card once", () => {
  const { deps, holder, resolve, sent } = makeDeps();
  handleClientMessage(reply(7, BOOT), deps);
  assert.deepEqual(sent, [{ type: "reply_result", id: 7, applied: true }]);
  assert.equal(resolve.mock.callCount(), 1);
  assert.equal(holder.pending.has(7), false);
});

test("a reply stamped with another boot gets reply_result not applied (server restarted); the card stays open", () => {
  const { deps, holder, resolve, sent } = makeDeps();
  handleClientMessage(reply(7, "boot-of-an-earlier-run"), deps);
  assert.deepEqual(sent, [
    { type: "reply_result", id: 7, applied: false, reason: NOT_APPLIED.restarted },
  ]);
  assert.equal(resolve.mock.callCount(), 0);
  assert.deepEqual([...holder.pending.keys()], [7]);
});

test("a reply to an unknown card id gets reply_result not applied; the open card is untouched", () => {
  const { deps, holder, resolve, sent } = makeDeps();
  handleClientMessage(reply(99, BOOT), deps);
  assert.deepEqual(sent, [
    { type: "reply_result", id: 99, applied: false, reason: NOT_APPLIED.unknown },
  ]);
  assert.equal(resolve.mock.callCount(), 0);
  assert.deepEqual([...holder.pending.keys()], [7]);
  assert.equal(holder.activitySeq, 0);
});
