/**
 * The evidence folder of an issue (issue #114): long material (command output, evidence, the
 * full result of a review) is not written on the issue. It is copied to one file in
 * `<project>/.xenomoon/evidence/<owner>__<repo>/<issue>/` (git-ignored: `.xenomoon/` is always ignored, see
 * requiredIgnores in ui/server/core/project-side.js), and the issue carries the path and a
 * short conclusion. The folder is removed when a Proof is recorded for the issue.
 *
 * Never reads out, prints or logs the content of a file: it only copies the bytes.
 * Removal deletes exact paths only (unlinkSync / rmdirSync), never a recursive remove, and
 * only regular files directly inside the issue's own folder.
 */
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { RECORD_KINDS } from "../../lib/issue-texts.js";
import { repoFolder, repoFolderError } from "../../lib/issue-kinds.gate.js";

/** The largest file the folder accepts, in bytes. */
export const MAX_EVIDENCE_BYTES = 1024 * 1024;
/** How many leading bytes are checked for a NUL byte (a file with one is not text). */
const TEXT_PROBE_BYTES = 8 * 1024;

/** @param {unknown} issue @returns {number} */
function issueNumber(issue) {
  const s = typeof issue === "number" ? String(issue) : issue;
  if (typeof s !== "string" || !/^[1-9]\d*$/.test(s) || !Number.isSafeInteger(Number(s)))
    throw new Error(
      `evidence: "${String(issue)}" is not an issue number. Pass the issue's positive whole number, like 114.`,
    );
  return Number(s);
}

/** The folder name of a repository (`repoFolder`), else a throw. @param {unknown} repo */
function folderOf(repo) {
  const f = repoFolder(repo);
  if (!f) throw new Error(repoFolderError(repo));
  return f;
}

/** The absolute folder of one issue's evidence, keyed by repository AND issue:
 * `.xenomoon/evidence/<owner>__<repo>/<issue>`. Throws when `repo` is not owner/name of the
 * characters [A-Za-z0-9._-] or `issue` is not a positive whole number (number, or digits with
 * no leading zero), so no path can leave the folder.
 * @param {string} projectDir @param {string} repo @param {number|string} issue @returns {string} */
export function evidenceDir(projectDir, repo, issue) {
  const parts = [folderOf(repo), String(issueNumber(issue))];
  return path.join(path.resolve(projectDir), ".xenomoon", "evidence", ...parts);
}

/** The folder as it must be once every link is resolved: inside the project's real path.
 * @param {string} projectDir @param {string} repo @param {number|string} issue @returns {string} */
const expectedRealDir = (projectDir, repo, issue) =>
  path.join(
    realpathSync(projectDir),
    ".xenomoon",
    "evidence",
    folderOf(repo),
    String(issueNumber(issue)),
  );

/** The real path `dir` will have once created: the real path of its deepest EXISTING ancestor
 * (a link counts as existing), then the missing rest; null when that ancestor cannot be resolved
 * (a dangling link). Creates nothing. @param {string} dir @returns {string | null} */
function realTarget(dir) {
  /** @type {string[]} */
  const rest = [];
  let up = dir;
  for (;;) {
    try {
      lstatSync(up);
      break;
    } catch {
      const parent = path.dirname(up);
      if (parent === up) return null;
      rest.unshift(path.basename(up));
      up = parent;
    }
  }
  try {
    return path.join(realpathSync(up), ...rest);
  } catch {
    return null;
  }
}

/** `YYYY-MM-DDTHH-MM-SSZ`: UTC, second precision, no `:` (safe in a file name).
 * @param {Date} now @returns {string} */
const stamp = (now) =>
  now
    .toISOString()
    .replace(/\.\d+Z$/, "Z")
    .replace(/:/g, "-");

/** @param {string} projectDir @returns {string|null} an error, or null when it is a folder */
function projectError(projectDir) {
  try {
    if (typeof projectDir === "string" && projectDir && statSync(projectDir).isDirectory())
      return null;
  } catch {
    /* falls through to the error */
  }
  return `evidence: the project folder "${String(projectDir)}" does not exist. Pass the project's own folder (the one that holds .xenomoon/).`;
}

/** @param {unknown} kind @returns {string|null} */
const kindError = (kind) =>
  RECORD_KINDS.includes(/** @type {any} */ (kind))
    ? null
    : `evidence: "${String(kind)}" is not a record kind. Use one of ${RECORD_KINDS.join(", ")}.`;

