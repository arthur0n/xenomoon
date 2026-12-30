// The per-session list of the status snapshot (#156): order, id, state and card text per session.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { statusPayload, STUCK_AFTER_MS } = await import("./status.js");

/** @typedef {import("./status.js").StatusSession} StatusSession */

const ENV = { name: "demo", path: "/p/demo", domain: "webapp", port: 3117, pid: 42 };
const NOW = Date.UTC(2026, 10, 9, 12, 0, 0);

/** @param {Partial<{ key: string, id: string | null, pending: [number, unknown][], busy: boolean, lastLine: string, activity: string, runningAgents: number, textWait: string, lastMessageAt: number, seq: number }>} [o]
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
      activitySeq: o.seq ?? 0,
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
  assert.equal(e?.card, true, "#327: a card in its chat, for another session's page");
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

test("sessionList: every live session is listed, also an idle one with no id, no page and no card (#192)", () => {
  const out = list([fake({ key: "idle" }), fake({ key: "held", textWait: "Go on?" }), fake({ key: "busy", busy: true })]); // prettier-ignore
  assert.deepEqual(
    out.map((e) => e.key),
    ["idle", "held", "busy"],
  );
});

test("sessionList: a session that asked an open board question is waiting with its text; others are not (#192)", () => {
  const q = { id: "q1", title: "Which colour?", owner: "user", status: "pending", kind: "question", askedBy: "asker" }; // prettier-ignore
  const done = { ...q, id: "q2", title: "Old", status: "done", askedBy: "other" };
  const tasks = /** @type {import("../../../lib/types.js").Task[]} */ ([q, done]);
  // `askedBy` is the asking session's SDK id (#327).
  const p = statusPayload(
    [fake({ key: "k-asker", id: "asker" }), fake({ key: "k-other", id: "other" })],
    NOW,
    ENV,
    [],
    {
      // prettier-ignore
      paused: false,
      externalRuns: 0,
      tasks,
    },
  );
  assert.deepEqual(p.sessionList?.[0], {
    key: "k-asker",
    id: "asker",
    state: "waiting",
    lastLine: "",
    waiting: "Which colour?",
  });
  assert.equal(p.sessionList?.[1]?.state, "idle");
});

test("sessionList: a card's text beats the board question's as `waiting` (#192)", () => {
  const q = { id: "q1", title: "Board one", owner: "user", status: "pending", kind: "question", askedBy: "a" }; // prettier-ignore
  const p = statusPayload(
    [fake({ key: "a", id: "a", pending: [[1, card("Card one")]] })],
    NOW,
    ENV,
    [],
    {
      // prettier-ignore
      paused: false,
      externalRuns: 0,
      tasks: /** @type {import("../../../lib/types.js").Task[]} */ ([q]),
    },
  );
  assert.equal(p.sessionList?.[0]?.waiting, "Card one");
});

