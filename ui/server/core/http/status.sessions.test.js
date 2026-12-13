// The per-session list of the status snapshot (#156): order, id, state and card text per session.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { statusPayload, STUCK_AFTER_MS } = await import("./status.js");

/** @typedef {import("./status.js").StatusSession} StatusSession */

const ENV = { name: "demo", path: "/p/demo", domain: "webapp", port: 3117, pid: 42 };
const NOW = Date.UTC(2026, 10, 9, 12, 0, 0);

/** @param {Partial<{ key: string, id: string | null, pending: [number, unknown][], busy: boolean, lastLine: string, activity: string, runningAgents: number, textWait: string, lastMessageAt: number }>} [o]
 * @returns {StatusSession} */
function fake(o = {}) {
  return /** @type {StatusSession} */ (
    /** @type {unknown} */ ({
      key: o.key ?? "k0",
      id: o.id ?? null,
      pending: new Map(o.pending ?? []),
      busy: { value: o.busy ?? false },
      lastLine: o.lastLine ?? "",
      activity: o.activity ?? "",
      runningAgents: o.runningAgents ?? 0,
      activitySeq: 0,
      textWait: { sent: true, line: o.textWait ?? "" },
      ...(o.lastMessageAt === undefined ? {} : { lastMessageAt: o.lastMessageAt }),
    })
  );
}

/** @param {string} text */
const card = (text) => ({
  type: "ask",
  resolve: () => {},
  msg: { type: "ask", id: 1, input: { questions: [{ question: text }] } },
});

/** @param {StatusSession[]} sessions @param {string[]} [blocked] */
const list = (sessions, blocked) => statusPayload(sessions, NOW, ENV, blocked).sessionList ?? [];

test("sessionList: one entry per session, in the order given, with key and id (null until set)", () => {
  const out = list([fake({ key: "a" }), fake({ key: "b", id: "sdk-b" }), fake({ key: "c" })]);
  assert.deepEqual(
    out.map((e) => [e.key, e.id]),
    [
      ["a", null],
      ["b", "sdk-b"],
      ["c", null],
    ],
  );
  assert.deepEqual(list([]), []);
});

test("sessionList: a pending card is waiting, and `waiting` is the card's text", () => {
  const [e] = list([fake({ pending: [[1, card("Which db?")]], busy: true })]);
  assert.equal(e?.state, "waiting");
  assert.equal(e?.waiting, "Which db?");
});

test("sessionList: a text wait is waiting without a `waiting` field", () => {
  const [e] = list([fake({ textWait: "Shall I go on?" })]);
  assert.equal(e?.state, "waiting");
  assert.equal("waiting" in (e ?? {}), false);
});

test("sessionList: busy and silent for the stuck time is stuck; a running agent is working", () => {
  const out = list([
    fake({ busy: true, lastMessageAt: NOW - STUCK_AFTER_MS }),
    fake({ runningAgents: 1 }),
    fake({ busy: true, lastMessageAt: NOW - 1000 }),
    fake(),
  ]);
  assert.deepEqual(
    out.map((e) => e.state),
    ["stuck", "working", "working", "idle"],
  );
});

test("sessionList: each entry has its own state and lines; `activity` is absent when empty", () => {
  const out = list([
    fake({ key: "a", busy: true, lastLine: "one", activity: "Bash npm test" }),
    fake({ key: "b", lastLine: "two" }),
  ]);
  assert.deepEqual(out[0], {
    key: "a",
    id: null,
    state: "working",
    lastLine: "one",
    activity: "Bash npm test",
  });
  assert.deepEqual(out[1], { key: "b", id: null, state: "idle", lastLine: "two" });
  assert.equal("activity" in (out[1] ?? {}), false);
});

test("sessionList: the board's blocked issues change no entry, only the merged state", () => {
  const sessions = [fake({ key: "a" }), fake({ key: "b", busy: true, lastLine: "x" })];
  const plain = statusPayload(sessions, NOW, ENV);
  const blocked = statusPayload(sessions, NOW, ENV, ["#7"]);
  assert.deepEqual(blocked.sessionList, plain.sessionList);
  assert.deepEqual(
    blocked.sessionList?.map((e) => e.state),
    ["idle", "working"],
  );
  assert.equal(plain.state, "working");
  assert.equal(blocked.state, "waiting");
});

test("sessionList: the merged fields are what they were without the list", () => {
  const ask = card("Which db?");
  const p = statusPayload(
    [fake({ busy: true, lastLine: "a" }), fake({ pending: [[1, ask]] })],
    NOW,
    ENV,
  );
  const { sessionList: _list, paused: _paused, running: _running, ...merged } = p; // #168 fields
  assert.equal(merged.state, "waiting");
  assert.equal(merged.sessions, 2);
  assert.equal(merged.lastLine, "Which db?");
  assert.deepEqual(Object.keys(merged).sort(), [
    "at",
    "domain",
    "lastLine",
    "name",
    "path",
    "pid",
    "port",
    "sessions",
    "state",
    "waitingKey",
  ]);
});
