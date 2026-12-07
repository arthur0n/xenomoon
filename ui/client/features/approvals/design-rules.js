// The Design screen's pure answer rules (issue #113), apart from the DOM card in ./design.js so
// the React page can import them without loading the old page's DOM code (issue #127).

/** @typedef {import("../../../lib/types.js").DesignScreen} DesignScreen */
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
