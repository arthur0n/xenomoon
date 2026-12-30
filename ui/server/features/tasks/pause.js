// The owner's pause (#159 row 10). "pause" in the owner's words → the orchestrator calls the tasks
// tool op "pause", which writes `<project>/.xenomoon/pause.json`; only op "continue" (the owner's
// word) removes it, so it survives a restart. While it is there op "flow" starts and moves nothing
// (flow-task.holds.js); running agents finish their piece. Nothing here writes the board.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { projectTasksFile } from "../../../lib/project-paths.js";
import { parseJSON } from "../../../lib/json.js";
import { pauseWords } from "../../../lib/hub-rows.js";
import { cancelContinue, continueTurn, removeNote, writeNote } from "./continue-note.js";
import { markNotesSeen, releaseNotes } from "./release-notes.js";
import { hashKey } from "../../core/key-hash.js";

/** The pause file, beside the board in the project's `.xenomoon` (the folder projectTasksFile
 * joins). @param {string} projectDir @returns {string} */
export const pausePath = (projectDir) =>
  path.join(path.dirname(projectTasksFile(projectDir)), "pause.json");

/** The pause as read: `sessions` holds the SDK ids of the sessions live at the last go idle (#168),
 * empty when the file has none; `run` is the id of the server run that wrote that go idle (#312),
 * absent when none did; `keys` maps a saved id to the SHA-256 of that session's key (never the key),
 * absent when none was saved. @typedef {{ since: string, by: string, sessions: string[], run?: string, keys?: Record<string, string> }} Pause */

/** The id → key hash entries of a `keys` field whose values are strings; {} when none.
 * @param {unknown} map @returns {Record<string, string>} */
const hashMap = (map) =>
  map && typeof map === "object" && !Array.isArray(map)
    ? Object.fromEntries(Object.entries(map).filter(([, h]) => typeof h === "string" && h !== ""))
    : {};

/** The `keys` field to write or return: absent when it has no entry.
 * @param {Record<string, string>} keys */
const keysField = (keys) => (Object.keys(keys).length ? { keys } : {});

/** The string entries of a `sessions` field; [] when it is not an array. @param {unknown} list
 * @returns {string[]} */
const idList = (list) =>
  Array.isArray(list)
    ? /** @type {unknown[]} */ (list).filter(
        /** @returns {id is string} */ (id) => typeof id === "string" && id !== "",
      )
    : [];

/** The pause, or null when there is none. A file that cannot be read still pauses (fails closed),
 * with `since` "an unknown time". @param {string} projectDir @returns {Pause | null} */
export function readPause(projectDir) {
  const file = pausePath(projectDir);
  if (!existsSync(file)) return null;
  try {
    const raw = /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
    const data =
      /** @type {{ since?: unknown, by?: unknown, sessions?: unknown, run?: unknown, keys?: unknown }} */ (
        raw && typeof raw === "object" ? raw : {}
      );
    const since = typeof data.since === "string" && data.since ? data.since : "an unknown time";
    const by = typeof data.by === "string" ? data.by : "owner";
    const run = typeof data.run === "string" && data.run ? { run: data.run } : {};
    return { since, by, sessions: idList(data.sessions), ...run, ...keysField(hashMap(data.keys)) };
  } catch {
    return { since: "an unknown time", by: "owner", sessions: [] };
  }
}

/** @param {string} projectDir @returns {boolean} */
export const isPaused = (projectDir) => readPause(projectDir) !== null;

/** Pause the project. Idempotent: a readable pause keeps its first `since`. With `sessions` (the
 * hub's go idle, #168) the list is written on every call; without (a typed "pause") an existing
 * list is left as it is. It always deletes a continue note and drops the continue turns not yet
 * read (#168 F16: the newest pause wins). `run` (the go idle's server run, #312) and `keys` (the
 * saved sessions' key hashes) are written with the list.
 * @param {string} projectDir @param {string} now ISO @param {string[]} [sessions]
 * @param {string} [run] @param {Record<string, string>} [keys] @returns {Pause} */
