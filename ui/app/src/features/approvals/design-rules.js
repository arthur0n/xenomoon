// The Design card's pure rules (issues #113, #123, #127): which answers a screen needs, what blocks
// a submit, which findings screen is shown and the reply each button sends. The cards
// (DesignCard.jsx, DesignFindings.jsx) call these; design-rules.test.js tests them.

/** @typedef {import("../../../../lib/types.js").DesignScreen} DesignScreen */
/** The answer as the card holds it while the owner fills it in (any subset of DesignAnswer).
 * @typedef {{ slices?: Record<string, string>, findings?: Record<string, string>, lines?: string, loss?: string, change?: string, noneKeptOk?: true, other?: string }} DraftAnswer */
/** What blocks a submit: an unanswered slice or finding (by its answer key), the changed lines'
 * answer (#292), the loss box, or the "What to change" text.
 * @typedef {{ kind: "slice" | "finding", key: string } | { kind: "lines" } | { kind: "loss" } | { kind: "change" }} Missing */

/** A line whose text says nothing changes ("no change", or "none" on the not-delivered line) is
 * drawn muted. @param {string} text */
export const isNoChange = (text) => {
  const t = String(text ?? "")
    .trim()
    .toLowerCase();
  return t === "no change" || t === "none";
};

/** The answer keys the screen asks for, in order: one per finding id; one per slice number when
 * there is more than one slice, else the single key "1" for the whole design. A slice approved
 * before (#292, `approved: true`) is not asked.
 * @param {DesignScreen} input @returns {string[]} */
export function answerKeys(input) {
  if (input.screen === "findings") return (input.findings ?? []).map((f) => f.id);
  const slices = input.slices ?? [];
  const keys = slices.length > 1 ? slices.map((s) => String(s.n)) : ["1"];
  return keys.filter((_, i) => !slices[i]?.approved);
}

/** Whether a re-showing asks one answer for the changed lines (#292): something changed since the
 * owner's approval and no slice is asked. @param {DesignScreen} input */
export const asksLines = (input) =>
  input.screen === "design" && !!input.changed && answerKeys(input).length === 0;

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
  if (asksLines(input) && !ALLOWED.slice.includes(values.lines ?? "")) return { kind: "lines" };
  const anyChange = Object.values(answers).includes("change") || values.lines === "change";
  if (input.loss && !anyChange && values.loss !== "accept") return { kind: "loss" };
  if (anyChange && !String(values.change ?? "").trim()) return { kind: "change" };
  return null;
}

/** The reply a Design card sends: Skip (no values) is `{ cancelled: true }`, every other button
 * sends its values. @param {DraftAnswer | null} values
 * @returns {import("../../../../lib/types.js").Reply} */
export const designReply = (values) => (values ? { values } : { cancelled: true });

/** The values of Other on any Design screen (#288): the owner's words alone, no pick, no OK; null
 * without words (nothing is sent). Never an approval: on a findings screen the Design must be
 * approved again. @param {string} words @returns {DraftAnswer | null} */
export const otherValues = (words) => (words.trim() ? { other: words.trim() } : null);

/** What Submit sends (#288): words typed with no slice or finding answered are Other
 * (`otherValues`); with any pick (the changed lines' answer counts, #292), or without words, null:
 * the draft goes through `missingAnswer` as before. @param {DraftAnswer} draft @returns {DraftAnswer | null} */
export function typedOnly(draft) {
  const picks =
    Object.keys(draft.slices ?? {}).length +
    Object.keys(draft.findings ?? {}).length +
    (draft.lines ? 1 : 0);
  return picks ? null : otherValues(draft.change ?? "");
}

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
