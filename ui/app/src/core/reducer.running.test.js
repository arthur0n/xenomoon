// The running reconcile (reducer.running.js) for a publish's line (#345): a refresh of the list
// changes its text, and an equal refresh keeps the state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { foldRunningSnapshot } from "./reducer.running.js";
import { initialState } from "./state.js";

/** @param {string} taskId @param {string} desc */
const wire = (taskId, desc) => ({ taskId, toolUseId: taskId, label: "publish", desc, started: 1, background: true }); // prettier-ignore

void test("a refresh changes a publish's part; an agent keeps its own text; the same list keeps the state", () => {
  const s0 = foldRunningSnapshot(initialState(), [wire("publish:7", "#7: starting"), wire("t1", "build")]); // prettier-ignore
  const s1 = foldRunningSnapshot(s0, [wire("publish:7", "#7: part 2 of 5"), wire("t1", "other")]);
  assert.deepEqual(s1.running.map((r) => r.desc), ["#7: part 2 of 5", "build"]); // prettier-ignore
  assert.equal(foldRunningSnapshot(s1, [wire("publish:7", "#7: part 2 of 5"), wire("t1", "other")]), s1); // prettier-ignore
});

void test("a publish that ended within the spawn grace leaves at once; a new agent's chip still waits", () => {
  const now = Date.now();
  const s0 = foldRunningSnapshot(initialState(), [{ ...wire("publish:7", "#7: starting"), started: now }, { ...wire("t1", "build"), started: now }]); // prettier-ignore
  assert.deepEqual(
    foldRunningSnapshot(s0, []).running.map((r) => r.taskId),
    ["t1"],
  );
});
