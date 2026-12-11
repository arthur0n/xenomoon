// The text wait (#153): the main turn ends on a wait written only in chat ("QUESTION —",
// "BLOCKED —", "… waits on you …") while the owner sees no card, no running agent and no blocked
// issue. The first such turn end sends the session back once with TEXT_WAIT_SENTENCE; a later one,
// before the owner's next message, makes the project status "waiting" with that line. Pure: the
// wiring is makeTurnEnd (turn-end.js), the reset on the owner's message session-client-messages.js.
import { blockedIssues } from "../features/tasks/flow-task.blocked.js";

/** @typedef {import("../../lib/types.js").Task} Task */
/** The text wait of one session: `sent` (the send-back went out since the owner's last message)
 * and `line` (the wait's first line once it stood a second time; "" when none). The project status
 * reads `line`. @typedef {{ sent: boolean, line: string }} TextWait */

/** The fixed sentence the session is sent back with. */
export const TEXT_WAIT_SENTENCE =
  "The owner sees no card for this. Ask it with the ask tool, report the issue blocked with the tasks tool, or go on.";

/** A label at the start of the line: QUESTION or BLOCKED as a word, in capitals. */
const LABEL = /^(QUESTION|BLOCKED)\b/;
/** Markdown marks a label line may start with (bold, heading, quote, code). */
const MARKS = /^[*_#>`\s]+/;

/**
 * The first line of `text` when it is a wait written in plain text: it starts with QUESTION or
 * BLOCKED, or it says "waits on you" (any case). "" otherwise, also for an empty text.
 * @param {unknown} text @returns {string}
 */
export function textWaitLine(text) {
  const first = (typeof text === "string" ? text : "").trim().split("\n", 1)[0] ?? "";
  const line = first.replace(MARKS, "").trim();
  return LABEL.test(line) || /waits on you/i.test(line) ? line : "";
}

/** The final text of a turn: the `result` of a success result (sdk.d.ts SDKResultSuccess).
 * @param {unknown} m @returns {string} */
export function resultText(m) {
  const r = /** @type {{ subtype?: string, result?: unknown }} */ (m);
  return r.subtype === "success" && typeof r.result === "string" ? r.result : "";
}

/** An open board card (ask, form preset or wait card: a board question not done). @param {Task} t */
const openBoardCard = (t) => t.kind === "question" && t.status !== "done";

/**
 * The text-wait decision at a clean main turn end that the flow nudge left alone: `{ send }` (the
 * first time since the owner's last message), `{ line }` (the send-back already went out: the wait
 * stands), or null (no text wait, or the owner has something to see or answer: a page card, a
 * board card, a running agent, a blocked issue).
 * @param {{ text: string, tasks: Task[], pendingCards: number, runningAgents: number,
 *   sent: boolean }} input
 * @returns {{ send: string } | { line: string } | null}
 */
export function textWaitDecision({ text, tasks, pendingCards, runningAgents, sent }) {
  const line = textWaitLine(text);
  if (!line || pendingCards > 0 || runningAgents > 0) return null;
  if (tasks.some(openBoardCard) || blockedIssues(tasks).length > 0) return null;
  return sent ? { line } : { send: TEXT_WAIT_SENTENCE };
}
