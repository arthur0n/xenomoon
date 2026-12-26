// The sessions of one hub row (hub-sessions.js): the items sessionsOf builds from the project's
// sessionList, and the target of a new session. Plain data in, plain data out.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isSessionKey,
  newSessionTarget,
  rowOpenTarget,
  sessionTabName,
  sessionsOf,
} from "./hub-sessions.js";
import { tabNameOf } from "./hub-rows.js";

/** @typedef {import("./hub-rows.js").HubViewRow} HubViewRow */

/** An on row at port 4100 whose status carries `list` as its sessionList.
 * @param {unknown} list @param {Record<string, unknown>} [over] @returns {HubViewRow} */
function onRow(list, over = {}) {
  const status = { name: "alpha", path: "/p", state: "idle", sessionList: list };
  return /** @type {HubViewRow} */ (
    /** @type {unknown} */ ({ id: "a1", name: "alpha", port: 4100, state: "on", status, ...over })
  );
}

void test("sessionsOf: one item per valid entry, in order, with address and tab name", () => {
  const items = sessionsOf(
    onRow([
      { key: "k-1", state: "idle", lastLine: "done" },
      { key: "k2", state: "stuck", lastLine: "hung" },
    ]),
  );
  assert.deepEqual(items, [
    {
      key: "k-1",
      state: "idle",
      label: "idle",
      text: "done",
      address: "http://127.0.0.1:4100/?session=k-1",
      tabName: "xenomoon-session-k-1",
    },
    {
      key: "k2",
      state: "stuck",
      label: "stuck",
      text: "hung",
      address: "http://127.0.0.1:4100/?session=k2",
      tabName: "xenomoon-session-k2",
    },
  ]);
});

void test("sessionsOf: `issues` becomes one text of labels; none, an empty list or an older server's entry has none (#271)", () => {
  const items = sessionsOf(
    onRow([
      { key: "a", state: "working", lastLine: "x", issues: [12] },
      { key: "b", state: "idle", lastLine: "y", issues: ["x#12", 7, null, ""] },
      { key: "c", state: "idle", lastLine: "z", issues: [] },
      { key: "d", state: "idle", lastLine: "w" },
      { key: "e", state: "idle", lastLine: "v", issues: "12" },
    ]),
  );
  assert.deepEqual(
    items.map((s) => s.issues),
    ["#12", "x#12, #7", undefined, undefined, undefined],
  );
  assert.equal("issues" in (items[3] ?? {}), false);
});

void test("sessionsOf: waiting shows as needs-you with its waiting text, else its last line, else a sentence", () => {
  const items = sessionsOf(
    onRow([
      { key: "a", state: "waiting", waiting: "Pick one", lastLine: "x" },
      { key: "b", state: "waiting", lastLine: "Which file?" },
      { key: "c", state: "waiting" },
    ]),
  );
  assert.deepEqual(
    items.map((s) => [s.state, s.label, s.text]),
    [
      ["needs-you", "needs you", "Pick one"],
      ["needs-you", "needs you", "Which file?"],
      ["needs-you", "needs you", "It is waiting for you."],
    ],
  );
});

void test("sessionsOf: working shows its activity with the project folder cut out, else its last line", () => {
  const items = sessionsOf(
    onRow([
      { key: "a", state: "working", activity: "Read /p/src/a.js", lastLine: "old" },
      { key: "b", state: "working", lastLine: "thinking" },
      { key: "c", state: "idle", activity: "Read /p/src/a.js", lastLine: "rest" },
    ]),
  );
  assert.deepEqual(
    items.map((s) => s.text),
    ["Read src/a.js", "thinking", "rest"],
  );
});

void test("sessionsOf: a text that is no text counts as empty, and line breaks make one line", () => {
  const items = sessionsOf(
    onRow([
      { key: "a", state: "idle", lastLine: { not: "text" } },
      { key: "b", state: "working", activity: 5, lastLine: 7 },
      { key: "c", state: "idle", lastLine: "one\r\ntwo \n\n three" },
    ]),
  );
  assert.deepEqual(
    items.map((s) => s.text),
    ["", "", "one two three"],
  );
});

void test("sessionsOf: a state that is not one of the four shows as idle", () => {
  const items = sessionsOf(
    onRow([
      { key: "a", state: "sleeping", lastLine: "z" },
      { key: "b", lastLine: "y" },
    ]),
  );
  assert.deepEqual(
    items.map((s) => [s.state, s.label]),
    [
      ["idle", "idle"],
      ["idle", "idle"],
    ],
  );
});

void test("sessionsOf: an entry that is no object or has no non-empty text key is dropped", () => {
  const items = sessionsOf(
    onRow([
      null,
      "k",
      7,
      { state: "idle" },
      { key: "", state: "idle" },
      { key: 3, state: "idle" },
      { key: "good", state: "idle" },
    ]),
  );
  assert.deepEqual(
    items.map((s) => s.key),
    ["good"],
  );
});

void test("sessionsOf: a row that is off or has no valid port gives no sessions", () => {
  const list = [{ key: "k", state: "idle" }];
  assert.deepEqual(sessionsOf(onRow(list, { state: "off" })), []);
  assert.deepEqual(sessionsOf(onRow(list, { port: null })), []);
  assert.deepEqual(sessionsOf(onRow(list, { port: 70000 })), []);
});

