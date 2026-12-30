// The tasks tool's `persistent` (#327): only the owner makes a task persistent (shared by every
// session) or takes that off. The main agent may set it on add or update only when the owner's
// newest typed message in its chat says the word; a card answer, a nudge or a text the page built
// is never his typed message. Else the call is refused and he is pointed to the pin on the row.
import { z } from "zod";
import { findByKey } from "../core/registry.js";

/** The owner's word: persistent (English) or persistente (Portuguese, Spanish), as a whole word. */
const WORD = /(?<![\p{L}\p{N}_])persistente?(?![\p{L}\p{N}_])/iu;

/** Whether `text` says the word. @param {unknown} text @returns {boolean} */
export const saysPersistent = (text) => typeof text === "string" && WORD.test(text);

export const PERSISTENT = z
  .boolean()
  .optional()
  .describe(
    "add/update, main agent only: true makes the task persistent (every session sees it), false takes that off. Only on the owner's word: his newest message in this chat says \"persistent\"; else refused, and he can use the pin on the task's row",
  );

/** The newest typed text of the owner in the live session with `key` (session-client-messages.js).
 * @param {string | undefined} key @returns {string | undefined} */
export const lastTyped = (key) => (key ? findByKey(key)?.lastTyped : undefined);

/** The op with `persistent` checked: kept for the main agent's add or update on the owner's word,
 * else `error`. An op without it passes as it is.
 * @template {{ op: string, persistent?: boolean, _by?: string }} T
 * @param {T} op @param {string | undefined} typed @returns {{ op: T, error?: string }} */
export function pinCheck(op, typed) {
  if (op.persistent === undefined) return { op };
  const refused = (/** @type {string} */ why) => ({
    op,
    error: `op "${op.op}" refused: ${why} Nothing was written. Tell the owner he can click the pin on the task's row.`,
  });
  if (op.op !== "add" && op.op !== "update")
    return refused("`persistent` goes only with add or update.");
  if (op._by !== "main") return refused("only the main agent passes `persistent`, never a helper.");
  if (!saysPersistent(typed))
    return refused('only the owner makes a task persistent, and his newest message in this chat does not say "persistent".'); // prettier-ignore
  return { op };
}
