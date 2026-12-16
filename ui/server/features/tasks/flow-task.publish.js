// What the flow line tells the orchestrator about Publish (#159): at Publish, call the publish
// tool and type none of its parts; a blocked issue is told once and left alone. Pure text.

import { SELF_RETRY, SELF_TRIES, faultLine, selfRetryPending } from "./flow-blocked.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

/** The line at Publish when the issue is not blocked. */
export const PUBLISH_CALL =
  "Call the publish tool (mcp__ui__publish) with this issue; do not type the push, the pull request, the review or the merge.";

/** The line of a blocked issue (flow-blocked.js record), at whatever step it is read. A self-retry
 * push refusal (#177) at try 1 is the agent's own work; once stopped, the owner is told once and
 * the next publish call runs the push again.
 * @param {NonNullable<FlowState["blocked"]>} b @returns {string} */
export function blockedNote(b) {
  const text = String(b.text).replace(/[\s.]+$/, "");
  if (selfRetryPending(b))
    return `Blocked at ${b.part} (try ${b.tries ?? 1} of ${SELF_TRIES}): ${text}. Repair the cause it names, then call publish again; the owner's word is not needed.`;
  if (SELF_RETRY.has(b.code))
    return `Stopped at ${b.part} after ${b.tries ?? 1} failed tries: ${faultLine(String(b.text)).replace(/[\s.]+$/, "")}. Tell the owner this one line once. The next publish call runs the push again.`;
  return `Blocked at ${b.part}: ${text}. Tell the owner once. Do not retry, do not move it, do not open a card. It is tried again when a new commit lands or the owner says retry.`;
}

/** The publish sentence of the flow line, with a leading space, or "" when it has none.
 * @param {FlowState} s @returns {string} */
export function publishNote(s) {
  if (s.blocked) return ` ${blockedNote(s.blocked)}`;
  return s.at === "publish" ? ` ${PUBLISH_CALL}` : "";
}
