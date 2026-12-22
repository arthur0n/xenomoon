// approval-actions.js under bare node: reply before settle, at most one reply per card, the reopen
// rule after a replay, and the pending selector. A fake `send` records every message.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStore } from "../../core/store.js";
import { answerApproval, pendingApprovals } from "./approval-actions.js";

/** @typedef {import("../../../../lib/types.js").ServerMsg} ServerMsg */
/** @typedef {import("../../core/store.js").AppStore} AppStore */
const card = { type: "permission", id: 1, boot: "b1", toolName: "Bash", input: { command: "ls" } };

/** @param {object} [m] */
function setup(m = card) {
  const store = makeStore();
  store.dispatch(/** @type {ServerMsg} */ (m));
  /** @type {{ msg: object, settledAtSend: unknown }[]} */
  const sent = [];
  const send = (/** @type {object} */ msg) =>
    sent.push({ msg, settledAtSend: store.getState().approvals.at(-1)?.settled });
  return { store, send, sent };
}

/** The approval at index `i` (asserted present). @param {AppStore} store @param {number} [i] */
function at(store, i = 0) {
  const a = store.getState().approvals[i];
  assert.ok(a);
  return a;
}

void test("answerApproval sends the reply with id, boot and the card's note (#176), then marks the card sending", () => {
  const { store, send, sent } = setup();
  assert.equal(answerApproval({ store, send }, at(store), { allow: true }, "Allowed"), true);
  assert.deepEqual(sent, [
    {
      msg: { type: "reply", id: 1, boot: "b1", payload: { allow: true }, note: "Allowed" },
      settledAtSend: undefined,
    },
  ]);
  assert.equal(at(store).settled, undefined);
  assert.deepEqual(at(store).sending, { payload: { allow: true }, note: "Allowed" });
});

void test("a second answer to the same card sends nothing and changes nothing", () => {
  const { store, send, sent } = setup();
  const a = at(store);
  answerApproval({ store, send }, a, { allow: false }, "Denied", true);
  const after = store.getState();
  assert.equal(answerApproval({ store, send }, a, { allow: true }, "Allowed"), false);
  assert.equal(sent.length, 1);
  assert.equal(store.getState(), after);
  assert.deepEqual(at(store).sending, { payload: { allow: false }, note: "Denied", denied: true });
});

void test("a card without boot replies with boot ''", () => {
  const { store, send, sent } = setup({ ...card, boot: undefined });
  answerApproval({ store, send }, at(store), { cancelled: true }, "Cancelled");
  assert.deepEqual(sent[0]?.msg, { type: "reply", id: 1, boot: "", payload: { cancelled: true }, note: "Cancelled" }); // prettier-ignore
});

void test("a replay after a settle reopens the card, and answering it sends again", () => {
  const { store, send, sent } = setup();
  answerApproval({ store, send }, at(store), { allow: true }, "Allowed");
  store.dispatch({ type: "reply_result", id: 1, applied: true });
  store.dispatch(/** @type {ServerMsg} */ (card));
  const reopened = pendingApprovals(store.getState().approvals);
  assert.deepEqual(
    reopened.map((a) => a.key),
    ["b1#1#1"],
  );
  assert.equal(answerApproval({ store, send }, at(store, 1), { allow: true }, "Allowed"), true);
  assert.equal(sent.length, 2);
  store.dispatch({ type: "reply_result", id: 1, applied: true });
  assert.deepEqual(pendingApprovals(store.getState().approvals), []);
});
