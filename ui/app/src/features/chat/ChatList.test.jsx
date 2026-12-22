// ChatList (#176): the Plan card draws the page's one current todo list, the latest received: a
// reload draws the list its history's plan entry holds, and a history after a long disconnect
// replaces an older live list. The chat column is rendered alone, not the page.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { initialState } from "../../core/state.js";
import { appStore } from "../../core/store.js";
import { reduce } from "../../core/reducer.js";
import ChatList from "./ChatList.jsx";

afterEach(() => {
  cleanup();
  appStore.update(() => initialState());
});

/** @typedef {NonNullable<import("../../core/state.js").ChatEntry["todos"]>} Todos */

/** @param {Todos} todos @returns {import("../../../../lib/types.js").ServerMsg} */
const history = (todos) =>
  /** @type {never} */ ({ type: "history", entries: [{ kind: "plan", at: 10, seq: 1, todos }] });

/** @param {HTMLElement} container */
const drawn = (container) =>
  [...container.querySelectorAll("#todo-card .todo")].map((r) => r.textContent);

void test("a reloaded chat draws the Plan card from its history's plan entry", () => {
  /** @type {Todos} */
  const todos = [
    { content: "write the test", status: "completed" },
    { content: "fix the code", status: "in_progress" },
  ];
  appStore.update((s) => reduce(s, history(todos)));
  const { container } = mount(<ChatList send={() => {}} />);
  assert.deepEqual(drawn(container), ["✓write the test", "fix the code"]);
});

void test("a live list A, then a history whose plan entry holds list B: the Plan card draws B", () => {
  const a = [{ content: "old step", status: /** @type {const} */ ("pending") }];
  const b = [{ content: "new step", status: /** @type {const} */ ("in_progress") }];
  const event = { type: "event", message: { type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "TodoWrite", input: { todos: a } }] } }, entries: [{ kind: "plan", at: 10, seq: 1, todos: a }] }; // prettier-ignore
  appStore.update((s) => reduce(s, /** @type {never} */ (event)));
  const { container } = mount(<ChatList send={() => {}} />);
  assert.deepEqual(drawn(container), ["old step"]);
  cleanup();
  appStore.update((s) => reduce(s, history(b)));
  assert.deepEqual(drawn(mount(<ChatList send={() => {}} />).container), ["new step"]);
});