/** Checks the source without following a link. @param {unknown} file @returns {string|null} */
function sourceError(file) {
  if (typeof file !== "string" || !file)
    return "evidence: no file given. Pass the path of the text file to save.";
  let st;
  try {
    st = lstatSync(file);
  } catch {
    return `evidence: the file "${file}" does not exist. Write the output to a file first, then pass its path.`;
  }
  if (st.isSymbolicLink())
    return `evidence: "${file}" is a symbolic link, and links are refused. Pass the real file it points at.`;
  if (!st.isFile())
    return `evidence: "${file}" is not a regular file. Pass one text file, not a folder or a device.`;
  if (st.size > MAX_EVIDENCE_BYTES)
    return `evidence: "${file}" is ${st.size} bytes, over the 1 MB limit. Keep only the part that proves the point, then save that.`;
  return null;
}

/** Reads the source through one descriptor opened without following links (no swap between the
 * check and the read). @param {string} file @returns {{ bytes: Buffer } | { error: string }} */
function readSource(file) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return {
      error: `evidence: "${file}" could not be opened (a link, or no read access). Pass a regular text file you can read.`,
    };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > MAX_EVIDENCE_BYTES)
      return {
        error: `evidence: "${file}" changed while it was being saved. Save it again once it is a regular file of at most 1 MB.`,
      };
    const bytes = Buffer.alloc(st.size);
    let got = 0;
    while (got < st.size) {
      const n = readSync(fd, bytes, got, st.size - got, got);
      if (n === 0) break;
      got += n;
    }
    return { bytes: bytes.subarray(0, got) };
  } finally {
    closeSync(fd);
  }
}

/** @typedef {(file: string, bytes: Buffer, opts: { flag: string }) => void} WriteFileFn */

/** Writes `bytes` under the first free name `<time>-<kind>[-N].txt` (never overwrites). Any
 * error but "exists" removes the file this call created (the `wx` flag means it was not there
 * before) and is returned, never thrown.
 * @param {string} dir @param {string} base @param {Buffer} bytes @param {WriteFileFn} writeFile
 * @returns {{ target: string } | { error: string }} */
function writeFree(dir, base, bytes, writeFile) {
  for (let n = 1; ; n++) {
    const target = path.join(dir, n === 1 ? `${base}.txt` : `${base}-${n}.txt`);
    try {
      writeFile(target, bytes, { flag: "wx" });
      return { target };
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code === "EEXIST") continue;
      try {
        unlinkSync(target);
      } catch {
        /* never created */
      }
      return {
        error: `evidence: ${target} could not be written (${/** @type {Error} */ (e).message}). Free disk space or make ${dir} writable, then save again.`,
      };
    }
  }
}

/** Removes the folders of `made` (deepest first, created by this call) that are empty:
 * `rmdirSync` on each exact path, never recursive; one already gone is skipped, the first that
 * cannot go stops it (it and its parents stay). @param {string[]} made */
function dropDirs(made) {
  for (const d of made) {
    try {
      rmdirSync(d);
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== "ENOENT") return;
    }
  }
}

/**
 * Copies one text file into the issue's evidence folder. Returns the path RELATIVE to the
 * project, with forward slashes (what goes on the issue), and `created`: the folders this call
 * created, relative the same way, deepest first (for a rollback); or `{ error }` with nothing
 * written. Never throws for a file-system error: a failed folder or write removes the partial
 * file and the empty folders this call created, then returns `{ error }`. `writeFile`: the
 * writer of the destination (a seam of the tests; `writeFileSync` by default).
 * @param {{ projectDir: string, repo: string, issue: number|string, kind: string, file: string,
 *   now?: Date, writeFile?: WriteFileFn }} args
 * @returns {{ path: string, created: string[] } | { error: string }}
 */
export function saveEvidence(args) {
  /** @type {string[]} */
  const made = [];
  try {
    return saveIn(args, made);
  } catch (e) {
    dropDirs(made);
    return {
      error: `evidence: the file could not be saved (${/** @type {Error} */ (e).message}). Make .xenomoon/ writable and free disk space, then save again.`,
    };
  }
}

/** The save of `saveEvidence`; `made` gets the folders it is about to create, deepest first.
 * @param {Parameters<typeof saveEvidence>[0]} args @param {string[]} made
 * @returns {{ path: string, created: string[] } | { error: string }} */
