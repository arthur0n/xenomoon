// Board questions as list operations, moved out of tasks-store.js (its line cap): the "same
// question" rule, the open-question lookup and the filing of a question with its dedup. Pure: the
// caller reads and writes the board (tasks-store.js findOpenQuestion / addQuestion).
import { makeTask } from "./flow-task.js";
import { clampOptions, presetFields, samePreset } from "../../../lib/question-preset.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").TaskOption} TaskOption */
/** @typedef {import("../../../lib/types.js").QuestionPreset} QuestionPreset */

/** Normalize a question title for idempotent matching: trim, lowercase, collapse
 * internal whitespace. The single source of truth for "same question" used by both
 * the addQuestion dedup and the inline-ask block (session.js canUseTool).
 * @param {string} s @returns {string} */
export function normalizeQ(s) {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** The already-open (`status !== "done"`) async question in `list` whose title matches `title`
 * (normalized), or undefined. @param {Task[]} list @param {string} title @returns {Task | undefined} */
export function openQuestionIn(list, title) {
  const want = normalizeQ(title);
  return list.find(
    (t) => t.kind === "question" && t.status !== "done" && normalizeQ(t.title) === want,
  );
}

/** File an async question into `list` (changed in place), with addQuestion's dedup: a duplicate of
 * a still-open question refreshes its options and its asker (`askedBy`, when given: the latest
 * session that asked waits for the answer, #156) instead of stacking a second record. `note` is
 * the card's detail line (a free question's recommendation, #211), kept on a new record only.
 * @param {Task[]} list
 * @param {{ question: string, options: TaskOption[] | undefined, agent: string | undefined, now: string,
 *   preset?: { preset?: QuestionPreset, repo?: string, issue?: number }, askedBy?: string, note?: string }} q */
export function fileQuestion(list, { question, options, agent, now, preset, askedBy, note }) {
  const fields = presetFields(preset);
  const asker = askedBy ? { askedBy } : {};
  const open = list.find(
    (t) =>
      t.kind === "question" &&
      t.status !== "done" &&
      t.wait !== true && // never a wait card: only the owner's answer changes it (#112 R11)
      normalizeQ(t.title) === normalizeQ(question) &&
      samePreset(t, fields),
  );
  if (open) {
    // Duplicate of a still-open question: refresh options, don't stack a second record.
    const clamped = clampOptions(options);
    if (clamped) open.options = clamped;
    Object.assign(open, asker);
    return;
  }
  list.push({
    ...makeTask(
      list,
      { title: question, note, options, owner: "user", status: "pending", agent, kind: "question" },
      now,
    ),
    ...fields,
    ...asker,
  });
}
