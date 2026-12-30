// Op "add" of the task store (tasks-store.js applyTaskOp), as pure list code: it pushes onto the
// list it is given and never touches disk.
import { makeTask } from "./flow-task.js";
import { nextIssueTask } from "./next-issue.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** Op "add": pushes one task, or each item of a batch (`tasks`), onto `list`. `_by` (the creating
 * agent) and a helper's `_agentId` (#262) ride on the top-level op: injected into every spec, for
 * the closers. An item that names no issue takes the top-level one (#305), so the board draws it
 * under that issue. A change for the next issue (#331, `nextIssue`, checked by nextIssueRefusal):
 * one waiting row, owned by no agent or chat. Every other task belongs to `session`, the calling
 * chat's SDK id (#327), and is pinned when the op carries `persistent` (the tool lets it through
 * only on the owner's word).
 * @param {Task[]} list @param {{ title?: string, owner?: string, note?: string, issue?: string | number, _by?: string, _agentId?: string, persistent?: boolean, nextIssue?: import("./next-issue.js").NextIssueInput, tasks?: Array<{ title?: string, owner?: string, note?: string, issue?: string | number }> }} op
 * @param {string} now @param {string} [session] */
export function addTasks(list, op, now, session) {
  if (op.nextIssue) {
    list.push(nextIssueTask(list, op.nextIssue, now));
    return;
  }
  const marks = { ...(session ? { session } : {}), ...(op.persistent === true ? { persistent: /** @type {const} */ (true) } : {}) }; // prettier-ignore
  const specs = Array.isArray(op.tasks) ? op.tasks : [op];
  for (const spec of specs) {
    const issue = spec.issue ?? op.issue;
    list.push({ ...makeTask(list, { ...spec, issue, agent: op._by, agentId: op._agentId }, now), ...marks }); // prettier-ignore
  }
}
