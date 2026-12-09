import { test } from "node:test";
import assert from "node:assert/strict";
import { FLOW_VERSION, setFlow } from "./flow-task.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

const T = (/** @type {number} */ n) => `2026-11-28T00:00:0${n}.000Z`;

/** A v2 flow task for issue 84 at `at`. @param {string} at @param {Partial<FlowState>} [extra] @returns {Task[]} */
const heldAt = (at, extra = {}) => [
  {
    id: "t1",
    title: `#84 · ${at}`,
    owner: "agent",
    status: "in_progress",
    kind: "flow",
    created: T(0),
    flow: { issue: "84", at, triage: 0, fix: 0, v: FLOW_VERSION, ...extra },
  },
];

/** One move of issue 84 to `to`: the new list, where it lands and the status line.
 * @param {Task[]} list @param {string} to @param {import("./flow-task.js").FlowOpts} [opts] */
function step(list, to, opts = {}) {
  const r = setFlow(list, { issue: 84, to }, T(1), opts);
  assert.equal(r.error, undefined, `${to} ${JSON.stringify(opts)}`);
  return { list: r.list, at: r.list[0]?.flow?.at, info: r.info ?? "" };
}

test("stop no-commit: a fix round lands in Ready, not committed, the owner's word goes to Commit, and Commit → Publish is not held", () => {
  const opts = { stop: "no-commit" };
  const held = step(heldAt("fix", { fix: 1 }), "commit", opts);
  assert.equal(held.at, "ready-not-committed");
  const committed = step(held.list, "commit", opts);
  assert.equal(committed.at, "commit");
  assert.equal(step(committed.list, "publish", opts).at, "publish");
  // Pair: stop commit holds the same Commit → Publish move.
  assert.equal(step(committed.list, "publish", { stop: "commit" }).at, "ready-not-published");
});

test("a stop outside the known ids holds nothing, on both holdable moves", () => {
  for (const stop of ["live", "unclear", ""]) {
    assert.equal(step(heldAt("fix", { fix: 1 }), "commit", { stop }).at, "commit", `${stop}`);
    assert.equal(step(heldAt("review"), "commit", { stop }).at, "commit", `${stop}`);
    assert.equal(step(heldAt("commit"), "publish", { stop }).at, "publish", `${stop}`);
  }
  // Pair: the known ids hold the same moves.
  assert.equal(step(heldAt("review"), "commit", { stop: "no-commit" }).at, "ready-not-committed");
  assert.equal(step(heldAt("commit"), "publish", { stop: "commit" }).at, "ready-not-published");
});

test("the status note on the same Commit → Publish move names the stop label under stop commit, and github.noAgentPush under noAgentPush", () => {
  const byStop = step(heldAt("commit"), "publish", { stop: "commit" });
  const byPush = step(heldAt("commit"), "publish", { noAgentPush: true });
  assert.equal(byStop.at, "ready-not-published");
  assert.equal(byPush.at, "ready-not-published");
  assert.match(byStop.info, /stop is commit/);
  assert.doesNotMatch(byStop.info, /noAgentPush/);
  assert.match(byPush.info, /github\.noAgentPush/);
  assert.doesNotMatch(byPush.info, /stop is/);
});

const HOLD = "/p/.xenomoon/sync-hold.json";

test("under the sync hold a new flow starts only at Screening; a start past it is refused naming the hold file and the owner's go", () => {
  const atScreening = setFlow([], { issue: 84 }, T(1), { syncHold: HOLD });
  assert.equal(atScreening.error, undefined);
  assert.equal(atScreening.list[0]?.flow?.at, "screening");
  const past = setFlow([], { issue: 84, to: "design" }, T(1), { syncHold: HOLD });
  assert.equal(past.list.length, 0);
  assert.ok(past.error?.includes(HOLD), past.error);
  assert.match(past.error ?? "", /owner's go clears the hold/);
  // Pair: without the hold the same start goes.
  assert.equal(setFlow([], { issue: 84, to: "design" }, T(1)).list[0]?.flow?.at, "design");
});

test("under the sync hold an open flow does not move past Screening; without it the same move goes", () => {
  const list = heldAt("screening");
  const held = setFlow(list, { issue: 84, to: "direction" }, T(1), { syncHold: HOLD });
  assert.equal(held.list, list);
  assert.match(held.error ?? "", /sync hold/);
  // Pair: no hold (null, as the caller passes when the file is absent).
  assert.equal(step(list, "direction", { syncHold: null }).at, "direction");
});
