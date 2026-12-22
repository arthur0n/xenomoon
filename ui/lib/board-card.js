// Which board question shows as a card in the chat: one rule for the page (card-rules.js re-exports
// it) and for the server's chat timeline (chat-timeline.js stamps a board entry by it). Pure.

/** @typedef {import("./types.js").Task} Task */

/** Is this question task still waiting? Any recorded answer marks it done (tasks-store.js).
 * @param {Task} t @returns {boolean} */
export const boardAskSettled = (t) => t.status === "done" || t.answer != null;

/** The one rule for "this task is a wait card" (#112 R11c): a question task marked `wait`
 * (the server's twin is ui/server/features/tasks/tasks-store.wait.js isWaitCard).
 * @param {Task} t @returns {boolean} */
export const isWaitCard = (t) => t.kind === "question" && t.wait === true;

/** The chat rule (ui/server/mcp-tools/ask-tool.js `inChat`), read from the board alone: a preset
 * question shows in the chat, how-far only while at most one flow issue is open; an open wait card
 * shows in the chat too, though it has no preset.
 * @param {Task} t @param {readonly Task[]} tasks @returns {boolean} */
export function opensBoardCard(t, tasks) {
  if (t.kind !== "question" || boardAskSettled(t)) return false;
  if (isWaitCard(t)) return true;
  if (!t.preset) return false;
  if (t.preset !== "how-far") return true;
  return tasks.filter((f) => f.kind === "flow" && f.status !== "done").length <= 1;
}
