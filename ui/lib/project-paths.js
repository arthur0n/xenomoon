// Project-side paths the framework writes inside the bound project. This module is
// the one place each such path is joined, so server code and later readers (token
// history) agree on it without repeating the segments.
import { realpathSync } from "node:fs";
import path from "node:path";

/** The edit tools: the one list the permission layer (config.js re-exports it), the state-file
 * hook (plugin/hooks/consequential-gate.mjs) and its hooks.json matcher test read. */
export const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/**
 * The project's log dir: `<project>/.xenomoon/logs`. Joined, never resolved.
 * @param {string} projectDir
 * @returns {string}
 */
export function projectLogDir(projectDir) {
  return path.join(projectDir, ".xenomoon", "logs");
}

/**
 * The project's settings file: `<project>/.xenomoon/settings.json`. Joined, never resolved.
 * @param {string} projectDir
 * @returns {string}
 */
export function projectSettingsFile(projectDir) {
  return path.join(projectDir, ".xenomoon", "settings.json");
}

/**
 * The project's task board file: `<project>/.xenomoon/tasks.json`. Joined, never resolved.
 * @param {string} projectDir
 * @returns {string}
 */
export function projectTasksFile(projectDir) {
  return path.join(projectDir, ".xenomoon", "tasks.json");
}

/**
 * The project's owner-rules file: `<project>/.xenomoon/owner-rules.json`. Joined, never resolved.
 * @param {string} projectDir
 * @returns {string}
 */
export function projectOwnerRulesFile(projectDir) {
  return path.join(projectDir, ".xenomoon", "owner-rules.json");
}

/**
 * The project's owner-requests file (#319): `<project>/.xenomoon/owner-requests.json`. Joined, never resolved.
 * @param {string} projectDir
 * @returns {string}
 */
export function projectOwnerRequestsFile(projectDir) {
  return path.join(projectDir, ".xenomoon", "owner-requests.json");
}

/**
 * The project's session-names file (#313): `<project>/.xenomoon/session-names.json`. Joined, never resolved.
 * @param {string} projectDir
 * @returns {string}
 */
export function projectSessionNamesFile(projectDir) {
  return path.join(projectDir, ".xenomoon", "session-names.json");
}

/**
 * The project's own-folder changes file (#334): `<project>/.xenomoon/own-folder-changes.json`.
 * Joined, never resolved.
 * @param {string} projectDir
 * @returns {string}
 */
export function projectOwnFolderChangesFile(projectDir) {
  return path.join(projectDir, ".xenomoon", "own-folder-changes.json");
}

/** The one symlink resolver of ui/lib: the real path of `p` (a relative `p` resolves against
 * process.cwd()), or `orElse(p)` when it cannot be resolved (missing, unreadable). Callers pick the
 * fallback: `(x) => x` keeps `p`, `path.resolve` makes it absolute, `path.normalize` only tidies it.
 * `resolve` defaults to the JS resolver, which keeps the typed case of each name.
 * @param {string} p @param {(p: string) => string} orElse
 * @param {(p: string) => string} [resolve] @returns {string} */
export function realPathOr(p, orElse, resolve = realpathSync) {
  try {
    return resolve(p);
  } catch {
    return orElse(p);
  }
}

/** `p` with symlinks resolved as far as the disk allows: the real path of its nearest existing
 * ancestor, plus the part that does not exist yet. Absolute `p` only. The native realpath(3) also
 * returns the on-disk case on a case-insensitive disk (macOS); the JS one does not (Node docs,
 * doc/api/fs.md:4600 "No case conversion is performed on case-insensitive file systems").
 * `realpath` defaults to the native one; a test passes its own.
 * @param {string} p @param {(p: string) => string} [realpath] @returns {string} */
export function realAsFarAsExists(p, realpath = realpathSync.native) {
  let head = p;
  let tail = "";
  for (;;) {
    const got = realPathOr(head, () => "", realpath);
    if (got) return path.join(got, tail);
    const up = path.dirname(head);
    if (up === head) return p;
    tail = path.join(path.basename(head), tail);
    head = up;
  }
}

/**
 * The project's chat folder: `<project>/.xenomoon/chat`, one saved chat per SDK session (#176).
 * Joined, never resolved.
 * @param {string} projectDir
 * @returns {string}
 */
