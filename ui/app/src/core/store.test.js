// store.js under bare node: the Zustand store folds messages through the old reducer, keeps untouched
// slices by reference, and applies the old page's local changes. No DOM, no socket.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { initialState } from "../../../client/core/store.js";
import { makeStore, useStore } from "./store.js";

/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */
/** @param {object} m @returns {ServerMsg} */
const msg = (m) => /** @type {ServerMsg} */ (m);

void test("starts from the old page's initialState()", () => {
  assert.deepEqual(makeStore().getState(), initialState());
});

void test("dispatch folds through reduce and keeps untouched slices by reference", () => {
  const store = makeStore();
  const before = store.getState();
  const tasks = /** @type {any[]} */ ([]);
  store.dispatch(msg({ type: "tasks", tasks }));
  const after = store.getState();
  assert.equal(after.tasks, tasks);
  assert.equal(after.chat, before.chat);
  assert.equal(after.session, before.session);
  assert.equal(after.pulse, before.pulse);
});

void test("a message the reducer ignores notifies no subscriber", () => {
  const store = makeStore();
  let calls = 0;
  store.api.subscribe(() => (calls += 1));
  store.dispatch(msg({ type: "user_ack", cid: "unknown" }));
  assert.equal(calls, 0);
});

void test("markOpen and markClosed make the old page's connection changes", () => {
  const store = makeStore();
  store.markReconnecting();
  store.update((s) => ({ ...s, busy: true, thinking: { active: true, label: "x" } }));
  store.markOpen();
  assert.deepEqual(store.getState().connection, { open: true });
  assert.equal(store.getState().session.status, "running");
  store.markClosed();
  const s = store.getState();
  assert.deepEqual(
    [s.connection, s.busy, s.thinking],
    [{ open: false }, false, { active: false, label: "" }],
  );
});

void test("addUser pushes a pending user turn with the injected cid", () => {
  const store = makeStore({ newCid: () => "c1" });
  assert.equal(store.addUser("hi"), "c1");
  store.addUser("pic", ["data:a"]);
  const s = store.getState();
  assert.deepEqual(s.chat, [
    { kind: "user", text: "hi", cid: "c1" },
    { kind: "user", text: "pic", images: ["data:a"], cid: "c1" },
  ]);
  assert.deepEqual(s.pendingTurns, ["c1", "c1"]);
});

void test("useStore returns the selected part of the given store's state", () => {
  const store = makeStore();
  const View = () =>
    createElement(
      "i",
      null,
      useStore((s) => s.policy, store),
    );
  assert.equal(renderToString(createElement(View)), "<i>ask</i>");
});
