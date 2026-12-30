// The compact hint (#243): when nothing works in the whole project, no open issue has work to do
// and a chat is at least half full, that chat's page gets a small hint next to its Compact button
// and one chat line. Once per chat; again only after a real reading under half. It only shows: the
// owner's click compacts, nothing here sends /compact. One hub-wide listener on the status change
// (registry.js onStatusChange); project-server.js starts it with its inputs.

import { NUDGE_GRACE_MS } from "./turn-end.js";
import { anyIssueWithWork } from "./issue-work.js";

/** @typedef {import("./feature-port.js").BoardRead} BoardRead */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** One chat's hint: `visible` now (what a page reload gets back), `shown` once since the last
 * reading under half. @typedef {{ visible: boolean, shown: boolean }} CompactHint */
/** The fields of a live session the hint reads and keeps (a LiveSession fits; stream.js keeps
 * `contextPct`, `reportPending` and `retry`; `id`, its SDK id, the name the board gives it, #271, #327).
 * @typedef {{ send: (obj: OutMsg) => void, id?: string | null, contextPct?: number, reportPending?: boolean,
 *   retry?: "waiting" | "held", compactHint?: CompactHint }} HintSession */

/** The fill level, in percent, from which a chat gets the hint. */
export const HINT_FROM_PCT = 50;

/** The chat line, in the past tense so it stays true as history. @param {number} pct */
export const hintLine = (pct) =>
  `All agents stopped with the chat ${Math.round(pct)}% full: a good moment to compact.`;

/** @param {HintSession} s @returns {CompactHint} */
const hintOf = (s) => (s.compactHint ??= { visible: false, shown: false });

/**
 * Start the hint. `running` is the project's running work (status.js runningNow: every chat, its
 * agents, Kimi and Hermes); a chat whose agent ended before the result that reads its report
 * (`reportPending`) counts as work too. Once nothing works, the hint waits `graceMs` (after the
 * turn-end reminder's own timer, which may start work), then checks; any work meanwhile cancels the
 * wait and hides every visible hint. A board that cannot be read (`readBoard` not ok) shows nothing.
 * @param {{ subscribe: (listener: () => void) => () => void, sessions: () => HintSession[],
 *   running: () => number, readBoard: () => BoardRead, buildOutside: () => boolean,
 *   graceMs?: number, later?: (fn: () => void, ms: number) => unknown,
 *   cancel?: (handle: unknown) => void }} deps
 * @returns {{ stop: () => void }}
 */
export function startCompactHint({
  subscribe,
  sessions,
  running,
  readBoard,
  buildOutside,
  graceMs = NUDGE_GRACE_MS,
  later = setTimeout,
  cancel = (h) => {
    clearTimeout(/** @type {ReturnType<typeof setTimeout>} */ (h));
  },
}) {
  /** "work" (something runs), "wait" (the grace runs), "quiet" (the grace passed, nothing ran). */
  let phase = "work";
  /** @type {unknown} */
  let timer = null;

  /** @param {HintSession[]} list */
  const working = (list) => running() > 0 || list.some((s) => s.reportPending);

  /** No hint unless the board reads and no open issue has work for chat `id` (an issue another
   * live session holds is not its work, #271); a reader that throws is no hint.
   * @param {string | null | undefined} id @returns {boolean} */
  function boardQuiet(id) {
    try {
      const board = readBoard();
      if (!board.ok) return false;
      let outside = false;
      try {
        outside = buildOutside();
      } catch {
        // fails open like the reminder (turn-end.js): a setting reader that throws counts as the hub builds
      }
      return !anyIssueWithWork(board.tasks, outside, id ? { session: id } : undefined);
    } catch {
      return false;
    }
  }

  /** Show the hint in every chat at or over the line that has not had it since its last reading
   * under it, unless it waits on a 529 retry. @param {HintSession[]} list */
  function check(list) {
    const due = list.filter((s) => {
      const h = hintOf(s);
      const pct = s.contextPct;
      return !h.visible && !h.shown && !s.retry && pct !== undefined && pct >= HINT_FROM_PCT;
    });
    for (const s of due) {
      if (!boardQuiet(s.id)) continue;
      const h = hintOf(s);
      h.visible = true;
      h.shown = true;
      s.send({ type: "status", text: hintLine(/** @type {number} */ (s.contextPct)) });
      s.send({ type: "compactHint", show: true });
    }
  }

  /** Every visible hint goes away. @param {HintSession[]} list */
  function hideAll(list) {
    for (const s of list) {
      const h = hintOf(s);
      if (!h.visible) continue;
      h.visible = false;
      s.send({ type: "compactHint", show: false });
    }
  }

  function fire() {
    timer = null;
    phase = "quiet";
    check(sessions());
  }

  function onChange() {
    const list = sessions();
    // Only a real reading under the line lets a chat have the hint again.
    for (const s of list)
      if (s.contextPct !== undefined && s.contextPct < HINT_FROM_PCT) hintOf(s).shown = false;
    if (working(list)) {
      phase = "work";
      if (timer !== null) cancel(timer);
      timer = null;
      hideAll(list);
      return;
    }
    if (phase === "work") {
      phase = "wait";
      timer = later(fire, graceMs);
      return;
    }
    if (phase === "quiet") check(list); // a late fill reading, or a new chat
  }

  const off = subscribe(onChange);
  return {
    stop: () => {
      off();
      if (timer !== null) cancel(timer);
      timer = null;
    },
  };
}
