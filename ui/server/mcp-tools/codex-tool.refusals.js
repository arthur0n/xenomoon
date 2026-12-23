// Why a codex tool call cannot run, checked BEFORE anything spawns so a refusal never costs a
// run: a field its kind does not read. Moved out of codex-tool.js (#123) to keep that file under
// the line cap; codex-tool.js imports fieldRefusal. The design attack's text is the approved
// Design on the board (#235), so no caller text is bounded here.
import { present } from "./codex-prompts.js";
import { hasIssue } from "./design-attack.js";

/** A field this call's kind does not read: the one refusal shape for all of them.
 * @param {string} field @param {string} reader @param {string} kind @param {string} again */
const unreadField = (field, reader, kind, again) =>
  `${field} is read only by ${reader}; this call is kind:"${kind}". Nothing was run. ` +
  `Call again with ${again}.`;

/** Why this call's fields cannot run together, or null. Checked BEFORE anything spawns, so a
 * refusal never costs a run. A design attack is kind "adversarial-review" with `issue` (#235).
 * @param {string} kind
 * @param {{ only?: string, businessRules?: string, issue?: string | number }} input
 * @returns {string | null} */
export function fieldRefusal(kind, input) {
  if (present(input.only) && kind !== "audit")
    return unreadField(
      "only",
      'kind:"audit" (a re-check after a fix)',
      kind,
      'kind:"audit" and only',
    );
  if (present(input.businessRules) && (kind !== "adversarial-review" || !hasIssue(input.issue)))
    return unreadField(
      "businessRules",
      'a design attack (kind:"adversarial-review" with issue)',
      kind,
      'kind:"adversarial-review" and issue, or without businessRules',
    );
  return null;
}
