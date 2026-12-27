// The owner's Other on a findings screen (#288), pure record code split from design-record.js (line
// cap). design-record.js designStamp and designReady read the `otherAt` it saves.
import { issueLabel } from "../../../lib/issue-ref.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

/**
 * Other on a findings screen, at Design only, on a saved attack: his words, no answer and no OK.
 * Saves its time; the Design must then be approved again (design-record.js designReady).
 * @param {FlowState} flow @param {string} now @returns {{ state?: FlowState, error?: string }}
 */
export function answerOther(flow, now) {
  if (flow.at !== "design" || !flow.attack)
    return {
      error: `Other refused: ${issueLabel(flow.issue)} is not at "design" with a saved attack. The findings screen is answered only at the Design step, after the attack.`,
    };
  return { state: { ...flow, attack: { ...flow.attack, otherAt: now } } };
}