test("sessionList: the merged fields are what they were without the list", () => {
  const ask = card("Which db?");
  const p = statusPayload(
    [fake({ busy: true, lastLine: "a" }), fake({ pending: [[1, ask]] })],
    NOW,
    ENV,
  );
  // #168 fields (and cardOpen beside running), #192's openKey and #216's alerts
  const { sessionList: _list, paused: _paused, running: _running, cardOpen: _card, openKey: _key, alerts: _alerts, ...merged } = p; // prettier-ignore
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

/** A flow task of `issue` held by `session`. @param {string} id @param {string} issue
 * @param {string | undefined} session @param {"pending" | "done"} [status] */
const flow = (id, issue, session, status = "pending") => ({
  id,
  title: `#${issue} · build`,
  owner: "agent",
  status,
  kind: "flow",
  flow: { issue, step: "build", ...(session ? { session } : {}) },
});

/** The sessionList of sessions `keys` over the board `tasks`; each session's SDK id is its key here
 * (the board names a session by its id, #327). @param {string[]} keys @param {unknown[]} tasks */
const held = (keys, tasks) =>
  statusPayload(
    keys.map((key) => fake({ key, id: key })),
    NOW,
    ENV,
    [],
    {
      paused: false,
      externalRuns: 0,
      tasks: /** @type {import("../../../lib/types.js").Task[]} */ (tasks),
    },
  ).sessionList ?? [];

test("sessionList: `issues` lists the open flows each session holds, in board order (#271)", () => {
  const out = held(
    ["a", "b", "c"],
    [flow("f1", "12", "a"), flow("f2", "15", "b"), flow("f3", "7", "b")],
  );
  assert.deepEqual(out[0]?.issues, [12]);
  assert.deepEqual(out[1]?.issues, [15, 7]);
  assert.equal("issues" in (out[2] ?? {}), false, "a session with no flow has no `issues`");
});

test("sessionList: a Done flow, a free flow and another session's flow are not listed (#271)", () => {
  const out = held(
    ["a"],
    [flow("f1", "12", "a", "done"), flow("f2", "13", undefined), flow("f3", "14", "z")],
  );
  assert.equal("issues" in (out[0] ?? {}), false);
});

test("sessionList: a repo-keyed flow is listed as its key text (#271)", () => {
  const [e] = held(["a"], [flow("f1", "x#12", "a"), flow("f2", "3", "a")]);
  assert.deepEqual(e?.issues, ["x#12", 3]);
});

/** A board question asked by the session `by`. @param {string} by */
const boardQ = (by) =>
  /** @type {import("../../../lib/types.js").Task[]} */ ([
    {
      id: "q1",
      title: "Board one",
      owner: "user",
      status: "pending",
      kind: "question",
      askedBy: by,
    },
  ]);

/** lastLine and openKey of the payload. @param {StatusSession[]} sessions @param {string[]} [blocked]
 * @param {import("../../../lib/types.js").Task[]} [tasks] */
const pick = (sessions, blocked = [], tasks = []) => {
  const p = statusPayload(sessions, NOW, ENV, blocked, { paused: false, externalRuns: 0, tasks });
  return [p.lastLine, p.openKey];
};

test("openKey: a card asker gives the row text and openKey, before blocked, text wait and board (#192)", () => {
  const sessions = [
    fake({ key: "wait", textWait: "Go on?", seq: 1 }),
    fake({ key: "card", pending: [[1, card("Which db?")]], busy: true, seq: 2 }),
    fake({ key: "new", lastLine: "newest", seq: 9 }),
  ];
  assert.deepEqual(pick(sessions, ["7"], boardQ("wait")), ["Which db?", "card"]);
});

test("openKey: a blocked line goes to the newest live session, before a text wait (#192)", () => {
  const sessions = [
    fake({ key: "wait", textWait: "Go on?", seq: 1 }),
    fake({ key: "new", seq: 9 }),
  ];
  assert.deepEqual(pick(sessions, ["7"]), ["blocked: #7", "new"]);
});

test("openKey: a text wait goes to its own session, before a board asker (#192)", () => {
  const sessions = [
    fake({ key: "asker", seq: 1 }),
    fake({ key: "wait", textWait: "Go on?", seq: 2 }),
    fake({ key: "new", lastLine: "newest", seq: 9 }),
  ];
  assert.deepEqual(pick(sessions, [], boardQ("asker")), ["Go on?", "wait"]);
});

test("openKey: a board asker gives its question and its key (#192)", () => {
  const sessions = [
    fake({ key: "asker", id: "asker", seq: 1 }),
    fake({ key: "new", lastLine: "newest", seq: 9 }),
  ];
  assert.deepEqual(pick(sessions, [], boardQ("asker")), ["Board one", "asker"]);
});

test("openKey: else the newest live session's last line and key; null with no live session (#192)", () => {
  const sessions = [
    fake({ key: "old", lastLine: "old", seq: 1 }),
    fake({ key: "new", lastLine: "newest", seq: 9 }),
  ];
  assert.deepEqual(pick(sessions), ["newest", "new"]);
  assert.deepEqual(pick([]), ["", null]);
  assert.deepEqual(pick([], ["7"]), ["blocked: #7", null]);
});