export function setPause(projectDir, now, sessions, run, keys = {}) {
  cancelContinue(projectDir);
  const had = readPause(projectDir);
  const kept = had && had.since !== "an unknown time";
  if (kept && !sessions) return had;
  const pause = {
    since: kept ? had.since : now,
    by: kept ? had.by : "owner",
    sessions: sessions ?? [],
    ...(run ? { run } : {}),
    ...keysField(keys),
  };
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

/** The pause's two names (#168), pauseWords capitalised: "Pausing since <since>: N agent(s) still
 * running" while work runs, else "Idle since <since>, safe to install"; never "paused".
 * @param {number} running the work running besides the caller's turn @param {string} [since]
 * @returns {string} */
export const pauseState = (running, since) => {
  const words = pauseWords(running, since);
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The one line every board read carries while paused.
 * @param {string} since @param {number} running @returns {string} */
export const pauseNotice = (since, running) => `${pauseState(running, since)}. ${PAUSE_RULE}`;

/** A line that already names the pause: pauseState's or pauseRefusal's. */
const SAYS_PAUSE = /^(pausing|idle) since |pause is on since /im;

/** The pause line a tasks tool answer carries while paused, once: none after op "continue", and
 * none when a line of the answer (a pause refusal, op "pause") already says it.
 * @param {string} projectDir @param {string} op @param {Array<string | undefined>} lines
 * @param {number} [running] the work running besides the caller's turn @returns {string | undefined} */
export function pauseNoticeFor(projectDir, op, lines, running = 0) {
  const pause = op === "continue" ? null : readPause(projectDir);
  if (!pause || lines.some((line) => SAYS_PAUSE.test(line ?? ""))) return undefined;
  return pauseNotice(pause.since, running);
}

/** The refusal of `what` (e.g. `op "flow"`, the publish tool, an agent dispatch) under the pause.
 * One line, it opens with `<what> refused:`. Its callers do not know the running count, so it
 * names the pause without a state word (#168). @param {string} what @param {string} since
 * @returns {string} */
export const pauseRefusal = (what, since) =>
  `${what} refused: the owner's pause is on since ${since}, and only the owner's "continue" ends ` +
  `it. Do not park the issue, open a card or retry: finish the piece you are on and report.`;

/** Op "pause" of the tasks tool: no task is touched and no card is created. It is pauseState of
 * `running` (the work still running besides the caller's turn) and the pause's `since`.
 * @param {"pause"} _op @param {string} projectDir @param {string} now
 * @param {number} [running] @returns {string} the answer line */
export function pauseOp(_op, projectDir, now, running = 0) {
  const { since } = setPause(projectDir, now);
  return `${pauseState(running, since)}. ${PAUSE_RULE}`;
}

/** Start one saved session; `keyHash` is the hash of the key it had, when pause.json kept one.
 * @typedef {(id: string, keyHash?: string) => unknown} Resume */

/** A live session as continue reaches it (a LiveSession fits).
 * @typedef {{ key: string, id?: string | null, done?: boolean, inbox: { push: (m: import("./continue-note.js").SDKUserMessage) => void, readonly closed?: boolean } }} ContinueTarget */

/** The owner's continue (#168), one function for the hub's /api/continue and op "continue": with no
 * pause it releases the held retries and sends nothing. Else, in this order: write the continue
 * note (F19), end the pause (`clear`), release the 529 retries held under it, push the continue
 * turn to each live session but `caller` (op "continue" from inside a session: that session already
 * acts on it, so it counts as the reader and the note goes). When the pause is from another server
 * run than `run` (the server restarted under it, #312), `resume` starts each session the pause
 * listed that no live session has, also when a tab brought some back first; each reads the note at
 * its start. In the same server run a listed session that was stopped stays stopped.
 * The pushed continue turns carry the framework's release notes (#183; `frameworkDir` tests),
 * marked seen once pushed.
 * @param {{ projectDir: string, now: string, sessions: ContinueTarget[], release: () => unknown, caller?: string, clear?: (dir: string) => unknown, resume?: Resume, run?: string, frameworkDir?: string }} deps
 * @returns {{ ended: boolean, note: string | null, resumed: number }} */
export function continueProject({
  projectDir,
  now,
  sessions,
  release,
  caller,
  clear = clearPause,
  resume,
  run,
  frameworkDir,
}) {
  const pause = readPause(projectDir);
  if (!pause) {
    release();
    return { ended: false, note: null, resumed: 0 };
  }
  const { id } = writeNote(projectDir, now);
  clear(projectDir);
  release();
  const live = sessions.filter((s) => !s.done && !s.inbox.closed);
  const readers = live.filter((s) => s.key !== caller);
  const notes = readers.length ? releaseNotes(projectDir, frameworkDir) : null;
  for (const s of readers) s.inbox.push(continueTurn(projectDir, id, notes));
  if (notes) markNotesSeen(projectDir, frameworkDir);
  if (caller && live.some((s) => s.key === caller)) removeNote(projectDir, id);
  const restarted = Boolean(resume) && pause.run !== run;
  const liveIds = new Set(live.map((s) => s.id));
  const listed = new Set(restarted ? pause.sessions.filter((sid) => !liveIds.has(sid)) : []);
  let resumed = 0;
  for (const sid of listed) if (resumedOne(resume, sid, pause.keys?.[sid])) resumed++;
  return { ended: true, note: id, resumed };
}

/** One listed session started, with the hash of the key it had (#312); a start that throws is
 * skipped (the note waits for the next session) and does not stop the others.
 * @param {Resume | undefined} resume @param {string} id @param {string | undefined} keyHash
 * @returns {boolean} whether it started */
function resumedOne(resume, id, keyHash) {
  try {
    resume?.(id, keyHash);
    return true;
  } catch (err) {
    console.warn(`continue: session ${id} not resumed (${err instanceof Error ? err.message : String(err)})`); // prettier-ignore
    return false;
  }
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

/** A JSON body as an object, or {} when it is none. @param {string} text
 * @returns {Record<string, unknown>} */
function bodyOf(text) {
  try {
    const body = /** @type {unknown} */ (parseJSON(text));
    return body && typeof body === "object" ? /** @type {Record<string, unknown>} */ (body) : {};
  } catch {
    return {};
  }
}

/** A POST route of this project only (#168): body `{ project }`, 409 when it is not this server's
 * project (a port can be reused by another one), else `act(body)` runs and its value is the answer
 * (the weekly card's route reads the rest of the body, #326).
 * The Host/Origin guard runs before it (request-handler.js).
 * `statusOf` gives the answer's status from its value (default 200).
 * @param {string} projectDir @param {(body: Record<string, unknown>) => unknown} act
 * @param {(value: unknown) => number} [statusOf] @returns {(req: Req, res: Res) => void} */
export function projectPost(projectDir, act, statusOf = () => 200) {
  return (req, res) => {
    /** @type {Buffer[]} */
    const chunks = [];
    req.on("data", (/** @type {Buffer} */ c) => {
      chunks.push(c);
    });
    req.on("end", () => {
      const body = bodyOf(Buffer.concat(chunks).toString("utf8"));
      const project = typeof body.project === "string" ? body.project : "";
      if (!project || path.resolve(project) !== path.resolve(projectDir)) {
        answer(res, 409, { error: "not this project", project: projectDir });
        return;
      }
      const value = act(body);
      answer(res, statusOf(value), value);
    });
  };
}

/** `run`: the id of this server run (#312), written by go idle and compared by continue.
 * @typedef {{ projectDir: string, running: () => number, changed: () => void, now?: () => string, run?: string }} PostDeps */
const isoNow = () => new Date().toISOString();

/** `POST /api/pause` (#168): the hub's go idle, the same pause as the owner's typed "pause", plus
 * the SDK ids of the live `sessions` (those with no id yet left out), rewritten on every call so the
 * last go idle before a stop holds the final list; answers `{ paused: true, running }`. `changed`
 * tells the status stream. Beside each id it keeps the SHA-256 of that session's key (#312).
 * @param {PostDeps & { sessions: () => Array<{ id: string | null, key?: string }> }} deps
 * @returns {(req: Req, res: Res) => void} */
export const makePausePost = ({ projectDir, running, changed, sessions, run, now = isoNow }) =>
  projectPost(projectDir, () => {
    const live = sessions();
    const keys = Object.fromEntries(
      live.flatMap((s) => (s.id && s.key ? [[s.id, hashKey(s.key)]] : [])),
    );
    setPause(projectDir, now(), idList(live.map((s) => s.id)), run, keys);
    changed();
    return { paused: true, running: running() };
  });

/** `POST /api/continue` (#168): the hub's continue, continueProject for every live session, and
 * after a restart a `resume` of each listed session not live (#312); answers `{ paused: false,
 * running, note, resumed }` (`note`: the continue note's id, null with no pause; `resumed`:
 * sessions started).
 * @param {PostDeps & { sessions: () => ContinueTarget[], release: () => unknown, resume: Resume, run: string }} deps
 * @returns {(req: Req, res: Res) => void} */
export const makeContinuePost = ({
  projectDir,
  running,
  changed,
  sessions,
  release,
  resume,
  run,
  now = isoNow,
}) =>
  projectPost(projectDir, () => {
    const { note, resumed } = continueProject({
      projectDir,
      now: now(),
      sessions: sessions(),
      release,
      resume,
      run,
    });
    changed();
    return { paused: false, running: running(), note, resumed };
  });
