// The tasks tool's one-line answer to a helper agent after a small change (#250): what it needs
// next (the new numbers, the task and its state), never the whole board. The main agent, a call
// with no caller label, and every other op keep the full board (task-tool.js).

/** @typedef {import("../../../lib/types.js").Task} Task */

/** The small changes a helper agent gets one line for. */
const SMALL_OPS = new Set(["add", "update", "remove", "complete_open"]);

/** How a helper agent gets the board back: op "next" always carries it. */
export const LOST_NUMBERS =
  'Lost numbers: send {op:"next", issue:<your issue>}; no issue number: {op:"next"}, the board is under the refusal line.';

/** Whether the call gets the one line: a small op whose RAW `_by` (the stamp of canUseTool or of
 * the sub-agent hook, not the tool's "background" default) is set and is not "main".
 * @param {{ op: string, _by?: string }} input @returns {boolean} */
export const isHelperSmallOp = (input) =>
  SMALL_OPS.has(input.op) && !!input._by && input._by !== "main";

/** @param {Task} t */
const named = (t) => `${t.id} "${t.title}" [${t.status}]`;

/** The one line for a helper agent's small op that was not refused.
 * @param {{ op: string, id?: string }} input
 * @param {string} by the caller's label, as the op stamped it on its tasks
 * @param {Task[]} before the board before the op @param {Task[]} after the board after it
 * @returns {string} */
export function shortAnswer(input, by, before, after) {
  if (input.op === "add") {
    const had = new Set(before.map((t) => t.id));
    const added = after.filter((t) => !had.has(t.id));
    return added.length ? `Added ${added.map(named).join(", ")}.` : "Nothing was added.";
  }
  if (input.op === "complete_open") {
    const open = after.filter((t) => t.agent === by && t.owner === "agent" && t.status !== "done");
    return open.length
      ? `Your tasks are closed; still open: ${open.map(named).join(", ")}.`
      : "Your tasks are closed; none of yours is open.";
  }
  const target = (input.op === "remove" ? before : after).find((t) => t.id === input.id);
  if (!target) return `No task ${input.id ?? "(no id)"} on the board; nothing changed. ${LOST_NUMBERS}`; // prettier-ignore
  return `${input.op === "remove" ? "Removed" : "Updated"} ${named(target)}.`;
}
