// The laptop alert per board question and ASYNC TODO (#216): one notification per new `alerts`
// key, remembered apart from the waiting-row alert, which stays as it was for forms and cards.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeNotifier } from "./notifier.js";

/** @typedef {import("../../core/http/status.js").StatusPayload} StatusPayload */
/** @typedef {import("./watcher.js").WatchEntry} WatchEntry */

/** @param {Partial<StatusPayload>} over @returns {WatchEntry} */
const stream = (over) => ({
  kind: "stream",
  status: {
    name: "alpha",
    path: "/tmp/alpha",
    domain: "webapp",
    port: 4100,
    pid: 1,
    state: "idle",
    sessions: 1,
    lastLine: "",
    at: "2026-12-19T00:00:00.000Z",
    ...over,
  },
});

function setup() {
  /** @type {NodeJS.ProcessEnv[]} */
  const calls = [];
  const notifier = makeNotifier({
    platform: "darwin",
    run: async (_file, _args, { env }) => {
      calls.push(env);
      return { status: 0, stdout: "", stderr: "" };
    },
    log: () => {},
  });
  return { calls, on: notifier.onRowChange };
}

const Q = { key: "q:t1", kind: /** @type {const} */ ("question"), text: "Which db?" };
const TODO = { key: "todo:t2", kind: /** @type {const} */ ("todo"), text: "Renew the cert" };

for (const [what, lastLine, waitingKey] of [
  ["a form card", "Fill the release form", "b:1:1"],
  ["a permission card", "Allow Bash?", "b:1:2"],
]) {
  test(`${what} still alerts with alerts empty`, async () => {
    const { calls, on } = setup();
    await on("r1", stream({ state: "waiting", lastLine, waitingKey, alerts: [] }));
    assert.deepEqual(
      calls.map((e) => e.XM_BODY),
      [lastLine],
    );
  });
}

test("one alert per new key, with its text, on a row that is not waiting", async () => {
  const { calls, on } = setup();
  await on("r1", stream({ alerts: [Q] }));
  await on("r1", stream({ alerts: [Q, TODO] }));
  assert.deepEqual(
    calls.map((e) => e.XM_BODY),
    ["Which db?", "Renew the cert"],
  );
  assert.equal(calls[0]?.XM_TITLE, "alpha asks you");
  assert.equal(calls[1]?.XM_TITLE, "alpha: ASYNC TODO");
});

test("an alert naming its issue: the title names project and issue, the body keeps the cut (#211)", async () => {
  const { calls, on } = setup();
  const long = `#207: ${"x".repeat(300)}`;
  const issueQ = { ...Q, key: "q:t3", issue: 207, text: long };
  await on("r1", stream({ alerts: [issueQ, { ...TODO, key: "todo:t4", issue: 208 }] }));
  assert.deepEqual(
    calls.map((e) => [e.XM_TITLE, e.XM_BODY]),
    [
      ["alpha: #207 waits for you", `${long.slice(0, 200)}…`],
      ["alpha: #208 ASYNC TODO", "Renew the cert"],
    ],
  );
});

test("a proof-run notice (#241) tells, once: '<project>: #N notice' with its text", async () => {
  const { calls, on } = setup();
  const text =
    "#7: the proof did not end after 3 starts; nothing starts it again. No answer needed.";
  const notice = { key: "notice:f7:T", kind: /** @type {const} */ ("notice"), text, issue: 7 };
  await on("r1", stream({ alerts: [notice] }));
  await on("r1", stream({ alerts: [notice] }));
  assert.deepEqual(
    calls.map((e) => [e.XM_TITLE, e.XM_BODY]),
    [["alpha: #7 notice", text]],
  );
});

test("a key already sent gives no second alert, also when the row's state moves", async () => {
  const { calls, on } = setup();
  await on("r1", stream({ alerts: [Q] }));
  await on("r1", stream({ state: "working", alerts: [Q] }));
  await on("r1", null);
  await on("r1", stream({ alerts: [Q] }));
  assert.equal(calls.length, 1);
});

test("a row waiting on a board question gives one notification; a second question one more (#216)", async () => {
  const { calls, on } = setup();
  const Q2 = { ...Q, key: "q:t5", text: "Which host?" };
  await on(
    "r1",
    stream({ state: "waiting", lastLine: "Which db?", waitingKey: "q:t1", alerts: [Q] }),
  );
  await on("r1", stream({ state: "waiting", lastLine: "Which db?", waitingKey: "q:t1", alerts: [Q, Q2] })); // prettier-ignore
  assert.deepEqual(
    calls.map((e) => e.XM_BODY),
    ["Which db?", "Which host?"],
  );
});

test("an older project server sends no alerts: nothing beyond the waiting-row alert", async () => {
  const { calls, on } = setup();
  await on("r1", stream({}));
  await on("r1", stream({ state: "waiting", lastLine: "Allow Bash?", waitingKey: "b:1:3" }));
  assert.equal(calls.length, 1);
});
