// The turn-end nudge under the owner's pause and for a blocked issue (#159): no nudge while paused,
// asked at the turn end and again at delivery; a blocked issue is skipped. Injected timer, no waits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { turnEndNudge, makeTurnEnd, countPushes, nudgeText } from "./turn-end.js";
import { installFeatures } from "../start/install-features.js";

installFeatures();

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("./stream.js").SDKMessage} SDKMessage */

/** An open flow task of issue `n` at Build, blocked when `blocked` is given.
 * @param {string} n @param {string} [blocked] @returns {Task} */
const flowOf = (n, blocked) => ({
  id: `f${n}`,
  title: `#${n} · build`,
  owner: "agent",
  status: "in_progress",
  kind: "flow",
  flow: {
    issue: n,
    at: "build",
    triage: 0,
    fix: 0,
    ...(blocked
      ? {
          blocked: {
            key: "abc:merge",
            code: "merge",
            text: blocked,
            part: "merge",
            at: "2026-12-10T10:00:00Z",
          },
        }
      : {}),
  },
  created: "",
});

const CLEAN = /** @type {SDKMessage} */ (
  /** @type {unknown} */ ({ type: "result", subtype: "success", is_error: false })
);

/** The hook over a fake inbox, a held timer and a pause the test flips.
 * @param {Task[]} board @param {{ paused?: () => boolean }} [over] */
function hook(board, over = {}) {
  /** @type {string[]} */
  const sent = [];
  /** @type {Array<() => void>} */
  const timers = [];
  const pause = { on: false };
  const inbox = countPushes({
    push: (/** @type {import("./stream.js").SDKUserMessage} */ m) => {
      sent.push(/** @type {{ text: string }[]} */ (m.message.content)[0]?.text ?? "");
    },
  });
  const onTurnEnd = makeTurnEnd({
    readTasks: () => board,
    pending: { size: 0 },
    runningAgents: () => 0,
    inbox,
    busy: { value: false },
    abort: new AbortController(),
    paused: over.paused ?? (() => pause.on),
    later: (fn) => {
      timers.push(fn);
    },
  });
  const fire = () => {
    for (const fn of timers.splice(0)) fn();
  };
  const end = () => {
    onTurnEnd(CLEAN);
  };
  return { sent, timers, pause, end, fire };
}

test("paused at the turn end: nothing is planned and nothing reaches the session", () => {
  const h = hook([flowOf("84")]);
  h.pause.on = true;
  h.end();
  assert.equal(h.timers.length, 0);
  h.fire();
  assert.deepEqual(h.sent, []);
});

test("paused during the grace: the planned nudge is dropped at delivery; after continue it comes", () => {
  const h = hook([flowOf("84")]);
  h.end();
  assert.equal(h.timers.length, 1);
  h.pause.on = true;
  h.fire();
  assert.deepEqual(h.sent, []);
  h.pause.on = false; // the dropped nudge was not recorded, so the same state is nudged once
  h.end();
  h.fire();
  assert.deepEqual(h.sent, [nudgeText("84")]);
});

test("a pause reader that throws counts as paused: nothing is sent", () => {
  const h = hook([flowOf("84")], {
    paused: () => {
      throw new Error("unreadable");
    },
  });
  h.end();
  h.fire();
  assert.deepEqual(h.sent, []);
});

test("a blocked issue is skipped by the decision; another issue in the same turn is still judged", () => {
  const base = { pendingCards: 0, runningAgents: 0, ended: /** @type {const} */ ("done") };
  assert.equal(turnEndNudge({ ...base, tasks: [flowOf("84", "merge refused")] }), null);
  const res = turnEndNudge({ ...base, tasks: [flowOf("84", "merge refused"), flowOf("85")] });
  assert.equal(res?.issue, "85");
  assert.equal(res?.nudge, nudgeText("85"));
});

test("real hook: a board whose only mid-work issue is blocked gets no nudge over three turn ends", () => {
  const h = hook([flowOf("84", "merge refused")]);
  for (let turn = 0; turn < 3; turn++) {
    h.end();
    h.fire();
  }
  assert.deepEqual(h.sent, []);
});
