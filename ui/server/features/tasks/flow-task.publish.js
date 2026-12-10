// What the flow line tells the orchestrator about Publish (#159): at Publish, call the publish
// tool and type none of its parts; a blocked issue is told once and left alone. Pure text.

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

/** The line at Publish when the issue is not blocked. */
export const PUBLISH_CALL =
  "Call the publish tool (mcp__ui__publish) with this issue; do not type the push, the pull request, the review or the merge.";

/** The line of a blocked issue (flow-blocked.js record), at whatever step it is read.
 * @param {NonNullable<FlowState["blocked"]>} b @returns {string} */
export const blockedNote = (b) =>
  `Blocked at ${b.part}: ${String(b.text).replace(/[\s.]+$/, "")}. Tell the owner once. Do not retry, do not move it, do not open a card. It is tried again when a new commit lands or the owner says retry.`;

/** The publish sentence of the flow line, with a leading space, or "" when it has none.
 * @param {FlowState} s @returns {string} */
export function publishNote(s) {
  if (s.blocked) return ` ${blockedNote(s.blocked)}`;
  return s.at === "publish" ? ` ${PUBLISH_CALL}` : "";
}
