// Whether a live session must stay open (#192): the idle-detach timer (connection.js) waits again
// while one holds, and the status shows a session's own board question as waiting (http/status.js).
// Pure: the caller reads the board (tasks feature readTasksChecked) and passes it in.
import { sessionPublishing } from "./publish-runs.js";

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("./feature-port.js").BoardRead} BoardRead */
/** The fields of a live session the hold reads (a LiveSession fits; stream.js keeps `answeredPushes`
 * and `retry`, turn-end.js's countPushes keeps `inbox.pushes` and `inbox.settled`).
 * @typedef {Pick<import("./connection.js").LiveSession, "key" | "id" | "pending" | "busy" | "runningAgents" | "textWait"> & { inbox?: Pick<import("./connection.js").Inbox, "close"> & PushCount, answeredPushes?: number, retry?: "waiting" | "held" }} HoldSession */
/** @typedef {{ readonly pushes?: number, readonly settled?: readonly number[] }} PushCount */

/** The session's pushed turns not answered yet (#168): pushes past the last result, less the ones
 * settled unanswered (a dropped continue turn).
 * @param {{ inbox?: PushCount, answeredPushes?: number }} s @returns {number} */
export function openPushes(s) {
  const answered = s.answeredPushes ?? 0;
  const settled = (s.inbox?.settled ?? []).filter((n) => n > answered).length;
  return Math.max(0, (s.inbox?.pushes ?? 0) - answered - settled);
}

/** The open board question this session asked (`askedBy` is its SDK id, #327), or undefined; none
 * before the SDK names the session. @param {string | null} id @param {Task[]} tasks
 * @returns {Task | undefined} */
export function askedCard(id, tasks) {
  if (!id) return undefined;
  return tasks.find((t) => t.kind === "question" && t.status !== "done" && t.askedBy === id);
}

/** The first reason the session holds open, "" when none: working, agents, publish (a publish it
 * started still runs, #345), input, retry, card, text wait, board unreadable, board card. @param {HoldSession} s @param {BoardRead} board
 * @returns {string} */
export function holdReason(s, board) {
  if (s.busy.value) return "working";
  if (s.runningAgents > 0) return "agents";
  if (sessionPublishing(s.id)) return "publish";
  if (openPushes(s) > 0) return "input";
  if (s.retry) return "retry";
  if (s.pending.size > 0) return "card";
  if (s.textWait?.line) return "text wait";
  if (!board.ok) return "board unreadable";
  return askedCard(s.id, board.tasks) ? "board card" : "";
}

/** True while the session must not be ended (holdReason gives a reason); an unreadable board holds.
 * @param {HoldSession} s @param {BoardRead} board @returns {boolean} */
export const holdsOpen = (s, board) => holdReason(s, board) !== "";
