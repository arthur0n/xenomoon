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

/** The state files' names, lowercase: the ones a protected `.xenomoon` folder holds (pause.json:
 * the owner's pause, #159, written only by the tasks tool's ops "pause" / "continue";
 * spawn-marks.json: each spawn's foreground/background mark, #214, written only by
 * ui/server/core/session-stream-tracker.js). */
export const STATE_NAMES = /** @type {const} */ ([
  "tasks.json",
  "settings.json",
  "pause.json",
  "spawn-marks.json",
]);
/** @typedef {typeof STATE_NAMES[number]} StateName */

/** The state file under one of `roots` whose `.xenomoon` folder lies at or below it.
 * @param {string} target resolved @param {string[]} roots resolved
 * @returns {StateName | null} */
function stateFileUnder(target, roots) {
  if (!roots.some((r) => target.startsWith(r + path.sep))) return null;
  if (path.basename(path.dirname(target)).toLowerCase() !== ".xenomoon") return null;
  const name = path.basename(target).toLowerCase();
  return STATE_NAMES.find((n) => n === name) ?? null;
}

/** The state file of a root whose existing file resolves (through a symlink) to `target`: a
 * `.xenomoon/tasks.json` linked to `../board-data.json` makes that file the board.
 * @param {string} target resolved @param {string[]} roots
 * @returns {StateName | null} */
function stateFileLinkedTo(target, roots) {
  for (const root of roots)
    for (const name of STATE_NAMES) {
      const real = realPathOr(path.join(root, ".xenomoon", name), () => "", realpathSync.native);
      if (real && real === target) return name;
    }
  return null;
}

/**
 * Which framework-owned state file `filePath` names, or null: a STATE_NAMES file (`tasks.json`, `settings.json`, `pause.json`, `spawn-marks.json`) of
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
          : "The way of working (`waysOfWorking`) is recorded by the owner's answers to the setup " +
            "questions; every other setting changes through the onboarding / approval-policy flow.";
  return (
    `Direct edits of .xenomoon/${name} are refused for every agent: only the framework's own ` +
    `tools write it. ${instead}`
  );
}
