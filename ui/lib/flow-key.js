// How a flow task of the board is found by its issue: the issue key rule and the open-flow
// predicate. Pure, no imports: the server's flow code (flow-machine.js, flow-task.js re-export
// them) and ui/lib readers (board-read.js, the hooks) share this one definition.

/** @typedef {import("./types.js").Task} Task */

/** "08" → "8"; anything but digits → undefined. @param {string | number | undefined} issue */
export function canonicalIssue(issue) {
  const s = String(issue ?? "").trim();
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, "") : undefined;
}

/** An open flow task — the durable state of one issue in the flow (see setFlow).
 * @param {Task | undefined} t @returns {boolean} */
export const isOpenFlow = (t) => t?.kind === "flow" && t.status !== "done";

/** `#84 · Design · …` → "84": how a title-only flow task (written before FlowState) is found. */
export const FLOW_TITLE = /^#(\d+)\s*·/;
/** The canonical issue of a flow task: its FlowState, else its `#N ·` title prefix.
 * @param {Task} t @returns {string | undefined} */
export const flowIssueOf = (t) => t.flow?.issue ?? canonicalIssue(FLOW_TITLE.exec(t.title)?.[1]);

/** The open flow task of canonical issue `key`, if any.
 * @param {Task[]} list @param {string} key @returns {Task | undefined} */
export const findOpenFlow = (list, key) =>
  list.find((t) => isOpenFlow(t) && flowIssueOf(t) === key);