function saveIn(args, made) {
  const { projectDir, repo, issue, kind, file, now = new Date(), writeFile = writeFileSync } = args;
  const early = projectError(projectDir) ?? kindError(kind) ?? sourceError(file);
  if (early) return { error: early };
  let dir;
  try {
    dir = evidenceDir(projectDir, repo, issue);
  } catch (e) {
    return { error: /** @type {Error} */ (e).message };
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime()))
    return { error: "evidence: `now` is not a valid date. Pass a Date, or leave it out." };
  const read = readSource(file);
  if ("error" in read) return read;
  if (read.bytes.subarray(0, TEXT_PROBE_BYTES).includes(0))
    return {
      error: `evidence: "${file}" is not text (it holds a NUL byte). Save the text output only, not a binary file.`,
    };
  const outside = {
    error: `evidence: ${dir} resolves outside the project (a link in .xenomoon/). Remove the link, then save again.`,
  };
  const expected = expectedRealDir(projectDir, repo, issue);
  if (realTarget(dir) !== expected) return outside;
  made.push(...missingDirs(dir));
  const created = made.map((d) => relOf(projectDir, d));
  try {
    mkdirSync(dir, { recursive: true });
  } catch (e) {
    dropDirs(made);
    return {
      error: `evidence: ${dir} could not be created (${/** @type {Error} */ (e).message}). Make .xenomoon/ writable, then save again.`,
    };
  }
  if (realpathSync(dir) !== expected) return outside;
  const w = writeFree(dir, `${stamp(now)}-${kind}`, read.bytes, writeFile);
  if ("error" in w) {
    dropDirs(made);
    return w;
  }
  return { path: relOf(projectDir, w.target), created };
}

/** A path relative to the project, with forward slashes. @param {string} projectDir @param {string} p */
const relOf = (projectDir, p) =>
  path.relative(path.resolve(projectDir), p).split(path.sep).join("/");

/** The folders of `dir` (itself and its parents) that do not exist yet, deepest first: what
 * `mkdirSync(dir, { recursive: true })` will create. @param {string} dir @returns {string[]} */
function missingDirs(dir) {
  /** @type {string[]} */
  const missing = [];
  for (let d = dir; ; d = path.dirname(d)) {
    try {
      lstatSync(d);
      return missing;
    } catch {
      if (path.dirname(d) === d) return missing;
      missing.push(d);
    }
  }
}

/** @param {string} dir @param {string} name @returns {string} */
const strayError = (dir, name) =>
  `evidence: ${path.join(dir, name)} is not a regular file, so nothing was removed. Move it out by hand, then record the Proof again.`;

/**
 * Removes the files of an issue's evidence folder and the folder itself: only regular files
 * directly inside it, each checked against the folder's real path before it is unlinked. A
 * missing folder is `{ removed: 0 }`. A sub-folder or a link inside stops it before anything
 * is removed: the folder stays and `error` names what was found. Never throws for a file-system
 * error (a read-only folder): it returns `{ removed, error }`.
 * @param {string} projectDir @param {string} repo @param {number|string} issue
 * @returns {{ removed: number, error?: string }}
 */
export function removeEvidence(projectDir, repo, issue) {
  const done = { removed: 0 };
  try {
    return removeIn(projectDir, repo, issue, done);
  } catch (e) {
    return {
      removed: done.removed,
      error: `evidence: the folder of issue ${String(issue)} could not be removed (${/** @type {Error} */ (e).message}). Make it writable (chmod u+w), then remove it by hand or record the Proof again.`,
    };
  }
}

/** The removal of `removeEvidence`; `done.removed` counts the files as they go.
 * @param {string} projectDir @param {string} repo @param {number|string} issue
 * @param {{ removed: number }} done @returns {{ removed: number, error?: string }} */
function removeIn(projectDir, repo, issue, done) {
  let dir;
  try {
    dir = evidenceDir(projectDir, repo, issue);
  } catch (e) {
    return { removed: 0, error: /** @type {Error} */ (e).message };
  }
  let st;
  try {
    st = lstatSync(dir);
  } catch {
    return { removed: 0 };
  }
  const realDir = expectedRealDir(projectDir, repo, issue);
  if (!st.isDirectory() || realpathSync(dir) !== realDir)
    return { removed: 0, error: strayError(path.dirname(dir), path.basename(dir)) };
  const entries = readdirSync(realDir, { withFileTypes: true });
  const stray = entries.find((e) => !e.isFile());
  if (stray) return { removed: 0, error: strayError(realDir, stray.name) };
  for (const e of entries) {
    const p = path.join(realDir, e.name);
    if (path.dirname(realpathSync(p)) !== realDir || !lstatSync(p).isFile())
      return { removed: done.removed, error: strayError(realDir, e.name) };
    unlinkSync(p);
    done.removed++;
  }
  try {
    rmdirSync(realDir);
  } catch {
    return {
      removed: done.removed,
      error: `evidence: ${realDir} was not empty after the files were removed (something was added meanwhile). Look in it, then record the Proof again.`,
    };
  }
  return { removed: done.removed };
}
