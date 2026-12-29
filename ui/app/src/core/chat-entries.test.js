// Tests for the chat list's one write path (chat-entries.js addEntry): what a page typed stays on
// its entry when the server's copy of the same entry comes again (#310).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeStore } from "./store.js";
import { chatRows } from "../features/chat/chat-view.js";

/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */

void test("a reconnect's history after the ack keeps the file names of a file-only turn, which stays drawn", () => {
  const store = makeStore({ newCid: () => "c1" });
  store.addUser("", [], ["a.md"]);
  const entry = { kind: "user", cid: "c1", text: "", seq: 4, at: 1000 };
  store.dispatch(/** @type {ServerMsg} */ ({ type: "user_ack", cid: "c1", text: "", entries: [entry] })); // prettier-ignore
  assert.deepEqual(
    store.getState().chat[0]?.files,
    ["a.md"],
    "the ack takes the pending turn's names",
  );
  store.dispatch(/** @type {ServerMsg} */ ({ type: "history", entries: [{ ...entry }] }));
  const s = store.getState();
  assert.deepEqual(s.chat[0]?.files, ["a.md"], "the history keeps them");
  assert.equal(chatRows(s.chat, s.approvals, s.pendingTurns).length, 1, "the turn is still drawn");
});
