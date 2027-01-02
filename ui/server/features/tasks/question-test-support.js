// Shared test parts of a board question (#230): every question is filed with why the owner is asked
// now and, on each option, a meaning, an upside and a downside, or the one card check (ui/lib/card-context.js) refuses it.
// Imported by tests only.
import assert from "node:assert/strict";
import { MAX_TRADE_OFF } from "../../../lib/question-preset.js";

/** @typedef {import("./tasks-store.question.js").QuestionSpec} QuestionSpec */
/** @typedef {import("../../../lib/types.js").TaskOption} TaskOption */

/** A why-now sentence for a test question. */
export const ASK_WHY = "The flow waits on this answer before it goes on.";

/** Options with a meaning, an upside and a downside each, built from their labels.
 * @param {string[]} labels @returns {import("../../../lib/question-preset.js").WrittenOption[]} */
export const meant = (labels) =>
  labels.map((label) => ({ label, meaning: `Picks ${label}.`, upside: `You get ${label}.`, downside: `You lose what ${label} leaves out.` })); // prettier-ignore

/** A question spec for addQuestion with the test defaults: agent "main" and ASK_WHY.
 * @param {Partial<QuestionSpec> & { question: string, now: string }} q @returns {QuestionSpec} */
export const asked = (q) => ({ agent: "main", why: ASK_WHY, ...q });

/** Assert that every option of a card the code wrote states a real upside and downside (#350): both
 * there, at most MAX_TRADE_OFF characters, no filler, not the same twice, and naming no command,
 * path, issue or finding. Read the options from the stored card, so a copy that drops one is seen.
 * @param {readonly TaskOption[] | undefined} options @param {string} card */
export function assertTradeOffs(options, card) {
  assert.ok(options?.length, `${card}: no options`);
  for (const o of options) {
    const { label, upside = "", downside = "" } = typeof o === "string" ? { label: o } : o;
    for (const [part, text] of Object.entries({ upside, downside })) {
      const at = `${card}, "${label}": ${part} "${text}"`;
      assert.ok(text.trim(), at);
      assert.ok(text.length <= MAX_TRADE_OFF, `${at} has ${text.length} characters`);
      assert.doesNotMatch(text, /^\s*(none|n\/a)\.?\s*$/i, at);
      assert.doesNotMatch(text, /[`/\\#]|\b[PF]\d+\b/, at);
    }
    assert.notEqual(upside.trim().toLowerCase(), downside.trim().toLowerCase(), `${card}, ${label}`); // prettier-ignore
  }
}
