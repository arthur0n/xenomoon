// Test support for the task tool tests, not a test file itself: the tool built with a capturing
// `send`, the result reader and the argument filler. Import it with `await import` AFTER setting
// GAME_DIR to a temp dir.
import { makeTaskTool } from "./task-tool.js";

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/types.js").Task} Task */

/** Build the tool with a capturing send. */
export function makeTool() {
  /** @type {OutMsg[]} */
  const sent = [];
  const t = makeTaskTool((m) => void sent.push(m));
  /** The task list carried by the latest broadcast. @returns {Task[]} */
  const lastTasks = () => {
    const last = /** @type {{ tasks?: Task[] } | undefined} */ (sent.at(-1));
    return last?.tasks ?? [];
  };
  return { t, sent, lastTasks };
}

/** First text block of a tool result. @param {unknown} r @returns {string} */
export function textOf(r) {
  return /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
}

/** Fill the optional keys the SDK's InferShape keeps required (as `| undefined`).
 * @param {{ op: "add" | "update" | "remove" | "complete_open" | "objective" | "flow" | "next", title?: string,
 *   owner?: "agent" | "user", note?: string, id?: string,
 *   status?: "pending" | "in_progress" | "done", _by?: string, issue?: string | number,
 *   to?: (typeof import("../features/tasks/flow-machine.js").FLOW_IDS)[number], slice?: number }} input */
export function args(input) {
  return {
    title: undefined,
    owner: undefined,
    note: undefined,
    tasks: undefined,
    id: undefined,
    status: undefined,
    _by: undefined,
    issue: undefined,
    to: undefined,
    slice: undefined,
    red: undefined,
    tag: undefined,
    ...input,
  };
}
