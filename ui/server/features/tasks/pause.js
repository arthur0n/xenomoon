// The owner's pause (#159 row 10). "pause" in the owner's words → the orchestrator calls the tasks
// tool op "pause", which writes `<project>/.xenomoon/pause.json`; only op "continue" (the owner's
// word) removes it, so it survives a restart. While it is there op "flow" starts and moves nothing
// (flow-task.holds.js); running agents finish their piece. Nothing here writes the board.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { projectTasksFile } from "../../../lib/project-paths.js";

/** The pause file, beside the board in the project's `.xenomoon` (the folder projectTasksFile
 * joins). @param {string} projectDir @returns {string} */
export const pausePath = (projectDir) =>
  path.join(path.dirname(projectTasksFile(projectDir)), "pause.json");

/** The pause, or null when there is none. A file that cannot be read still pauses (fails closed),
 * with `since` "an unknown time". @param {string} projectDir
 * @returns {{ since: string, by: string } | null} */
export function readPause(projectDir) {
  const file = pausePath(projectDir);
  if (!existsSync(file)) return null;
  try {
    const raw = /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
    const data = /** @type {{ since?: unknown, by?: unknown }} */ (
      raw && typeof raw === "object" ? raw : {}
    );
    const since = typeof data.since === "string" && data.since ? data.since : "an unknown time";
    return { since, by: typeof data.by === "string" ? data.by : "owner" };
  } catch {
    return { since: "an unknown time", by: "owner" };
  }
}

/** @param {string} projectDir @returns {boolean} */
export const isPaused = (projectDir) => readPause(projectDir) !== null;

/** Pause the project. Idempotent: a readable pause keeps its first `since`.
 * @param {string} projectDir @param {string} now ISO @returns {{ since: string, by: string }} */
export function setPause(projectDir, now) {
  const had = readPause(projectDir);
  if (had && had.since !== "an unknown time") return had;
  const pause = { since: now, by: "owner" };
  const file = pausePath(projectDir);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(pause, null, 2)}\n`);
  return pause;
}

/** End the pause. @param {string} projectDir @returns {boolean} whether there was one */
export function clearPause(projectDir) {
  const had = isPaused(projectDir);
  rmSync(pausePath(projectDir), { force: true });
  return had;
}

/** The one line every board read carries while paused, and op "pause"'s answer.
 * @param {string} since @returns {string} */
export const pauseNotice = (since) =>
  `Paused since ${since}. Running agents finish their piece; start nothing new; write nothing ` +
  `on the board. Only the owner's "continue" ends it.`;

/** The pause line a tasks tool answer carries while paused, once: none after op "continue", and
 * none when a line of the answer (a pause refusal, op "pause") already says it.
 * @param {string} projectDir @param {string} op @param {Array<string | undefined>} lines
 * @returns {string | undefined} */
export function pauseNoticeFor(projectDir, op, lines) {
  const pause = op === "continue" ? null : readPause(projectDir);
  if (!pause || lines.some((line) => /paused since/i.test(line ?? ""))) return undefined;
  return pauseNotice(pause.since);
}

/** The refusal of `what` (e.g. `op "flow"`, the publish tool, an agent dispatch) under the pause.
 * One line, it opens with `<what> refused:`. @param {string} what @param {string} since
 * @returns {string} */
export const pauseRefusal = (what, since) =>
  `${what} refused: the project is paused since ${since}, and only the owner's "continue" ends ` +
  `it. Do not park the issue, open a card or retry: finish the piece you are on and report.`;

/** Ops "pause" and "continue" of the tasks tool: no task is touched and no card is created.
 * @param {"pause" | "continue"} op @param {string} projectDir @param {string} now
 * @returns {string} the answer line */
export function pauseOp(op, projectDir, now) {
  if (op === "pause") return pauseNotice(setPause(projectDir, now).since);
  return clearPause(projectDir) ? "Pause ended." : "Pause ended (there was no pause).";
}