export function projectChatDir(projectDir) {
  return path.join(projectDir, ".xenomoon", "chat");
}

/** The state files' names, lowercase: the ones a protected `.xenomoon` folder holds (pause.json:
 * the owner's pause, #159, written only by the tasks tool's ops "pause" / "continue";
 * spawn-marks.json: each spawn's foreground/background mark, #214, written only by
 * ui/server/core/session-stream-tracker.js; owner-rules.json: the owner's switches per session,
 * #222, written only by ui/server/core/owner-rules.js; owner-requests.json: the owner's typed
 * requests that say bug or outage, #319, written only by ui/server/core/owner-requests.js;
 * session-names.json: the recent sessions' names, #313, written only by
 * ui/server/features/transcripts/session-names.js). A name ending in `/` is a state folder:
 * the folder itself and every path below it are protected (chat/: each session's saved chat, #176, written only by
 * ui/server/core/chat-store.js). */
export const STATE_NAMES = /** @type {const} */ ([
  "tasks.json",
  "settings.json",
  "pause.json",
  "spawn-marks.json",
  "owner-rules.json",
  "owner-requests.json",
  "session-names.json",
  "own-folder-changes.json",
  "chat/",
]);
/** @typedef {typeof STATE_NAMES[number]} StateName */

/** The state file under one of `roots` whose `.xenomoon` folder lies at or below it: a STATE_NAMES
 * file in a `.xenomoon` folder, or a state folder of one or any path below it.
 * @param {string} target resolved @param {string[]} roots resolved
 * @returns {StateName | null} */
function stateFileUnder(target, roots) {
  const under = (/** @type {string} */ p) => roots.some((r) => p.startsWith(r + path.sep));
  if (!under(target)) return null;
  const inXenomoon = (/** @type {string} */ p) => path.basename(p).toLowerCase() === ".xenomoon";
  // a state folder protects itself and every path below it, at any depth
  for (let p = target; under(p); p = path.dirname(p)) {
    const folder = `${path.basename(p).toLowerCase()}/`;
    if (inXenomoon(path.dirname(p)) && STATE_NAMES.some((n) => n === folder))
      return /** @type {StateName} */ (folder);
  }
  const name = inXenomoon(path.dirname(target)) ? path.basename(target).toLowerCase() : "";
  return STATE_NAMES.find((n) => n === name) ?? null;
}

/** The state file of a root whose existing file resolves (through a symlink) to `target`: a
 * `.xenomoon/tasks.json` linked to `../board-data.json` makes that file the board; a state folder
 * linked elsewhere makes that folder and every path below it protected.
 * @param {string} target resolved @param {string[]} roots
 * @returns {StateName | null} */
function stateFileLinkedTo(target, roots) {
  for (const root of roots)
    for (const name of STATE_NAMES) {
      const real = realPathOr(path.join(root, ".xenomoon", name), () => "", realpathSync.native);
      if (!real) continue;
      if (real === target || (name.endsWith("/") && target.startsWith(real + path.sep)))
        return name;
    }
  return null;
}

/**
 * Which framework-owned state file `filePath` names, or null: a STATE_NAMES file (`tasks.json`, `settings.json`, `pause.json`, `spawn-marks.json`,
 * `owner-rules.json`, `owner-requests.json`, `session-names.json`, any file of `chat/`) of
 * a `.xenomoon` folder anywhere in the project tree (`<projectDir>` or any descendant, e.g. a
 * workspace child's `app/.xenomoon/tasks.json`) or in `boardDir`'s tree (the owner board's folder,
 * `ownerBoardDir(projectDir)` in ui/lib/workspace.js: the workspace root for a child-bound
 * session), created or not; or the file one of those roots' existing state files resolves to
 * (a symlinked tasks.json). Only framework tools (server code) write those, so a direct edit by
 * any agent is refused. Relative paths resolve against `base`; `..` and symlinks are resolved.
 * The names and `.xenomoon` match in any case on every platform: a case-insensitive disk (macOS) maps
 * `.XENOMOON/Tasks.json` onto the real file.
 * @param {unknown} filePath @param {string} projectDir @param {string} [base]
 * @param {string} [boardDir] @returns {StateName | null}
 */
