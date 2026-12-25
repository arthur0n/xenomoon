// #241: the end-of-turn reminder reads the proof run first. A hub-built issue at Waiting for the
// proof gets the words that start its proof, and the sent start is written with this session's
// key; no start after 3, none while the run's session (another one) still works, none while paused.
// Through the real hook (makeTurnEnd) with a synchronous timer.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { makeTurnEnd, countPushes } = await import("./turn-end.js");
const { installFeatures } = await import("../start/install-features.js");
const { features } = await import("./feature-port.js");

installFeatures();

/** @typedef {import("../../lib/types.js").Task} Task */

/** The flow task of #7 at `at`, with `proofRun`. @param {string} at @param {unknown} [proofRun] @returns {Task} */
const flowAt = (at, proofRun) => /** @type {Task} */ ({ id: "f7", title: `#7 · ${at}`, owner: "agent", status: "in_progress", kind: "flow", created: "", flow: { issue: "7", at, triage: 0, fix: 0, ...(proofRun ? { proofRun } : {}) } }); // prettier-ignore

/** The real hook over `board` for the session `me`; `busyKeys` are the sessions that still work.
 * @param {Task[]} board @param {{ busyKeys?: string[], paused?: boolean }} [o] */
function hook(board, o = {}) {
  /** @type {string[]} */
  const sent = [];
  /** @type {unknown[][]} */
  const starts = [];
  const inbox = countPushes({
    push: (/** @type {import("./stream.js").SDKUserMessage} */ m) => {
      const content = /** @type {{ text: string }[]} */ (m.message.content);
      sent.push(content[0]?.text ?? "");
    },
  });
  const onTurnEnd = makeTurnEnd({
    readTasks: () => board,
    pending: { size: 0 },
    runningAgents: () => 0,
    inbox,
    busy: { value: false },
    abort: new AbortController(),
    later: (fn) => {
      fn();
    },
    buildOutside: () => false,
    paused: () => !!o.paused,
    key: "me",
    works: (k) => (o.busyKeys ?? []).includes(k),
    recordProofStart: (issue, session) => {
      starts.push([issue, session]);
      return { list: [] };
    },
  });
  const end = () => {
    onTurnEnd(/** @type {any} */ ({ type: "result", subtype: "success", is_error: false, result: "REPORT — nothing needed from you." })); // prettier-ignore
  };
  return { sent, starts, end };
}

test("a hub-built issue at Waiting for the proof gets the proof start, written with this session's key", () => {
  const h = hook([flowAt("waiting-proof")]);
  h.end();
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0] ?? "", /Start the proof now/);
  assert.deepEqual(h.starts, [["7", "me"]]);
});

test("no start after 3 starts, none while the run's other session still works, none while paused", () => {
  const three = hook([flowAt("waiting-proof", { tries: 3, at: "T", session: "me" })]);
  three.end();
  const held = hook([flowAt("proof", { tries: 1, at: "T", session: "other" })], { busyKeys: ["other"] }); // prettier-ignore
  held.end();
  const paused = hook([flowAt("waiting-proof")], { paused: true });
  paused.end();
  for (const h of [three, held, paused]) assert.deepEqual([h.sent, h.starts], [[], []]);
});

test("the start is checked and counted at delivery on the current board: a start by the hub during the grace (tries 3) sends nothing and leaves tries at 3", () => {
  const { proofStartable } = features().tasks;
  const board = [flowAt("waiting-proof", { tries: 2, at: "T", session: "gone" })];
  const run = () => /** @type {{ tries: number, session?: string }} */ (board[0]?.flow?.proofRun);
  /** @type {(() => void)[]} */
  const timers = [];
  /** @type {string[]} */
  const sent = [];
  const busyKeys = new Set();
  const onTurnEnd = makeTurnEnd({
    readTasks: () => board,
    pending: { size: 0 },
    runningAgents: () => 0,
    inbox: countPushes({ push: () => void sent.push("x") }),
    busy: { value: false },
    abort: new AbortController(),
    later: (fn) => void timers.push(fn),
    buildOutside: () => false,
    key: "A",
    works: (k) => busyKeys.has(k),
    // The store's one check-and-write, on this board: refused past 3 starts or while a holder works.
    recordProofStart: (_issue, session, works) => {
      const t = /** @type {Task} */ (board[0]);
      if (!proofStartable(t, works)) return { error: "refused" };
      t.flow = { .../** @type {import("../../lib/types.js").FlowState} */ (t.flow), proofRun: { tries: run().tries + 1, at: "N", ...(session ? { session } : {}) } }; // prettier-ignore
      return { list: board };
    },
  });
  const end = () => {
    onTurnEnd(/** @type {any} */ ({ type: "result", subtype: "success", is_error: false, result: "REPORT — nothing needed from you." })); // prettier-ignore
  };
  end();
  assert.equal(timers.length, 1);
  // During the grace the hub starts the proof in idle session B, which now works: tries 3.
  board[0] = flowAt("waiting-proof", { tries: 3, at: "H", session: "B" });
  busyKeys.add("B");
  timers[0]?.();
  assert.deepEqual([sent, run().tries, run().session], [[], 3, "B"]);
  // The normal start still goes out and is counted once.
  board[0] = flowAt("waiting-proof", { tries: 1, at: "T", session: "gone" });
  end();
  timers[1]?.();
  assert.deepEqual([sent.length, run().tries, run().session], [1, 2, "A"]);
});

test("the run's session gone (or this session itself) does not hold it: the start goes out", () => {
  const gone = hook([flowAt("proof", { tries: 1, at: "T", session: "other" })]);
  gone.end();
  const mine = hook([flowAt("proof", { tries: 1, at: "T", session: "me" })], { busyKeys: ["me"] }); // prettier-ignore
  mine.end();
  for (const h of [gone, mine]) assert.deepEqual(h.starts, [["7", "me"]]);
});
