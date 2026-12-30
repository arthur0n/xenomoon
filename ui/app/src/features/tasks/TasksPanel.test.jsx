// The board of this page's session (#327): the live sessions the status stream put in the store,
// minus this page's, are the other sessions; their tasks, goal and held issue are not shown, their
// cards and to-dos are, with a line for a session that waits on a form; the owner's pin.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { appStore } from "../../core/store.js";
import { initialState } from "../../core/state.js";
import { PartGuard } from "../../components/PartGuard.jsx";
import TasksPanel, { WaitingSessions } from "./TasksPanel.jsx";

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

/** Session A's page (key k1) with session B (key k2) open; B waits on a form when `form`.
 * @param {Task[]} tasks @param {string} [form] */
function pageOfA(tasks, form) {
  appStore.update((s) => ({
    ...s,
    session: { ...s.session, key: "k1", id: "A" },
    liveKeys: ["k1", "k2"],
    liveRows: [
      { key: "k1", id: "A" },
      { key: "k2", id: "B", ...(form ? { waiting: form } : {}) },
    ],
    tasks,
  }));
}

test("#327 A's page with B open: B's task, goal and issue hidden; B's card, to-do and waiting form shown, with Open", () => {
  /** @type {Task} */
  const flowB = { ...TODO, id: "fb", title: "#7 · Build", kind: "flow", status: "in_progress", flow: /** @type {Task["flow"]} */ (/** @type {unknown} */ ({ issue: "7", at: "build", session: "B" })) }; // prettier-ignore
  pageOfA(
    [
      { ...TODO, id: "ta", title: "task of A", session: "A" },
      { ...TODO, id: "tb", title: "task of B", session: "B" },
      goal("goal of A", "A"),
      goal("goal of B", "B"),
      goal("shared"),
      flowB,
      { ...TODO, id: "cb", title: "card of B", owner: "user", kind: "question", askedBy: "B" },
      { ...TODO, id: "db", title: "to-do of B", owner: "user", session: "B" },
      { ...TODO, id: "pb", title: "pinned of B", session: "B", persistent: true },
    ],
    "Allow Bash: npm test?",
  );
  const { container } = mount(<TasksPanel send={() => undefined} />);
  assert.deepEqual(
    rows(container).map((r) => r[0]),
    ["goal of A", "shared", "task of A", "card of B", "to-do of B", "pinned of B"],
  );
  const line = container.querySelector(".tasks-waiting-row");
  assert.match(line?.textContent ?? "", /Another session waits: Allow Bash: npm test\?/);
  assert.equal(line?.querySelector("a")?.getAttribute("href"), "?session=k2");
});

test("#327 the pin: a task row sends persistent true, a pinned one false; a goal has no pin", () => {
  /** @type {object[]} */
  const sent = [];
  pageOfA([{ ...TODO, id: "ta", session: "A" }, { ...TODO, id: "pa", persistent: true }, goal("g", "A")]); // prettier-ignore
  const { container } = mount(<TasksPanel send={(m) => void sent.push(m)} />);
  const pins = [...container.querySelectorAll(".task-pin")];
  assert.equal(pins.length, 2);
  for (const p of pins) /** @type {HTMLButtonElement} */ (p).click();
  assert.deepEqual(sent, [
    { type: "task_update", op: "update", id: "ta", persistent: true },
    { type: "task_update", op: "update", id: "pa", persistent: false },
  ]);
});

test("#327 a refused answer (the pause) gives the card's controls back, so the owner can answer again", () => {
  /** @type {object[]} */
  const sent = [];
  pageOfA([{ ...TODO, id: "q", title: "Which?", owner: "user", kind: "question", askedBy: "A", options: [{ label: "Red", meaning: "Picks Red." }] }]); // prettier-ignore
  const { container } = mount(<TasksPanel send={(m) => void sent.push(m)} />);
  const button = () => /** @type {HTMLButtonElement} */ (container.querySelector(".task-answer-options .btn")); // prettier-ignore
  const click = () => {
    act(() => {
      button().click();
    });
  };
  click();
  assert.equal(button().disabled, true);
  act(() => {
    appStore.update((s) => ({ ...s, taskRefusals: { q: 1 } }));
  });
  assert.equal(button().disabled, false);
  click();
  assert.equal(sent.length, 2);
});

test("#327 a crash of the waiting lines shows in their PartGuard only", () => {
  const original = console.error;
  console.error = () => {};
  try {
    const { container } = mount(
      <PartGuard part="waiting sessions">
        <WaitingSessions rows={/** @type {never} */ (null)} />
      </PartGuard>,
    );
    assert.match(container.textContent, /stopped working/);
  } finally {
    console.error = original;
  }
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
