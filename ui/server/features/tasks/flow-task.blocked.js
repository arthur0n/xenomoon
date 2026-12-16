// The issues the board reports blocked (#159): open flow tasks that hold a blocked record
// (flow-blocked.js). Read by the project status (core/http/status.js) and the turn-end text-wait
// check (core/turn-end.text-wait.js).
import { flowIssueOf, isOpenFlow } from "./flow-task.js";
import { selfRetryPending } from "./flow-blocked.js";

/** The issues of the board's open flow tasks that hold a blocked record, in board order. A
 * self-retry push refusal under its try limit is the agent's work, not a wait (#177): skipped.
 * @param {import("../../../lib/types.js").Task[]} list @returns {string[]} */
export function blockedIssues(list) {
  return list.flatMap((t) => {
    const b = t.flow?.blocked;
    const issue = isOpenFlow(t) && b && !selfRetryPending(b) ? flowIssueOf(t) : undefined;
    return issue ? [issue] : [];
  });
}
