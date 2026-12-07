// Pure task-board rules shared by the old DOM board (tasks.js) and the React page.
// Imports nothing that touches the DOM at load.

/** @typedef {import("../../../lib/types.js").Task} Task */

/** @type {Record<string, string>} Status click order. */
export const NEXT_STATUS = { pending: "in_progress", in_progress: "done", done: "pending" };
/** @type {Record<string, string>} */
export const TICK = { pending: "○", in_progress: "◐", done: "✓" };

/** The confirm text for removing a flow task, naming the issue as its title shows it
 * (`#84 · Design · …` → `#84`). @param {Task} t @returns {string} */
export function flowRemoveText(t) {
  const issue = /^#\d+/.exec(t.title)?.[0] ?? `"${t.title}"`;
  return `Remove the flow state of ${issue}? The issue then starts again from zero.`;
}

/** What a click on a row's × does: a flow task asks first and is removed only on accept;
 * every other task is removed at once. The server lets only this browser path remove a flow task.
 * @param {Task} t @param {(text: string) => boolean} ask @param {(msg: object) => void} out */
export function removeClick(t, ask, out) {
  if (t.kind === "flow" && !ask(flowRemoveText(t))) return;
  out({ type: "task_update", op: "remove", id: t.id });
}
