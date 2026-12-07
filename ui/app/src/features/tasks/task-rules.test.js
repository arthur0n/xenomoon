// task-rules.js under bare node: the × click of a row (a flow task asks first, naming its issue;
// any other task is removed at once) and the status click order. Ported from the old tasks.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NEXT_STATUS, TICK, flowRemoveText, removeClick } from "./task-rules.js";

/** @typedef {import("../../../../lib/types.js").Task} Task */
/** @type {Task} */
const flow = {
  id: "t3",
  title: "#84 · Design · triage 0/2 · fix 0/3",
  owner: "agent",
  status: "in_progress",
  kind: "flow",
  created: "now",
};
/** @type {Task} */
const plain = { id: "t4", title: "write tests", owner: "agent", status: "pending", created: "now" };

/** A stubbed confirm that answers `yes` and records its questions. @param {boolean} yes */
function stubAsk(yes) {
  /** @type {string[]} */ const asked = [];
  return { asked, ask: (/** @type {string} */ q) => (asked.push(q), yes) };
}

void test("flow remove, cancelled: confirm names the issue and nothing is sent", () => {
  const { asked, ask } = stubAsk(false);
  /** @type {object[]} */ const sent = [];
  removeClick(flow, ask, (m) => void sent.push(m));
  assert.deepEqual(asked, ["Remove the flow state of #84? The issue then starts again from zero."]);
  assert.deepEqual(sent, []);
});

void test("flow remove, accepted: exactly one remove with the task id", () => {
  const { ask } = stubAsk(true);
  /** @type {object[]} */ const sent = [];
  removeClick(flow, ask, (m) => void sent.push(m));
  assert.deepEqual(sent, [{ type: "task_update", op: "remove", id: "t3" }]);
});

void test("a normal row removes at once, without a confirm", () => {
  const { asked, ask } = stubAsk(false);
  /** @type {object[]} */ const sent = [];
  removeClick(plain, ask, (m) => void sent.push(m));
  assert.deepEqual(asked, []);
  assert.deepEqual(sent, [{ type: "task_update", op: "remove", id: "t4" }]);
});

void test("flowRemoveText names the issue of the current title; a title without #N is quoted", () => {
  assert.equal(
    flowRemoveText(flow),
    "Remove the flow state of #84? The issue then starts again from zero.",
  );
  assert.equal(
    flowRemoveText({ ...flow, title: "#85 · Screening · triage 0/2 · fix 0/3" }),
    "Remove the flow state of #85? The issue then starts again from zero.",
  );
  assert.equal(
    flowRemoveText({ ...flow, title: "no issue" }),
    'Remove the flow state of "no issue"? The issue then starts again from zero.',
  );
});

void test("status click order cycles pending → in_progress → done → pending, one tick each", () => {
  assert.deepEqual(NEXT_STATUS, { pending: "in_progress", in_progress: "done", done: "pending" });
  assert.deepEqual(TICK, { pending: "○", in_progress: "◐", done: "✓" });
});
