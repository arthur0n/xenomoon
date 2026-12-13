// The 529 retry under the owner's pause (#168 F10): a retry that comes due while paused is held,
// not sent, until releaseHeldRetries; with no pause it is sent as before. The retry delay is an
// injected wait that does not sleep.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { runWithRetry, releaseHeldRetries } = await import("./stream.js");
const { createChatWindow } = await import("./chat-window.js");

/** @typedef {import("./stream.js").SDKMessage} SDKMessage */
/** @typedef {import("./stream.js").Activity} Activity */

const OVERLOAD = /** @type {SDKMessage} */ (/** @type {unknown} */ ({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["API Error: 529 overloaded"], session_id: "s1" })); // prettier-ignore
const OK = /** @type {SDKMessage} */ (/** @type {unknown} */ ({ type: "result", subtype: "success", is_error: false, session_id: "s1" })); // prettier-ignore

/** Run a session whose first query ends on a 529 and whose second ends clean.
 * @param {{ value: boolean }} pause */
function start(pause) {
  /** @type {unknown[]} */
  const pushed = [];
  let queries = 0;
  /** @type {Activity} */
  const activity = { lastLine: "", runningAgents: 0, activitySeq: 0, chat: createChatWindow() };
  const done = runWithRetry({
    makeQuery: () => {
      const messages = queries++ === 0 ? [OVERLOAD] : [OK];
      return /** @type {any} */ ({ async *[Symbol.asyncIterator]() { yield* messages; } }); // prettier-ignore
    },
    trackMessage: () => {},
    trackDeps: { agentByTool: new Map(), bgSpawns: new Set(), bgBoard: new Map(), runningByTask: new Map(), send: () => {} }, // prettier-ignore
    send: () => {},
    abort: new AbortController(),
    busy: { value: false },
    session: {},
    inbox: { push: (m) => void pushed.push(m) },
    resumeId: null,
    activity,
    paused: () => pause.value,
    wait: () => Promise.resolve(),
  });
  return { done, pushed, activity, queries: () => queries };
}

/** Let the pending promise jobs run. */
const settle = () => new Promise((r) => setImmediate(r));

test("a 529 retry due under the pause is held, not sent, until released after the pause", async () => {
  const pause = { value: true };
  const run = start(pause);
  await settle();
  assert.equal(run.pushed.length, 0);
  assert.equal(run.queries(), 1);
  assert.equal(run.activity.retry, "held");
  // Released while still paused: it holds again, nothing is sent.
  assert.equal(releaseHeldRetries(), 1);
  await settle();
  assert.equal(run.pushed.length, 0);
  pause.value = false;
  releaseHeldRetries();
  await run.done;
  assert.equal(run.pushed.length, 1);
  assert.equal(run.queries(), 2);
  assert.equal(run.activity.retry, undefined);
});

test("with no pause a due 529 retry is sent as before", async () => {
  const run = start({ value: false });
  await run.done;
  assert.equal(run.pushed.length, 1);
  assert.equal(run.queries(), 2);
  assert.equal(run.activity.retry, undefined);
});
