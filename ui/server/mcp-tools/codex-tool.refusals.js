// Why a codex tool call cannot run, checked BEFORE anything spawns so a refusal never costs a
// run: a field its kind does not read, or a design attack over the argv budget. Moved out of
// codex-tool.js (#123) to keep that file under the line cap; codex-tool.js imports fieldRefusal.
import { present } from "./codex-prompts.js";

// The caller's text (design, focus, businessRules) is bounded at 64 KB before anything spawns.
// The prompt adds its own fixed framing (rubric, notes, tagged markers: a few KB) on top, so the
// one argv string stays far under ARG_MAX (1 MiB on macOS, `getconf ARG_MAX`).
const DESIGN_MAX_BYTES = 64 * 1024;

/** A field this call's kind does not read: the one refusal shape for all of them.
 * @param {string} field @param {string} reader @param {string} kind @param {string} again */
const unreadField = (field, reader, kind, again) =>
  `${field} is read only by ${reader}; this call is kind:"${kind}". Nothing was run. ` +
  `Call again with ${again}.`;

/** Why a design run is over the argv budget, or null. Design, focus and businessRules ride the
 * same argv prompt, so the bound covers all of them together, in UTF-8 bytes.
 * @param {{ design: string, focus?: string, businessRules?: string }} input @returns {string | null} */
function budgetRefusal(input) {
  const parts = [
    ["design", input.design],
    ["focus", input.focus],
    ["businessRules", input.businessRules],
  ]
    .map(([name, text]) => ({ name, bytes: text ? Buffer.byteLength(text, "utf8") : 0 }))
    .filter((p) => p.name === "design" || p.bytes > 0);
  const bytes = parts.reduce((sum, p) => sum + p.bytes, 0);
  if (bytes <= DESIGN_MAX_BYTES) return null;
  if (parts.length === 1)
    return (
      `design is ${bytes} bytes; the limit is ${DESIGN_MAX_BYTES} bytes (64 KB). Nothing was ` +
      "run. Shorten the design text, or attack it in parts."
    );
  const names = parts.map((p) => p.name);
  const each = parts.map((p) => `${p.name} ${p.bytes}`).join(", ");
  const rest = names.slice(1).join(" or the ");
  return (
    `${names.join(" + ")} is ${bytes} bytes (${each}); the limit is ${DESIGN_MAX_BYTES} bytes ` +
    `(64 KB) for ${parts.length === 2 ? "both" : "all"} together. Nothing was run. Shorten the ` +
    `design text or the ${rest}, or attack it in parts.`
  );
}

/** Why this call's fields cannot run together, or null. Checked BEFORE anything spawns, so a
 * refusal never costs a run. @param {string} kind
 * @param {{ design?: string, only?: string, focus?: string, businessRules?: string }} input
 * @returns {string | null} */
export function fieldRefusal(kind, input) {
  if (present(input.design) && kind !== "adversarial-review")
    return unreadField(
      "design",
      'kind:"adversarial-review" (a design attack)',
      kind,
      'kind:"adversarial-review" and design',
    );
  if (present(input.only) && kind !== "audit")
    return unreadField(
      "only",
      'kind:"audit" (a re-check after a fix)',
      kind,
      'kind:"audit" and only',
    );
  if (present(input.businessRules) && !present(input.design))
    return unreadField(
      "businessRules",
      'a design attack (kind:"adversarial-review" with design)',
      kind,
      "design, or without businessRules",
    );
  if (!present(input.design)) return null;
  return budgetRefusal({ ...input, design: input.design });
}
