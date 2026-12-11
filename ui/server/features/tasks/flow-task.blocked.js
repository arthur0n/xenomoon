// The issues the board reports blocked (#159): open flow tasks that hold a blocked record
// (flow-blocked.js). Read by the project status (core/http/status.js) and the turn-end text-wait
// check (core/turn-end.text-wait.js).
import { flowIssueOf, isOpenFlow } from "./flow-task.js";

/** The issues of the board's open flow tasks that hold a blocked record, in board order.
 * @param {import("../../../lib/types.js").Task[]} list @returns {string[]} */
export function blockedIssues(list) {
  return list.flatMap((t) => {
    const issue = isOpenFlow(t) && t.flow?.blocked ? flowIssueOf(t) : undefined;
    return issue ? [issue] : [];
  });
}
