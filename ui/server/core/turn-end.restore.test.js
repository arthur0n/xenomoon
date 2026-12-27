// #288 slice 2: the turn end opens again the wait cards answered by Other whose words went to this
// session (restoreOther), on every turn end (done, error, interrupted) and under the pause, before
// the board is read for the nudge; not while a helper of the session still runs. Injected deps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTurnEnd, countPushes } from "./turn-end.js";
import { installFeatures } from "../start/install-features.js";

installFeatures();

/** @typedef {import("./stream.js").SDKMessage} SDKMessage */

/** A `result` message. @param {object} fields @returns {SDKMessage} */
const result = (fields) => /** @type {SDKMessage} */ (/** @type {unknown} */ ({ type: "result", ...fields })); // prettier-ignore
const ENDS = {
  done: result({ subtype: "success", is_error: false }),
  error: result({ subtype: "error_during_execution", is_error: true }),
  interrupted: result({ subtype: "success", terminal_reason: "aborted_streaming" }),
};

/** The hook with a call log: "restore" for restoreOther, "read" for the board read.
 * @param {{ paused?: boolean, running?: number }} [over] */
function hook(over = {}) {
  /** @type {string[]} */
  const calls = [];
  const onTurnEnd = makeTurnEnd({
    readTasks: () => {
      calls.push("read");
      return [];
    },
    pending: { size: 0 },
    runningAgents: () => over.running ?? 0,
    inbox: countPushes({ push: () => undefined }),
    busy: { value: false },
    abort: new AbortController(),
    paused: () => over.paused ?? false,
    later: () => undefined,
    restoreOther: () => void calls.push("restore"),
  });
  return { calls, onTurnEnd };
}

test("every turn end restores before the board is read: done, error, interrupted", () => {
  for (const [name, m] of Object.entries(ENDS)) {
    const h = hook();
    h.onTurnEnd(m);
    assert.deepEqual(h.calls, ["restore", "read"], name);
  }
});

test("under the pause the restore still runs; nothing else reads the board", () => {
  const h = hook({ paused: true });
  h.onTurnEnd(ENDS.done);
  assert.deepEqual(h.calls, ["restore"]);
});

test("a helper of the session still running delays the restore to a later turn end", () => {
  const h = hook({ running: 1 });
  h.onTurnEnd(ENDS.done);
  assert.deepEqual(h.calls, ["read"]);
});

test("a restore that throws is reported; the turn end goes on", () => {
  /** @type {string[]} */
  const said = [];
  const onTurnEnd = makeTurnEnd({
    readTasks: () => [],
    pending: { size: 0 },
    runningAgents: () => 0,
    inbox: countPushes({ push: () => undefined }),
    busy: { value: false },
    abort: new AbortController(),
    later: () => undefined,
    send: (m) => void said.push(m.text),
    restoreOther: () => {
      throw new Error("unreadable");
    },
  });
  onTurnEnd(ENDS.done);
  assert.deepEqual(said, ["wait card restore failed: Error: unreadable"]);
});
