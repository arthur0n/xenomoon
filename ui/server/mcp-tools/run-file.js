// Parks a tool run's full text under the bound project's .xenomoon/<folder>/ so the tool can
// return a short receipt that points at the file instead of carrying the text.

import { lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PROJECT_DIR } from "../core/config.js";

/** How many names `writeRunFile` tries (the plain one, then `-2` … `-N`) before it throws. */
const MAX_TRIES = 20;

/** A segment that cannot leave .xenomoon/: no separator of either platform, no "..".
 * @param {string} label @param {string} value */
function assertSegment(label, value) {
  if (!value || value.includes("/") || value.includes("\\") || value.includes(".."))
    throw new Error(`run-file: ${label} "${value}" must not contain a path separator or ".."`);
}

/** The deepest path from `dir` upward that exists (a symlink counts, dangling or not).
 * @param {string} dir */
function deepestExisting(dir) {
  let p = dir;
  while (!lstatSync(p, { throwIfNoEntry: false }) && path.dirname(p) !== p) p = path.dirname(p);
  return p;
}

/** Throw, before anything is created, when the deepest existing ancestor of `dir` resolves
 * outside the canonical project directory (a symlinked .xenomoon or folder leading elsewhere).
 * @param {string} dir @param {string} projectDir */
function assertContained(dir, projectDir) {
  const rel = path.relative(realpathSync(projectDir), realpathSync(deepestExisting(dir)));
  if (rel.startsWith("..") || path.isAbsolute(rel))
    throw new Error(`run-file: ${dir} resolves outside the project ${projectDir}`);
}

/** Write `text` (newline-terminated) to `<projectDir>/.xenomoon/<folder>/<timestamp>-<name>.md`,
 * creating the folder; never overwrites: an existing name gets `-2`, `-3`, … before `.md`.
 * Returns the path written. Throws on a bad segment, a folder outside the project, a failed
 * write, or when every tried name exists.
 * @param {string} folder @param {string} name @param {string} text
 * @param {string} [projectDir] @param {() => Date} [now] @returns {string} */
export function writeRunFile(folder, name, text, projectDir = PROJECT_DIR, now = () => new Date()) {
  assertSegment("folder", folder);
  assertSegment("name", name);
  const dir = path.join(projectDir, ".xenomoon", folder);
  assertContained(dir, projectDir);
  mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `${now().toISOString().replace(/[:.]/g, "-")}-${name}`);
  const body = text.endsWith("\n") ? text : `${text}\n`;
  for (let i = 1; i <= MAX_TRIES; i++) {
    const file = i === 1 ? `${base}.md` : `${base}-${i}.md`;
    try {
      writeFileSync(file, body, { encoding: "utf8", flag: "wx" });
      return file;
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== "EEXIST") throw e;
    }
  }
  throw new Error(`run-file: ${base}.md and ${MAX_TRIES - 1} suffixed names all exist`);
}