void test("sessionsOf: a missing or non-array list gives no sessions", () => {
  assert.deepEqual(sessionsOf(onRow(undefined)), []);
  assert.deepEqual(sessionsOf(onRow({ 0: { key: "k" } })), []);
  assert.deepEqual(sessionsOf(onRow("k")), []);
  assert.deepEqual(sessionsOf(/** @type {HubViewRow} */ ({ ...onRow([]), status: undefined })), []);
});

void test("sessionsOf: a key that fails isSessionKey is dropped; a valid key is the tab name as it is", () => {
  const items = sessionsOf(
    onRow([
      { key: "a/b c:é.9_-Z", state: "idle" },
      { key: ".", state: "idle" },
      { key: "..", state: "idle" },
      { key: "ok_-9Z", state: "idle" },
    ]),
  );
  assert.deepEqual(
    items.map((s) => [s.key, s.tabName]),
    [["ok_-9Z", "xenomoon-session-ok_-9Z"]],
  );
});

void test("newSessionTarget: the row's address with no query, and a name that differs per token", () => {
  const row = onRow([]);
  const a = newSessionTarget(row, "t1");
  const b = newSessionTarget(row, "t2");
  assert.equal(a?.address, "http://127.0.0.1:4100/");
  assert.equal(a?.name, "xenomoon-new-a1-4100-t1");
  assert.notEqual(a?.name, b?.name);
});

void test("newSessionTarget: the token is cleaned for a window name; no address gives null", () => {
  assert.equal(newSessionTarget(onRow([]), "x y/1")?.name, "xenomoon-new-a1-4100-x_y_1");
  assert.equal(newSessionTarget(onRow([], { state: "off" }), "t"), null);
  assert.equal(newSessionTarget(onRow([], { port: null }), "t"), null);
});

void test("isSessionKey: a UUID and 128 allowed characters pass; empty, dots, 129, slash, space, % and non-text fail", () => {
  assert.equal(isSessionKey("3f2b8c1e-9a4d-4e6b-8c7a-1d2e3f4a5b6c"), true);
  assert.equal(isSessionKey("a_-Z9".repeat(25) + "abc"), true);
  assert.equal(isSessionKey("a".repeat(128)), true);
  for (const bad of ["", ".", "..", "a".repeat(129), "a/b", "a b", "a%2Fb", "a%", "é"]) {
    assert.equal(isSessionKey(bad), false, JSON.stringify(bad));
  }
  for (const bad of [null, undefined, 7, {}, ["k"]]) {
    assert.equal(isSessionKey(bad), false, typeof bad);
  }
});

void test("sessionsOf: a working entry on a row whose status.path is a number does not throw and shows its activity", () => {
  const row = onRow([{ key: "k1", state: "working", activity: "Edit file.js" }], {});
  /** @type {Record<string, unknown>} */ (row.status)["path"] = 42;
  const items = sessionsOf(row);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.text, "Edit file.js");
});

void test("sessionTabName: one name per session key, the same name sessionsOf gives the item", () => {
  assert.equal(sessionTabName("k-1"), "xenomoon-session-k-1");
  assert.notEqual(sessionTabName("k1"), sessionTabName("k2"));
  const row = onRow([{ key: "k1", state: "idle" }]);
  assert.equal(sessionsOf(row)[0]?.tabName, sessionTabName("k1"));
});

void test("a session tab name never equals a new-session name, also for the key new-<token>", () => {
  const row = onRow([{ key: "new-t1", state: "idle" }]);
  const tab = sessionsOf(row)[0]?.tabName;
  const fresh = newSessionTarget(row, "t1")?.name;
  assert.equal(tab, "xenomoon-session-new-t1");
  assert.equal(fresh, "xenomoon-new-a1-4100-t1");
  assert.notEqual(tab, fresh);
});

void test("rowOpenTarget: with openKey, that session's page in the tab session Open uses (#192)", () => {
  const row = onRow([{ key: "k1" }, { key: "k2" }]);
  /** @type {Record<string, unknown>} */ (row.status)["openKey"] = "k1";
  const item = sessionsOf(row)[0];
  assert.deepEqual(rowOpenTarget(row), { address: item?.address, name: item?.tabName });
  assert.deepEqual(rowOpenTarget(row), {
    address: "http://127.0.0.1:4100/?session=k1",
    name: sessionTabName("k1"),
  });
});

void test("rowOpenTarget: without openKey (older server) the newest live session of the list (#192)", () => {
  assert.deepEqual(rowOpenTarget(onRow([{ key: "k1" }, { key: "k2" }])), {
    address: "http://127.0.0.1:4100/?session=k2",
    name: sessionTabName("k2"),
  });
});

void test("rowOpenTarget: no live session starts one on the bare page in the row's tab; no address is null (#192)", () => {
  const row = onRow([]);
  /** @type {Record<string, unknown>} */ (row.status)["openKey"] = null;
  assert.deepEqual(rowOpenTarget(row), { address: "http://127.0.0.1:4100/", name: tabNameOf(row) });
  assert.equal(rowOpenTarget(onRow([{ key: "k1" }], { state: "off" })), null);
});
