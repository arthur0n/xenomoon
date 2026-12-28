// The board's "other session" mark (#271): the live keys the status stream put in the store, minus
// this page's session key, are the other sessions; their goal shows unpinned and marked, the own,
// the shared and a gone session's goal pinned first and unmarked.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { appStore } from "../../core/store.js";
import { initialState } from "../../core/state.js";
import TasksPanel from "./TasksPanel.jsx";

afterEach(() => {
  cleanup();
  appStore.update(() => initialState());
});

/** @typedef {import("../../../../lib/types.js").Task} Task */

/** A goal set by `session` (none: the shared one). @param {string} id @param {string} [session]
 * @returns {Task} */
const goal = (id, session) => ({
  id,
  title: id,
  owner: "user",
  status: "pending",
  kind: "objective",
  created: "now",
  ...(session ? { session } : {}),
});

/** @type {Task} */
const TODO = { id: "todo", title: "todo", owner: "agent", status: "pending", created: "now" };

/** The board's rows as [title, owner label]. @param {HTMLElement} c */
const rows = (c) =>
  [...c.querySelectorAll(".task-row")].map((r) => [
    r.querySelector(".task-title")?.textContent,
    r.querySelector(".owner-label")?.textContent,
  ]);

test("another live session's goal is unpinned and marked; the own, shared and gone goals pinned", () => {
  appStore.update((s) => ({
    ...s,
    session: { ...s.session, key: "k1" },
    liveKeys: ["k1", "k2"],
    tasks: [TODO, goal("theirs", "k2"), goal("mine", "k1"), goal("shared"), goal("gone", "k9")],
  }));
  const { container } = mount(<TasksPanel send={() => undefined} />);
  assert.deepEqual(rows(container), [
    ["mine", "Objective"],
    ["shared", "Objective"],
    ["gone", "Objective"],
    ["todo", "Agent"],
    ["theirs", "Objective · other session"],
  ]);
});

test("before the stream's first message every goal is pinned and unmarked", () => {
  appStore.update((s) => ({
    ...s,
    session: { ...s.session, key: "k1" },
    tasks: [TODO, goal("theirs", "k2"), goal("mine", "k1")],
  }));
  const { container } = mount(<TasksPanel send={() => undefined} />);
  assert.deepEqual(rows(container), [
    ["theirs", "Objective"],
    ["mine", "Objective"],
    ["todo", "Agent"],
  ]);
});

test("#305 an issue's agent tasks are drawn under its flow row, after the slices, with N agents now", () => {
  const slices = [{ n: 1, title: "one", text: "", done: false }];
  const flow = /** @type {Task["flow"]} */ (/** @type {unknown} */ ({ issue: "84", at: "build", design: { slices } })); // prettier-ignore
  /** @param {string} id @param {Partial<Task>} p @returns {Task} */
  const agent = (id, p) => ({ ...TODO, id, title: id, agent: "background", ...p });
  appStore.update((s) => ({
    ...s,
    tasks: [
      { ...TODO, id: "f", title: "#84 · Build", kind: "flow", status: "in_progress", flow },
      agent("a1", { issue: 84, agentId: "h1" }),
      agent("b1", { issue: 84, agentId: "h2" }),
      agent("loose", {}),
    ],
  }));
  const { container } = mount(<TasksPanel send={() => undefined} />);
  const body = container.querySelector(".task-row.kind-flow > .task-body");
  const under = [...(body?.querySelectorAll(".task-agents .task-title") ?? [])].map((e) => e.textContent); // prettier-ignore
  assert.deepEqual(under, ["a1", "b1"]);
  assert.equal(
    body?.querySelector(".task-slices + .task-agents") != null,
    true,
    "after the slices",
  );
  assert.equal(body?.querySelector(".task-agents-now")?.textContent, "2 agents now");
  const top = [...container.querySelectorAll("#tasks-list > .task-row > .task-body > .task-title-row .task-title")].map((e) => e.textContent); // prettier-ignore
  assert.deepEqual(top, ["#84 · Build", "loose"], "a task with no issue stays where it is");
  assert.equal(container.querySelector("#tasks-badge")?.textContent, "4");
});
