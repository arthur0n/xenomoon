// Board questions as list operations, moved out of tasks-store.js (its line cap): the "same
// question" rule, the open-question lookup and the filing of a question with its dedup. Pure: the
// caller reads and writes the board (tasks-store.js findOpenQuestion / addQuestion).
import { makeTask } from "./flow-task.js";
import {
  clampOptions,
  isSetupPreset,
  presetFields,
  samePreset,
  tradeOffOf,
} from "../../../lib/question-preset.js";
import { contextRefusal } from "../../../lib/card-context.js";
import { removalGuard } from "./tasks-store.remove.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").TaskOption} TaskOption */
/** @typedef {import("../../../lib/types.js").QuestionPreset} QuestionPreset */

/** Why an op on a preset question task is refused, or undefined. A preset question's answer is
 * the owner's (answeredPreset reads the newest one), so only the browser board updates or removes
 * it; an agent removing or rewriting one would make an older answer the newest. Moved here from
 * tasks-store.js (its line cap, #283).
 * @param {Task[]} list @param {{ op: string, id?: string }} op
 * @param {import("./tasks-store.js").OpOrigin} origin @returns {string | undefined} */
export function presetGuard(list, op, origin) {
  // A removal card (#296) refuses the owner's x and edits too: it is the record of the removal.
  const removal = removalGuard(list, op, origin);
  if (removal) return removal;
  if (origin.by === "owner" || (op.op !== "update" && op.op !== "remove")) return undefined;
  const target = list.find((t) => t.id === op.id);
  // The weekly card (#326) is the owner's: only his click answers or removes it.
  if (target?.weekly) return `op "${op.op}" refused: ${op.id} is the owner's weekly card; only he answers or removes it, from the board.`; // prettier-ignore
  if (target?.kind !== "question" || !target.preset) return undefined;
  return `op "${op.op}" refused: ${op.id} is a preset question ("${target.preset}"); it and its answer are the owner's, changed only from the board. For a new answer, ask again with the ask tool, kind "${target.preset}".`;
}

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

/** The options with label, meaning, upside and downside trimmed, as they are stored; a string option stays a string.
 * @param {TaskOption[] | undefined} options @returns {TaskOption[] | undefined} */
const trimmedOptions = (options) =>
  options?.map((o) => {
    if (typeof o === "string") return o.trim();
    if (o === null || typeof o !== "object" || typeof o.label !== "string") return o; // clampOptions drops it
    const meaning = typeof o.meaning === "string" ? o.meaning.trim() : undefined;
    return { label: o.label.trim(), ...(meaning ? { meaning } : {}), ...tradeOffOf(o) };
  });

/** One question as addQuestion files it: `why` is why the owner is asked now (#230), `note` the
 * card's detail line (a free question's recommendation, #211), `askedBy` the asking session (#156).
 * @typedef {{ question: string, options?: TaskOption[], agent: string | undefined, now: string,
 *   preset?: import("../../../lib/question-preset.js").PresetFields, askedBy?: string,
 *   note?: string, why?: string }} QuestionSpec */

/** File an async question into `list` (changed in place), with addQuestion's dedup: a duplicate of
 * a still-open question of the same asker (any asker for a setup question, #327) refreshes its
 * options, its why and its asker (`askedBy`, when given, #156) instead of stacking a second record. `note`
 * is kept on a new record only. A question without a why, or with an option without a meaning, an upside or a downside,
 * is refused by the one card check (contextRefusal, #230) and nothing is filed.
 * @param {Task[]} list @param {QuestionSpec} spec
 * @returns {string | undefined} the refusal, or undefined when the question was filed */
export function fileQuestion(list, spec) {
  const { question, agent, now, preset, askedBy, note } = spec;
  // Trimmed first, then checked: the check sees exactly what is stored (#230).
  const options = trimmedOptions(spec.options);
  const why = spec.why?.trim();
  const refusal = contextRefusal({ about: question, why, options });
  if (refusal) return refusal;
  const fields = presetFields(preset);
  const asker = askedBy ? { askedBy } : {};
  const same = list.filter(
    (t) =>
      t.kind === "question" &&
      t.status !== "done" &&
      t.wait !== true && // never a wait card: only the owner's answer changes it (#112 R11)
      normalizeQ(t.title) === normalizeQ(question) &&
      samePreset(t, fields),
  );
  // An ordinary question is the same card only for the session that asked it (#327): its own card
  // first, else a card with no asker. A setup question stays one card per project, whoever asks it.
  const anyAsker = isSetupPreset(fields.preset) || !askedBy;
  const open = anyAsker
    ? same[0]
    : (same.find((t) => t.askedBy === askedBy) ?? same.find((t) => !t.askedBy));
  if (open) {
    // Duplicate of a still-open question: refresh options, don't stack a second record.
    const clamped = clampOptions(options);
    if (clamped) open.options = clamped;
    Object.assign(open, asker, { why });
    return undefined;
  }
  list.push({
    ...makeTask(
      list,
      { title: question, note, options, owner: "user", status: "pending", agent, kind: "question" },
      now,
    ),
    ...fields,
    ...asker,
    why,
  });
  return undefined;
}
