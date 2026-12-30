// The status's `waitingKey` (#91): the id of the card a waiting project shows, and the stream event
// a new card sends even when its text is the same. Pure statusPayload calls over fake sessions.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { statusPayload } = await import("./status.js");
const { makeStatusStream } = await import("./status-stream.js");

/** @typedef {import("./status.js").StatusSession} StatusSession */

const ENV = { name: "alpha", path: "/p/alpha", domain: "webapp", port: 3117, pid: 42 };
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const BOOT = "boot-a";

/** A permission card as makeWaitFor builds it. @param {number} id @param {string} [boot] */
const card = (id, boot = BOOT) => ({
  type: "permission",
  resolve: () => {},
  msg: { type: "permission", id, toolName: "Bash", boot },
});

/** @param {[number, unknown][]} [pending] @param {number} [activitySeq] @returns {StatusSession} */
function fake(pending = [], activitySeq = 0) {
  return /** @type {StatusSession} */ (
    /** @type {unknown} */ ({
      pending: new Map(pending),
      busy: { value: false },
      lastLine: "",
      runningAgents: 0,
      activitySeq,
    })
  );
}

/** @param {StatusSession[]} sessions */
const keyOf = (sessions) => statusPayload(sessions, NOW, ENV).waitingKey;

test("waitingKey: waiting gives a key; not waiting gives none", () => {
  const p = statusPayload([fake([[1, card(1)]])], NOW, ENV);
  assert.equal(p.state, "waiting");
  assert.match(p.waitingKey ?? "", /^boot-a:\d+:1$/);
  const idle = statusPayload([fake()], NOW, ENV);
  assert.equal(idle.state, "idle");
  assert.equal("waitingKey" in idle, false);
});

test("waitingKey: the same card seen twice gives the same key", () => {
  const s = fake([[1, card(1)]]);
  assert.equal(keyOf([s]), keyOf([s]));
});

test("waitingKey: a second card in the same session changes the key to the newest card's", () => {
  const s = fake([[1, card(1)]]);
  const first = keyOf([s]);
  s.pending.set(2, card(2));
  const second = keyOf([s]);
  assert.notEqual(second, first);
  assert.match(second ?? "", /:2$/);
});

test("waitingKey: two sessions each with card id 1 give different keys", () => {
  const a = fake([[1, card(1)]], 1);
  const b = fake([[1, card(1)]], 2);
  // b is the most recently active, so it is the one shown; then a.
  const keyB = keyOf([a, b]);
  b.pending.clear();
  const keyA = keyOf([a, b]);
  assert.notEqual(keyA, keyB);
});

test("waitingKey: the same card id after a server restart gives a different key", () => {
  // Session numbers restart with the process too, so the same number stands for both runs here.
  const s = fake([[1, card(1, "boot-a")]]);
  const before = keyOf([s]);
  s.pending.set(1, card(1, "boot-b"));
  assert.notEqual(keyOf([s]), before);
});

/** A stream over a status source the test changes, with a response that records its writes; the
 * test's teardown closes it (which clears the stream's recheck interval).
 * @param {import("node:test").TestContext} t
 * @param {() => import("./status.js").StatusPayload} payload */
function openStream(t, payload) {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  const stream = makeStatusStream({
    payload,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  });
  /** @type {string[]} */
  const writes = [];
  const res = {
    destroyed: false,
    writeHead: () => res,
    on: () => res,
    off: () => res,
    end: () => res,
  };
  const write = (/** @type {string} */ chunk) => writes.push(chunk) > 0;
  stream.handle(
    /** @type {import("node:http").IncomingMessage} */ (/** @type {unknown} */ ({ headers: {} })),
    /** @type {import("node:http").ServerResponse} */ (/** @type {unknown} */ ({ ...res, write })),
  );
  t.after(() => {
    stream.closeAll();
  });
  const notify = () => {
    for (const l of listeners) l();
  };
  return { writes, notify };
}

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @param {Record<string, unknown>[]} tasks @param {StatusSession[]} [sessions] @param {string[]} [blocked] */
const withTasks = (tasks, sessions = [], blocked = []) =>
  statusPayload(sessions, NOW, ENV, blocked, {
    paused: false,
    externalRuns: 0,
    tasks: /** @type {Task[]} */ (/** @type {unknown} */ (tasks)),
  });
