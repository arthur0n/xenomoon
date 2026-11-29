/**
 * The size limits of an epic (issue #114) and the checks that refuse an edit passing them.
 * Pure: no file access, no `process`, no gh. The measuring and the refusal texts come from
 * ui/lib/issue-texts.js (`measure`, `over`, `fieldError`), the only home of those rules.
 * A text over a limit is refused, never cut.
 */
import { fieldError, measure, over } from "./issue-texts.js";

/** @typedef {import("./issue-texts.js").Limit} Limit */

/** The epic limits, the only home of the numbers. A line limit counts non-blank lines. */
export const EPIC_LIMITS = Object.freeze({
  /** One new entry: a question, a decision, a note, a slice line, an out-of-scope line. */
  entry: Object.freeze({ lines: 3, chars: 400 }),
  title: Object.freeze({ lines: 1, chars: 100 }),
  goal: Object.freeze({ lines: 5, chars: 800 }),
  /** Every section but Goal, as a whole after the edit. */
  section: Object.freeze({ lines: 40, chars: 6000 }),
  body: Object.freeze({ lines: 150, chars: 16000 }),
});

/** What to do when a section or the body is too long (the xeno-epic skill's homes for
 * settled content). */
export const MOVE_OUT =
  "shorten it, or move settled content out of the epic: a decision's detail goes into the " +
  "PRD or report its `link` points to, a durable product rule into the project library";

/** @param {string} section @returns {Limit} */
export const sectionLimit = (section) =>
  section === "Goal" ? EPIC_LIMITS.goal : EPIC_LIMITS.section;

/** A heading line once its leading whitespace is gone: one or more `#` then a space, a tab or
 * the end of the line (what GitHub renders as a heading, and the `## ` the epic parser splits
 * sections on). `#42` (an issue reference) is not one. */
const HEADING = /^#+([ \t]|$)/;

/** Whether a line of `text` is a heading after the SAME normalisation the epic tool gives a
 * stored line (`trim`, so `trimStart` here): any whitespace JS removes (spaces, tabs, a
 * vertical tab, U+00A0, U+3000, U+FEFF, …) cannot hide a heading. @param {string} text */
const hasHeadingLine = (text) => text.split(/\r\n|\r|\n/).some((l) => HEADING.test(l.trimStart()));

/**
 * The refusal for the given input texts: a `<!--` or `-->` in any of them, a heading line in
 * any of them (it would move the text after it into another section once the body is read
 * back), or the title over its limit. Null when all are clean.
 * @param {Record<string, string | undefined>} fields name → text (already cleaned)
 * @returns {string | null}
 */
export function inputError(fields) {
  for (const [name, text] of Object.entries(fields)) {
    if (!text) continue;
    if (hasHeadingLine(text))
      return `the ${name} has a line that starts with "#", a heading that would move the text after it into another section of the epic: write it without a heading line.`;
    const limit = name === "title" ? EPIC_LIMITS.title : { lines: Infinity, chars: Infinity };
    const e = fieldError(`the ${name}`, text, limit);
    if (e) return e;
  }
  return null;
}

/** The refusal for one new entry as it lands in `section`, or null.
 * @param {string} section @param {string} entry */
export const entryError = (section, entry) =>
  over(`the new entry in "${section}"`, entry, EPIC_LIMITS.entry, MOVE_OUT);

/**
 * Whether `after` is longer than `before`: more non-blank lines or more characters.
 * @param {string} before @param {string} after
 */
export function longer(before, after) {
  const b = measure(before);
  const a = measure(after);
  return a.lines > b.lines || a.chars > b.chars;
}

/**
 * The refusal for a text after an edit, or null. A text over its limit is refused only when
 * the edit makes it longer than it was (see `longer`), so an epic that is already over a
 * limit stays editable in the direction that helps.
 * @param {string} what @param {string} before @param {string} after @param {Limit} limit
 */
export function grownError(what, before, after, limit) {
  const e = over(what, after, limit, MOVE_OUT);
  if (!e || !longer(before, after)) return null;
  return over(what, before, limit, MOVE_OUT)
    ? `${e} It was already over the limit before this op, and this op makes it longer.`
    : e;
}
