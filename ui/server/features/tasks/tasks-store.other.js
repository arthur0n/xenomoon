// Other (#288): the owner's own words on a question card, the answer no option names. Words typed
// (`typed: true`), or text that is no option label, are Other. Other closes the card with `other`
// (his words) and never `answer`: nothing is moved, approved or saved by it. The agent gets the
// words as the owner's answer (session-client-messages.js answerTurn). A wait card's Other is
// tasks-store.wait.js otherClose; a preset question's is presetAnswer (tasks-store.setup.js).
import { optionLabel } from "../../../lib/question-preset.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** The longest Other words taken: longer words are refused whole, never cut. */
export const MAX_OTHER_WORDS = 1000;

/** Is the owner's answer `op` on question `task` Other: words typed (`typed: true`), or text that is
 * no option label of a question that has options.
 * @param {Task} task @param {{ answer?: string, typed?: boolean }} op @returns {boolean} */
export function isOther(task, op) {
  if (op.typed === true) return true;
  const options = task.options ?? [];
  return options.length > 0 && !options.some((o) => optionLabel(o) === String(op.answer));
}

/** The owner's Other words on `task`, trimmed, or why they are refused (nothing is stored): no
 * words, too many, or a question already closed.
 * @param {Task} task @param {string} text @returns {{ words: string } | { error: string }} */
export function otherWords(task, text) {
  const words = text.trim();
  if (!words) return { error: `answer refused: ${task.id} got no words; nothing was stored.` };
  if (words.length > MAX_OTHER_WORDS)
    return {
      error: `answer refused: the typed words are ${words.length} characters; at most ${MAX_OTHER_WORDS} are taken. Shorten them and send again; nothing was stored.`,
    };
  if (task.status === "done")
    return { error: `answer refused: ${task.id} is already closed; nothing was stored.` };
  return { words };
}

/** Question `task` closed by Other: done, `other` set, no `answer`, with `extra` fields.
 * @param {Task} task @param {string} words @param {Partial<Task>} [extra] @returns {Task} */
export function closedByOther(task, words, extra = {}) {
  const { answer: _a, ...rest } = task;
  return { ...rest, ...extra, other: words, status: "done" };
}

/** The owner's Other on a free question (no preset, not a wait card): closed with `other`.
 * Undefined when the op is no owner answer that is Other on such a question.
 * @param {Task[]} list @param {{ op: string, id?: string, answer?: string, typed?: boolean }} op
 * @param {{ by?: "owner" }} origin @returns {{ list: Task[], error?: string } | undefined} */
export function freeOther(list, op, origin) {
  if (origin.by !== "owner" || op.op !== "update" || op.answer == null) return undefined;
  const task = list.find((t) => t.id === op.id);
  if (task?.kind !== "question" || task.preset || task.wait || !isOther(task, op)) return undefined;
  const checked = otherWords(task, String(op.answer));
  if ("error" in checked) return { list, error: checked.error };
  return { list: list.map((t) => (t === task ? closedByOther(task, checked.words) : t)) };
}
