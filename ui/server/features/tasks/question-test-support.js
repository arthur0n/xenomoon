// Shared test parts of a board question (#230): every question is filed with why the owner is asked
// now and a meaning on each option, or the one card check (ui/lib/card-context.js) refuses it.
// Imported by tests only.

/** @typedef {import("./tasks-store.question.js").QuestionSpec} QuestionSpec */
/** @typedef {import("../../../lib/types.js").TaskOption} TaskOption */

/** A why-now sentence for a test question. */
export const ASK_WHY = "The flow waits on this answer before it goes on.";

/** Options with a meaning each, built from their labels.
 * @param {string[]} labels @returns {{ label: string, meaning: string }[]} */
export const meant = (labels) => labels.map((label) => ({ label, meaning: `Picks ${label}.` }));

/** A question spec for addQuestion with the test defaults: agent "main" and ASK_WHY.
 * @param {Partial<QuestionSpec> & { question: string, now: string }} q @returns {QuestionSpec} */
export const asked = (q) => ({ agent: "main", why: ASK_WHY, ...q });
