// store.js under bare node: the Zustand store folds messages through the reducer, keeps untouched
// slices by reference, and applies the local changes. No DOM, no socket.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { initialState } from "./state.js";
import { makeStore, useStore } from "./store.js";
import { otherSessions } from "../features/tasks/tasks-view.js";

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

void test("addUser keeps the typed turn pending with the injected cid; the chat waits for its ack (#176)", () => {
  const store = makeStore({ newCid: () => "c1" });
  assert.equal(store.addUser("hi"), "c1");
  store.addUser("pic", ["data:a"]);
  const s = store.getState();
  assert.deepEqual(s.chat, []);
  assert.deepEqual(s.pendingTurns, [
    { cid: "c1", text: "hi" },
    { cid: "c1", text: "pic", images: ["data:a"] },
  ]);
});

void test("a status stream message with two live sessions gives the other key; the same keys notify no one (#271)", () => {
  const store = makeStore();
  assert.deepEqual(otherSessions(store.getState().liveKeys, "k1"), new Set());
  store.markLiveSessions({
    state: "idle",
    sessionList: [{ key: "k1" }, { key: "k2" }, { id: "x" }],
  });
  const keys = store.getState().liveKeys;
  assert.deepEqual(keys, ["k1", "k2"]);
  assert.deepEqual(otherSessions(keys, "k1"), new Set(["k2"]));
  let calls = 0;
  store.api.subscribe(() => (calls += 1));
  store.markLiveSessions({ sessionList: [{ key: "k1" }, { key: "k2" }] });
  assert.equal(calls, 0);
  store.markLiveSessions({ sessionList: [{ key: "k1" }] });
  assert.deepEqual(otherSessions(store.getState().liveKeys, "k1"), new Set());
});

void test("#327 the stream's sessions become liveRows: SDK id, and the card text only of a card entry; the same rows notify no one", () => {
  const store = makeStore();
  const list = [
    { key: "k1", id: "A", waiting: "busy line" },
    { key: "k2", id: "B", waiting: "Allow Bash?", card: true },
    { key: "k3", id: null },
  ];
  store.markLiveSessions({ sessionList: list });
  assert.deepEqual(store.getState().liveRows, [
    { key: "k1", id: "A" },
    { key: "k2", id: "B", waiting: "Allow Bash?" },
    { key: "k3", id: null },
  ]);
  let calls = 0;
  store.api.subscribe(() => (calls += 1));
  store.markLiveSessions({ sessionList: list });
  assert.equal(calls, 0);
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