export function protectedStateFile(filePath, projectDir, base = projectDir, boardDir = projectDir) {
  if (typeof filePath !== "string" || !filePath || filePath.includes("\0") || !projectDir)
    return null;
  const target = realAsFarAsExists(path.resolve(base, filePath));
  const roots = [...new Set([projectDir, boardDir || projectDir])].map((d) =>
    realAsFarAsExists(path.resolve(d)),
  );
  return stateFileUnder(target, roots) ?? stateFileLinkedTo(target, roots);
}

/** The file tools that read: the state files in READ_PROTECTED_NAMES are refused to them (#222). */
export const READ_TOOLS = new Set(["Read", "Grep", "Glob", "NotebookRead"]);

/** The state files no agent may read (#222), a subset of STATE_NAMES. */
export const READ_PROTECTED_NAMES = /** @type {readonly StateName[]} */ (["owner-rules.json"]);

/** The refusal of a read of a READ_PROTECTED_NAMES file; neutral, it says nothing of its content. */
export const PROTECTED_READ_DENY =
  "This path is a framework state file under .xenomoon (or a .xenomoon folder that holds one): " +
  "it is not readable by agents. Read or search the project's own files instead.";

/** The path a READ_TOOLS call reads: a search's `path`, else the file; null when there is none.
 * @param {boolean} search Grep or Glob @param {unknown} input @returns {string | null} */
function readPath(search, input) {
  const i = /** @type {{ file_path?: unknown, notebook_path?: unknown, path?: unknown } | null} */ (
    input
  );
  const p = search ? i?.path : (i?.file_path ?? i?.notebook_path);
  return typeof p === "string" && p && !p.includes("\0") ? p : null;
}

/**
 * Whether `toolName` (a READ_TOOLS tool) with `input` can read a READ_PROTECTED_NAMES file of the
 * project tree or the owner board's tree: Read / NotebookRead of the file (any spelling, `..` and
 * symlinks resolved, as protectedStateFile), or a Grep / Glob whose `path` is the file or a
 * `.xenomoon` folder of those trees. A search of a folder above a `.xenomoon` folder (the project
 * root) is not refused, so normal searches of the project keep working.
 * @param {string} toolName @param {unknown} input @param {string} projectDir
 * @param {string} [base] @param {string} [boardDir] @returns {boolean}
 */
export function protectedReadRefused(
  toolName,
  input,
  projectDir,
  base = projectDir,
  boardDir = projectDir,
) {
  if (!READ_TOOLS.has(toolName) || !projectDir) return false;
  const search = toolName === "Grep" || toolName === "Glob";
  const p = readPath(search, input);
  if (!p) return false;
  const name = protectedStateFile(p, projectDir, base, boardDir);
  if (name) return READ_PROTECTED_NAMES.includes(name);
  if (!search) return false;
  return READ_PROTECTED_NAMES.some(
    (n) => protectedStateFile(path.join(p, n), projectDir, base, boardDir) === n,
  );
}

/** The refusal for a direct edit of a protected state file, naming what to use instead.
 * @param {StateName} name @returns {string} */
export function protectedStateDeny(name) {
  const instead =
    name === "tasks.json"
      ? "Change tasks through the board tools (mcp__ui__tasks), and ask the owner through mcp__ui__ask."
      : name === "pause.json"
        ? 'The pause is set and ended only by the owner\'s word, through the tasks tool\'s ops "pause" and "continue".'
        : name === "spawn-marks.json"
          ? "The server records each agent spawn's foreground or background mark there itself; no tool changes it."
          : name === "owner-rules.json"
            ? "Only the owner changes it, on his own page."
            : name === "owner-requests.json"
              ? "The server keeps the owner's typed requests there itself; no tool changes it."
              : name === "session-names.json"
                ? "The server names the recent sessions there itself; no tool changes it."
                : name === "own-folder-changes.json"
                  ? "The server lists the changes to the repo's own folder there itself; no tool changes it."
                  : name === "chat/"
                    ? "The server saves each session's chat there itself; no tool changes it."
                    : "The way of working (`waysOfWorking`) is recorded by the owner's answers to the setup " +
                      "questions. The paid commands (`policy.spendPatterns`) are saved by the owner's click on the ask tool's card, mcp__ui__ask kind \"spend\" with the commands. " +
                      "Every other setting is the owner's own edit by hand.";
  return (
    `Direct edits of .xenomoon/${name} are refused for every agent: only the framework's own ` +
    `tools write it. ${instead}`
  );
}
