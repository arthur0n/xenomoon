// The wait cards answered by Other come back (#288 slice 2): the one core entry for the three
// triggers (a session's turn end, a session's end, the server start). The tasks feature opens the
// cards on the board; a card opened is shown at once: the board goes to every live page as a
// `tasks` message (broadcastBoard), as for any board change with no session behind it.
import { features } from "./feature-port.js";
import { broadcastBoard } from "./connection.js";
import { isLiveId } from "./registry.js";

/** @typedef {(session: string | undefined) => boolean} TurnOver */

/** Restore with `over`, then show the board when a card opened; the ids of the cards opened.
 * @param {TurnOver} over @param {(obj: { type: "tasks", tasks: import("../../lib/types.js").Task[] }) => void} [show]
 * @returns {string[]} */
export function restoreOtherAndShow(over, show = broadcastBoard) {
  const cards = features().tasks.restoreOtherWaits(over);
  if (cards.length) show({ type: "tasks", tasks: features().tasks.readTasks() });
  return cards;
}

/** Whose words count as dealt with when session `key` (its SDK id, #327) ends a turn or ends: its
 * own, and those of a session that is no longer live (or none was named), which no one else would
 * ever restore (#288).
 * @param {string} key @param {(key: string) => boolean} [isLive] @returns {TurnOver} */
export const overFor =
  (key, isLive = isLiveId) =>
  (s) =>
    s === key || s == null || !isLive(s);

/** The session end of `key` (session.js runSession's `finally`: its SDK id, none when the SDK never
 * named it). Never throws. @param {string | null} key */
export function restoreOtherAtEnd(key) {
  try {
    restoreOtherAndShow(key ? overFor(key) : (s) => s == null || !isLiveId(s));
  } catch {
    // nothing opened; the next turn end or server start tries again
  }
}

/** The server start (project-server.js onListening): no session lives across a restart, so every
 * wait answered by Other gets its card back. Never throws. */
export function restoreOtherAtStart() {
  try {
    restoreOtherAndShow(() => true);
  } catch (e) {
    console.log(`tasks: wait card restore failed: ${String(e)}`);
  }
}
