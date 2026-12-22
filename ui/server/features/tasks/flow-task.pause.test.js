// The owner's pause in setFlow itself (#159 row 10), the path every caller of setFlow shares (the
// red-slice forced move too): pure, no disk. The tool-level tests are task-tool.pause.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setFlow } from "./flow-task.js";

const SINCE = "2026-12-10T19:00:00.000Z";
const HOLD = "/p/.xenomoon/sync-hold.json";

test("setFlow under the pause and the sync hold together refuses with the pause line, start and move", () => {
  const start = setFlow([], { issue: 84 }, SINCE, { paused: SINCE, syncHold: HOLD });
  assert.equal(start.list.length, 0);
  assert.match(
    start.error ?? "",
    /^op "flow" refused: the owner's pause is on since 2026-12-10T19:00:00\.000Z/,
  );
  const list = setFlow([], { issue: 84 }, SINCE).list;
  const moved = setFlow(list, { issue: 84, to: "direction" }, SINCE, {
    paused: SINCE,
    syncHold: HOLD,
  });
  assert.equal(moved.list, list);
  assert.match(moved.error ?? "", /pause is on since/);
  assert.doesNotMatch(moved.error ?? "", /sync hold/);
});