// Asked by a session that is no longer live, as in the failed proof.
const QUESTION = { id: "t1", title: "Which db?", owner: "user", status: "pending", kind: "question", askedBy: "s-gone" }; // prettier-ignore

test("an open board question with no card: waiting, its alert key, its title, its issue (#216)", () => {
  const p = withTasks([{ ...QUESTION, issue: 138 }], [fake()]);
  assert.equal(p.state, "waiting");
  assert.equal(p.waitingKey, "q:t1");
  assert.equal(p.waitingIssue, 138);
  assert.equal(p.lastLine, "Which db?");
});

test("an answered question, or an ASYNC TODO alone, does not make the status waiting (#216)", () => {
  const answered = withTasks([{ ...QUESTION, answer: "pg" }], [fake()]);
  assert.equal(answered.state, "idle");
  assert.equal("waitingKey" in answered, false);
  const todo = withTasks(
    [{ id: "t2", title: "Renew", owner: "user", status: "pending" }],
    [fake()],
  );
  assert.equal(todo.state, "idle");
  assert.equal("waitingKey" in todo, false);
});

test("a chat card wins the waitingKey over an open board question; a blocked line keeps none (#216)", () => {
  const p = withTasks([QUESTION], [fake([[1, card(1)]])]);
  assert.equal(p.state, "waiting");
  assert.match(p.waitingKey ?? "", /^boot-a:\d+:1$/);
  const blocked = withTasks([QUESTION], [fake()], ["12"]);
  assert.equal(blocked.lastLine, "blocked: #12");
  assert.equal("waitingKey" in blocked, false);
});

test("a live session's own question gives the row text, waitingKey and waitingIssue together (#216)", () => {
  const ask = { kind: "question", status: "pending", owner: "user" };
  const tasks = [
    { ...ask, id: "t1", title: "First", issue: 101, askedBy: "gone" },
    { ...ask, id: "t2", title: "Second", issue: 202, askedBy: "s2" },
  ];
  const s2 = /** @type {StatusSession} */ ({ ...fake(), key: "k2", id: "s2" }); // askedBy: the SDK id (#327)
  const p = withTasks(tasks, [s2]);
  assert.equal(p.lastLine, "Second");
  assert.equal(p.waitingKey, "q:t2");
  assert.equal(p.waitingIssue, 202);
  assert.deepEqual(
    p.alerts?.map((a) => a.key),
    ["q:t1", "q:t2"],
  );
});

test("a live session's answered question set back to pending is not the row's question (#216)", () => {
  const answered = { id: "t1", kind: "question", status: "pending", answer: "yes", askedBy: "s1", title: "Already answered" }; // prettier-ignore
  const s1 = /** @type {StatusSession} */ ({ ...fake(), key: "s1" });
  const p = withTasks([answered], [s1]);
  assert.notEqual(p.state, "waiting");
  assert.equal("waitingKey" in p, false);
  assert.notEqual(p.lastLine, "Already answered");
  assert.deepEqual(p.alerts, []);
});

test("stream: a board question opening sends one event with waiting and its key (#216)", (t) => {
  /** @type {Record<string, unknown>[]} */
  const tasks = [];
  const { writes, notify } = openStream(t, () => withTasks(tasks));
  tasks.push(QUESTION);
  notify();
  assert.equal(writes.length, 2);
  const parsed = /** @type {unknown} */ (JSON.parse(writes[1]?.slice("data: ".length) ?? ""));
  const sent = /** @type {Record<string, unknown>} */ (parsed);
  assert.equal(sent.state, "waiting");
  assert.equal(sent.waitingKey, "q:t1");
});

test("stream: a card replaced by one with the same text sends one more event; no change sends none", (t) => {
  const s = fake([[1, card(1)]]);
  const { writes, notify } = openStream(t, () => statusPayload([s], NOW, ENV));
  assert.equal(writes.length, 1);
  notify();
  assert.equal(writes.length, 1, "an unchanged status sends no event");
  s.pending.delete(1);
  s.pending.set(2, card(2));
  notify();
  assert.equal(writes.length, 2, "a new card with the same text sends an event");
  const parsed = /** @type {unknown} */ (JSON.parse(writes[1]?.slice("data: ".length) ?? ""));
  const sent = /** @type {Record<string, unknown>} */ (parsed);
  assert.equal(sent.lastLine, "Bash");
  assert.match(String(sent.waitingKey), /:2$/);
});
