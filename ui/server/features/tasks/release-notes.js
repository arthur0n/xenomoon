// What changed in the framework since the project last saw it (#183): the commit titles from the
// project's last seen framework commit to HEAD, added under the first turn after an install. The
// seen commit is `<project>/.xenomoon/framework-seen.json` `{ commit }`, beside pause.json. HEAD is
// saved as seen only by markNotesSeen, which a caller runs once a turn with the notes is sent. With
// no seen file, or a seen commit git cannot read (a shallow reinstall), the list starts at
// ORIG_HEAD (set by the update's pull), else at HEAD; when that gives no notes, HEAD is saved at
// once so later lists resume.
// Not core/config.js for the framework folder: pause.js loads in a hook process (flow-task.js).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isPaused, pausePath } from "./pause.js";

/** The framework folder this file is in (ui/server/features/tasks → the root). */
export const FRAMEWORK_HOME = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
);

/** The most titles listed; the rest is one line `and N more`. */
const MAX_TITLES = 30;

/** @param {string} projectDir @returns {string} */
export const seenPath = (projectDir) =>
  path.join(path.dirname(pausePath(projectDir)), "framework-seen.json");

/** One git call in `dir`, its trimmed output; throws when git fails.
 * @param {string} dir @param {string[]} args @returns {string} */
const git = (dir, args) =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 10_000,
  }).trim();

/** The commit `rev` names, or null when git cannot read it. @param {string} dir @param {string} rev */
function commitOf(dir, rev) {
  try {
    git(dir, ["cat-file", "-e", `${rev}^{commit}`]);
    return git(dir, ["rev-parse", `${rev}^{commit}`]);
  } catch {
    return null;
  }
}

/** The saved seen commit, or null. @param {string} projectDir @returns {string | null} */
function readSeen(projectDir) {
  const file = seenPath(projectDir);
  if (!existsSync(file)) return null;
  try {
    const raw = /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
    const data = /** @type {{ commit?: unknown } | null} */ (raw);
    return typeof data?.commit === "string" && data.commit ? data.commit : null;
  } catch {
    return null;
  }
}

/** @param {string} projectDir @param {string} commit */
function writeSeen(projectDir, commit) {
  const file = seenPath(projectDir);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ commit }, null, 2)}\n`);
}

/** The notes text of `titles` (newest first): at most MAX_TITLES lines, then `and N more`.
 * @param {string[]} titles @returns {string} */
function notesText(titles) {
  const shown = titles.slice(0, MAX_TITLES).map((t) => `- ${t}`);
  const more = titles.length - shown.length;
  return [
    "[Framework update] The framework changed since this project last saw it. Its new commits, newest first:",
    ...shown,
    ...(more > 0 ? [`and ${more} more`] : []),
  ].join("\n");
}

/** The commit titles from the project's last seen framework commit to HEAD, or null when there is
 * nothing new, the project is paused, or git fails. It saves HEAD as seen only when it had no
 * readable seen commit and gives no notes (see the file head). @param {string} projectDir
 * @param {string} [frameworkDir] @returns {string | null} */
export function releaseNotes(projectDir, frameworkDir = FRAMEWORK_HOME) {
  if (isPaused(projectDir)) return null;
  try {
    const head = git(frameworkDir, ["rev-parse", "HEAD"]);
    const saved = readSeen(projectDir);
    const known = saved ? commitOf(frameworkDir, saved) : null;
    const from = known ?? commitOf(frameworkDir, "ORIG_HEAD") ?? head;
    const log = from === head ? "" : git(frameworkDir, ["log", "--format=%s", `${from}..${head}`]);
    const titles = log.split("\n").filter((t) => t !== "");
    if (titles.length) return notesText(titles);
    if (!known) writeSeen(projectDir, head);
    return null;
  } catch {
    return null;
  }
}

/** Save the framework's HEAD as seen: a caller runs it once a turn with the notes is sent, so the
 * next releaseNotes gives nothing until a new commit. A git or write failure is ignored.
 * @param {string} projectDir @param {string} [frameworkDir] */
export function markNotesSeen(projectDir, frameworkDir = FRAMEWORK_HOME) {
  try {
    writeSeen(projectDir, git(frameworkDir, ["rev-parse", "HEAD"]));
  } catch {
    // the next turn shows the notes again
  }
}
