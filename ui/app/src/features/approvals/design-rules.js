// The Design card's pure rules (issues #113, #123, #127): which answers a screen needs, what blocks
// a submit, which findings screen is shown and the reply each button sends. The cards
// (DesignCard.jsx, DesignFindings.jsx) call these; design-rules.test.js tests them.

/** @typedef {import("../../../../lib/types.js").DesignScreen} DesignScreen */
/** The answer as the card holds it while the owner fills it in (any subset of DesignAnswer).
 * @typedef {{ slices?: Record<string, string>, findings?: Record<string, string>, loss?: string, change?: string, noneKeptOk?: true }} DraftAnswer */
/** What blocks a submit: an unanswered slice or finding (by its answer key), the loss box, or the
 * "What to change" text.
 * @typedef {{ kind: "slice" | "finding", key: string } | { kind: "loss" } | { kind: "change" }} Missing */

/** A line whose text says nothing changes ("no change", or "none" on the not-delivered line) is
 * drawn muted. @param {string} text */
export const isNoChange = (text) => {
  const t = String(text ?? "")
    .trim()
    .toLowerCase();
  return t === "no change" || t === "none";
};

/** The answer keys the screen asks for, in order: one per finding id; one per slice number when
 * there is more than one slice, else the single key "1" for the whole design.
 * @param {DesignScreen} input @returns {string[]} */
export function answerKeys(input) {
  if (input.screen === "findings") return (input.findings ?? []).map((f) => f.id);
  const slices = input.slices ?? [];
  return slices.length > 1 ? slices.map((s) => String(s.n)) : ["1"];
}

const ALLOWED = { slice: ["approve", "change"], finding: ["change", "leave"] };

/** The first thing missing before a submit may go, or null when it may.
 * @param {DesignScreen} input @param {DraftAnswer} values @returns {Missing | null} */
export function missingAnswer(input, values) {
  const kind = input.screen === "findings" ? "finding" : "slice";
  const answers = (kind === "finding" ? values.findings : values.slices) ?? {};
  for (const key of answerKeys(input)) {
    if (!ALLOWED[kind].includes(answers[key] ?? "")) return { kind, key };
  }
  if (input.screen === "findings") return null;
  const anyChange = Object.values(answers).includes("change");
  if (input.loss && !anyChange && values.loss !== "accept") return { kind: "loss" };
  if (anyChange && !String(values.change ?? "").trim()) return { kind: "change" };
  return null;
}

/** The reply a Design card sends: Skip (no values) is `{ cancelled: true }`, every other button
 * sends its values. @param {DraftAnswer | null} values
 * @returns {import("../../../../lib/types.js").Reply} */
export const designReply = (values) => (values ? { values } : { cancelled: true });

/** Which findings screen is shown, with its button's label and values: nothing kept but some
 * dropped is the "0 kept, N dropped" screen whose OK sends the owner's OK; no finding and nothing
 * dropped is "Codex found nothing to change" whose Continue sends empty findings; else the form.
 * @param {Extract<DesignScreen, { screen: "findings" }>} input
 * @returns {{ kind: "noneKept", head: string, label: string, values: DraftAnswer }
 *   | { kind: "nothing", label: string, values: DraftAnswer } | { kind: "form" }} */
export function findingsScreen(input) {
  const kept = input.findings?.length ?? 0;
  const dropped = input.dropped?.length ?? 0;
  if (!kept && dropped) {
    return {
      kind: "noneKept",
      head: `0 kept, ${dropped} dropped`,
      label: "OK",
      values: { noneKeptOk: true },
    };
  }
  if (!kept) return { kind: "nothing", label: "Continue", values: { findings: {} } };
  return { kind: "form" };
}
