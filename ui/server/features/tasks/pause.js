// The owner's pause (#159 row 10). "pause" in the owner's words → the orchestrator calls the tasks
// tool op "pause", which writes `<project>/.xenomoon/pause.json`; only op "continue" (the owner's
// word) removes it, so it survives a restart. While it is there op "flow" starts and moves nothing
// (flow-task.holds.js); running agents finish their piece. Nothing here writes the board.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { projectTasksFile } from "../../../lib/project-paths.js";
import { parseJSON } from "../../../lib/json.js";
import { cancelContinue, continueTurn, removeNote, writeNote } from "./continue-note.js";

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

/** Pause the project. Idempotent: a readable pause keeps its first `since`. It always deletes a
 * continue note and drops the continue turns not yet read (#168 F16: the newest pause wins).
 * @param {string} projectDir @param {string} now ISO @returns {{ since: string, by: string }} */
export function setPause(projectDir, now) {
  cancelContinue(projectDir);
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

/** What the pause asks of every agent, after the line that names it. */
const PAUSE_RULE =
  `Running agents finish their piece; start nothing new; write nothing ` +
  `on the board. Only the owner's "continue" ends it.`;

/** The one line every board read carries while paused.
 * @param {string} since @returns {string} */
export const pauseNotice = (since) => `Paused since ${since}. ${PAUSE_RULE}`;

/** The pause's two names (#168): never "paused" alone while work runs. `running` is the status
 * running count. @param {number} running @returns {string} */
export const pauseState = (running) =>
  running > 0 ? `Pausing: ${running} agents still running` : "Idle, safe to install";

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

/** Op "pause" of the tasks tool: no task is touched and no card is created. It opens with
 * pauseState of `running` (the work still running besides the caller's turn).
 * @param {"pause"} _op @param {string} projectDir @param {string} now
 * @param {number} [running] @returns {string} the answer line */
export function pauseOp(_op, projectDir, now, running = 0) {
  const { since } = setPause(projectDir, now);
  return `${pauseState(running)} (paused since ${since}). ${PAUSE_RULE}`;
}

/** A live session as continue reaches it (a LiveSession fits).
 * @typedef {{ key: string, done?: boolean, inbox: { push: (m: import("./continue-note.js").SDKUserMessage) => void, readonly closed?: boolean } }} ContinueTarget */

/** The owner's continue (#168), one function for the hub's /api/continue and op "continue": with no
 * pause it releases the held retries and sends nothing. Else, in this order: write the continue
 * note (F19), end the pause (`clear`), release the 529 retries held under it, push the continue
 * turn to each live session but `caller` (op "continue" from inside a session: that session already
 * acts on it, so it counts as the reader and the note goes).
 * @param {{ projectDir: string, now: string, sessions: ContinueTarget[], release: () => unknown, caller?: string, clear?: (dir: string) => unknown }} deps
 * @returns {{ ended: boolean, note: string | null }} */
export function continueProject({
  projectDir,
  now,
  sessions,
  release,
  caller,
  clear = clearPause,
}) {
  if (!isPaused(projectDir)) {
    release();
    return { ended: false, note: null };
  }
  const { id } = writeNote(projectDir, now);
  clear(projectDir);
  release();
  const live = sessions.filter((s) => !s.done && !s.inbox.closed);
  for (const s of live) if (s.key !== caller) s.inbox.push(continueTurn(projectDir, id));
  if (caller && live.some((s) => s.key === caller)) removeNote(projectDir, id);
  return { ended: true, note: id };
}

/** Op "continue"'s answer line. @param {Parameters<typeof continueProject>[0]} deps */
export const continueOp = (deps) =>
  continueProject(deps).ended ? "Pause ended." : "Pause ended (there was no pause).";

/** @typedef {import("node:http").IncomingMessage} Req */
/** @typedef {import("node:http").ServerResponse} Res */

/** @param {Res} res @param {number} code @param {unknown} body */
function answer(res, code, body) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** The `project` of a JSON body, or "" when there is none. @param {string} text */
function projectOf(text) {
  try {
    const body = /** @type {{ project?: unknown } | null} */ (parseJSON(text));
    return typeof body?.project === "string" ? body.project : "";
  } catch {
    return "";
  }
}

/** A POST route of this project only (#168): body `{ project }`, 409 when it is not this server's
 * project (a port can be reused by another one), else `act()` runs and its value is the answer.
 * The Host/Origin guard runs before it (request-handler.js).
 * @param {string} projectDir @param {() => unknown} act @returns {(req: Req, res: Res) => void} */
function projectPost(projectDir, act) {
  return (req, res) => {
    /** @type {Buffer[]} */
    const chunks = [];
    req.on("data", (/** @type {Buffer} */ c) => {
      chunks.push(c);
    });
    req.on("end", () => {
      const project = projectOf(Buffer.concat(chunks).toString("utf8"));
      if (!project || path.resolve(project) !== path.resolve(projectDir)) {
        answer(res, 409, { error: "not this project", project: projectDir });
        return;
      }
      answer(res, 200, act());
    });
  };
}

/** @typedef {{ projectDir: string, running: () => number, changed: () => void, now?: () => string }} PostDeps */
const isoNow = () => new Date().toISOString();

/** `POST /api/pause` (#168): the hub's go idle, the same pause as the owner's typed "pause";
 * answers `{ paused: true, running }`. `changed` tells the status stream.
 * @param {PostDeps} deps @returns {(req: Req, res: Res) => void} */
export const makePausePost = ({ projectDir, running, changed, now = isoNow }) =>
  projectPost(projectDir, () => {
    setPause(projectDir, now());
    changed();
    return { paused: true, running: running() };
  });

/** `POST /api/continue` (#168): the hub's continue, continueProject for every live session;
 * answers `{ paused: false, running, note }` (`note`: the continue note's id, null with no pause).
 * @param {PostDeps & { sessions: () => ContinueTarget[], release: () => unknown }} deps
 * @returns {(req: Req, res: Res) => void} */
export const makeContinuePost = ({
  projectDir,
  running,
  changed,
  sessions,
  release,
  now = isoNow,
}) =>
  projectPost(projectDir, () => {
    const { note } = continueProject({ projectDir, now: now(), sessions: sessions(), release });
    changed();
    return { paused: false, running: running(), note };
  });
