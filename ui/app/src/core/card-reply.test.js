// A card reply waits for its `reply_result` (#132): clicked → sending with the answer kept;
// applied → settled; not applied → open again with the reason and the kept answer; other messages
// in between (a replay of the same card included) keep it sending; a result for a gone card is ignored.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeStore } from "./store.js";
import { answerApproval, pendingApprovals } from "../features/approvals/approval-actions.js";

/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */
const card = /** @type {ServerMsg} */ ({
  type: "form",
  id: 7,
  boot: "b1",
  agent: "main",
  input: { title: "t" },
});
const answer = { values: { name: "x" } };

/** A store holding `card`, answered once. */
function clicked() {
  const store = makeStore();
  store.dispatch(card);
  /** @type {object[]} */
  const sent = [];
  const send = (/** @type {object} */ m) => sent.push(m);
  const first = store.getState().approvals[0];
  assert.ok(first);
  answerApproval({ store, send }, first, answer, "✓ Submitted");
  const one = () => {
    const a = store.getState().approvals[0];
    assert.ok(a);
    return a;
  };
  return { store, send, sent, one };
}

void test("a clicked card is pending, not settled, and keeps the answer", () => {
  const { store, one } = clicked();
  assert.equal(one().settled, undefined);
  assert.deepEqual(one().sending, { payload: answer, note: "✓ Submitted" });
  assert.equal(pendingApprovals(store.getState().approvals).length, 1);
});

void test("an applied reply_result settles the card with the click's note", () => {
  const { store, one } = clicked();
  store.dispatch({ type: "reply_result", id: 7, applied: true });
  assert.deepEqual(one().settled, { note: "✓ Submitted" });
  assert.equal(one().sending, undefined);
  assert.deepEqual(pendingApprovals(store.getState().approvals), []);
});

void test("a refused reply_result opens the card again with the reason and the kept answer", () => {
  const { store, send, sent, one } = clicked();
  store.dispatch({ type: "reply_result", id: 7, applied: false, reason: "name taken" });
  assert.equal(one().settled, undefined);
  assert.equal(one().sending, undefined);
  assert.deepEqual(one().refused, { reason: "name taken", payload: answer });
  const again = { values: { name: "y" } };
  assert.equal(answerApproval({ store, send }, one(), again, "✓ Submitted"), true);
  assert.equal(sent.length, 2);
  assert.equal(one().refused, undefined);
  assert.deepEqual(one().sending, { payload: again, note: "✓ Submitted" });
});

void test("a delayed result: a replay of the same card and other messages keep it sending", () => {
  const { store, one } = clicked();
  store.dispatch({ type: "policy", value: "ask" });
  store.dispatch({ type: "tasks", tasks: [] });
  store.dispatch(card); // resync replay lists the card as still open
  assert.equal(store.getState().approvals.length, 1);
  assert.deepEqual(one().sending, { payload: answer, note: "✓ Submitted" });
  store.dispatch({ type: "reply_result", id: 7, applied: true });
  assert.deepEqual(one().settled, { note: "✓ Submitted" });
});

void test("a reply_result for an unknown id or an unclicked card changes nothing", () => {
  const { store } = clicked();
  const before = store.getState();
  store.dispatch({ type: "reply_result", id: 99, applied: true });
  assert.equal(store.getState(), before);
  const fresh = makeStore();
  fresh.dispatch(card);
  const open = fresh.getState();
  fresh.dispatch({ type: "reply_result", id: 7, applied: false, reason: "x" });
  assert.equal(fresh.getState(), open);
});

void test("a reply_result for a card a newer screen replaced is ignored", () => {
  const { store, one } = clicked();
  store.dispatch(/** @type {ServerMsg} */ ({ ...card, input: { title: "newer" } }));
  const before = store.getState();
  store.dispatch({ type: "reply_result", id: 7, applied: false, reason: "late" });
  assert.equal(store.getState(), before);
  assert.deepEqual(one().settled, { note: "Replaced by a newer screen" });
  assert.equal(store.getState().approvals[1]?.refused, undefined);
});
