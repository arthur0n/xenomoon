// The store write of an issue's blocked record (#159), for server code only: no tasks-tool op
// reaches it. Both go through writeFlowRecord, so only an OPEN flow task is written.
import { writeFlowRecord } from "./tasks-store.js";
import { withBlocked, withoutBlocked } from "./flow-blocked.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").BlockedRecord} BlockedRecord */

/** Save `record` on the issue's open flow task; `null` clears it.
 * @param {string | number} issue @param {BlockedRecord | null} record
 * @returns {{ state: FlowState, list: import("../../../lib/types.js").Task[] } | { error: string }} */
export function writeBlocked(issue, record) {
  return writeFlowRecord(issue, (flow) => ({
    state: record ? withBlocked(flow, record) : withoutBlocked(flow),
  }));
}
