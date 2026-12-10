import { test } from "node:test";
import assert from "node:assert/strict";
import { cardView } from "./card-view.js";

/** @param {Partial<import("../../core/state.js").Approval>} extra */
const card = (extra = {}) => ({
  id: 1,
  key: "b#1#0",
  kind: /** @type {const} */ ("ask"),
  boot: "b",
  replay: "{}",
  at: 0,
  ...extra,
});

void test("a sending card shows Sending… and is locked; a settled one wins over sending", () => {
  const payload = { answers: { q: "a" } };
  assert.deepEqual(cardView(card({ sending: { payload, note: "✓ Answered" } })), {
    state: "sending",
    note: "Sending…",
    locked: true,
    denied: false,
  });
  const replaced = card({
    sending: { payload, note: "✓ Answered" },
    settled: { note: "Replaced" },
  });
  assert.equal(cardView(replaced).state, "settled");
  assert.equal(cardView(replaced).note, "Replaced");
});

void test("a refused card is editable, says why in plain words and keeps the answer", () => {
  const payload = { values: { name: "x" } };
  const v = cardView(card({ refused: { reason: "the screen ended", payload } }));
  assert.deepEqual(v, {
    state: "refused",
    note: "Not applied: the screen ended",
    locked: false,
    denied: true,
    kept: payload,
  });
  assert.equal(cardView(card({ refused: { reason: "", payload } })).note, "Not applied.");
});

void test("an open card is editable with no note; a settled card keeps its note and denied mark", () => {
  assert.deepEqual(cardView(card()), { state: "open", note: "", locked: false, denied: false });
  assert.deepEqual(cardView(card({ settled: { note: "✕ Skipped", denied: true } })), {
    state: "settled",
    note: "✕ Skipped",
    locked: true,
    denied: true,
  });
});
