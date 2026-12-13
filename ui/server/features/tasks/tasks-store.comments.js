// The store of an issue's review-comments table (#165, FlowState.comments), for server code only:
// no tasks-tool op reaches it. The write goes through writeFlowRecord (only an OPEN flow task);
// moves spread the flow, so the table stays until the next run replaces it.
import { canonicalIssue } from "./flow-machine.js";
import { findOpenFlow } from "./flow-task.js";
import { readTasks, writeFlowRecord } from "./tasks-store.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").CommentsRecord} CommentsRecord */

/** Save `comments` on the issue's open flow task, replacing the one before.
 * @param {string | number} issue @param {CommentsRecord} comments
 * @returns {{ state: FlowState, list: import("../../../lib/types.js").Task[] } | { error: string }} */
export function writeComments(issue, comments) {
  return writeFlowRecord(issue, (flow) => ({
    state: { ...flow, comments: structuredClone(comments) },
  }));
}

/** The saved table of the issue's open flow task; null when there is none (an older task, no
 * run yet, or no open flow task). @param {string | number} issue @returns {CommentsRecord | null} */
export function readComments(issue) {
  const key = canonicalIssue(issue);
  const open = key ? findOpenFlow(readTasks(), key) : undefined;
  return open?.flow?.comments ?? null;
}
