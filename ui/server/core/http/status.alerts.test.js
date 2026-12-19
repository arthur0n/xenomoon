// The status `alerts` (#216): one entry per open unanswered board question and per open ASYNC
// TODO, so the hub can raise a laptop alert for each; nothing else on the board gives one.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { statusPayload } = await import("./status.js");

const ENV = { name: "demo", path: "/p/demo", domain: "webapp", port: 3117, pid: 42 };
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
/** @param {Record<string, unknown>[]} tasks */
const alertsOf = (tasks) =>
  statusPayload([], NOW, ENV, [], {
    paused: false,
    externalRuns: 0,
    tasks: /** @type {import("../../../lib/types.js").Task[]} */ (/** @type {unknown} */ (tasks)),
  }).alerts;

test("an open question and an open owner to-do each give one alert, in board order", () => {
  const tasks = [
    { id: "t1", title: "Which db?", owner: "user", status: "pending", kind: "question" },
    { id: "t2", title: "Renew the cert", owner: "user", status: "in_progress" },
  ];
  assert.deepEqual(alertsOf(tasks), [
    { key: "q:t1", kind: "question", text: "Which db?" },
    { key: "todo:t2", kind: "todo", text: "Renew the cert" },
  ]);
});

test("no alert for an answered question, a done one, a done to-do, an agent task, a flow task or the objective", () => {
  const tasks = [
    { id: "a", title: "x", owner: "user", status: "pending", kind: "question", answer: "pg" },
    { id: "b", title: "x", owner: "user", status: "done", kind: "question" },
    { id: "c", title: "x", owner: "user", status: "done" },
    { id: "d", title: "x", owner: "agent", status: "pending" },
    { id: "e", title: "#7 · Build", owner: "agent", status: "in_progress", kind: "flow" },
    { id: "f", title: "Ship it", owner: "user", status: "pending", kind: "objective" },
  ];
  assert.deepEqual(alertsOf(tasks), []);
});

test("no board: alerts is an empty list", () => {
  assert.deepEqual(statusPayload([], NOW, ENV).alerts, []);
});
