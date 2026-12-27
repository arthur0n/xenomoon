// Other on the Design screens (#288), split from design-tool.js (line cap): the owner's words alone,
// `values.other`. On the Design screen it approves nothing and writes nothing; on any findings screen
// (the form, "0 kept, N dropped", "found nothing") it is no answer and no OK: its time is saved and
// the Design must be approved again (design-record.js answerOther, designReady).
import { answerOther } from "../features/tasks/design-record.other.js";
import { issueLabel } from "../../lib/issue-ref.js";

/** @typedef {import("../../lib/types.js").Reply} Reply */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */

/** The owner's Other words on a Design screen, or "". @param {Reply | undefined} reply */
export const otherText = (reply) => {
  const v = reply?.values?.other;
  return typeof v === "string" ? v.trim() : "";
};

/** The tool result of Other on the Design screen. @param {string} key @param {string} words */
export const designOtherLine = (key, words) =>
  `The Design of ${issueLabel(key)} is NOT approved: the owner answered Other, which approves nothing. His words are his answer: ${words}\nChange the Design on his words and show it again.`;

/**
 * Other on a findings screen: saves its time through `write` (the caller's stamp-checked writer);
 * null when there are no words (not Other).
 * @param {string} key @param {string} words
 * @param {(fn: (flow: FlowState) => { state?: FlowState, error?: string }) => { state: FlowState } | { error: string }} write
 * @returns {{ refused: string } | { text: string } | null} */
export function findingsOther(key, words, write) {
  if (!words) return null;
  const res = write((flow) => answerOther(flow, new Date().toISOString()));
  if ("error" in res) return { refused: res.error };
  return {
    text: `The owner answered Other on the findings of ${issueLabel(key)}: Other approves nothing, no finding is answered and nothing is OK'd. The Design must be approved again. His words are his answer: ${words}\nRewrite the Design on his words and show it with the design tool (op "design").`,
  };
}
