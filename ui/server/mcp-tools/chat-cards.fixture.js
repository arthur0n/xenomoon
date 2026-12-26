// Test support for the ask tool's tests (#176): the board question cards a run of sent messages
// shows in the chat. A card is shown when deliver (connection.js createLogger) stamps a "board"
// entry on a `tasks` message; the card reads its task, so each card is given with that task.
import { createTimeline } from "../../lib/chat-timeline.js";

/** @typedef {import("../../lib/types.js").Task} Task */

/**
 * The board cards the sent messages place, first placement first (each card once).
 * @param {unknown[]} sent the messages the tool sent, in order
 * @returns {{ taskId: string, question: string, preset?: string, issue?: number | string, options?: Task["options"] }[]}
 */
export function boardCardsOf(sent) {
  const timeline = createTimeline();
  /** @type {Map<number, ReturnType<typeof boardCardsOf>[number]>} */
  const cards = new Map();
  for (const m of sent) {
    const msg = /** @type {{ type?: string, tasks?: Task[] }} */ (m);
    for (const e of timeline.stamp(msg).entries ?? []) {
      const t = msg.tasks?.find((x) => x.id === e.taskId);
      if (e.kind !== "board" || !t || cards.has(e.seq)) continue;
      cards.set(e.seq, {
        taskId: t.id,
        question: t.title,
        ...(t.preset ? { preset: t.preset } : {}),
        ...(t.issue ? { issue: t.issue } : {}),
        ...(t.options ? { options: t.options } : {}),
      });
    }
  }
  return [...cards.values()];
}
