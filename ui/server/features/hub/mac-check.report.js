// The Mac check's private report file (#255): before a new report replaces report.txt, the one
// before is kept as a dated copy beside it, so the text of a hole told in an earlier try is never
// lost when its part fails in a later one. The copy is named by the old report's own time; a kept
// copy is never overwritten (a name in use gets -2, -3, ...). When the old report cannot be read
// (any error but "no such file") or its copy cannot be written, report.txt is left as it is.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** The file name of the dated copy of a report: its first line's time, else `at`.
 * @param {string} old the old report @param {number} at @returns {string} */
export function datedName(old, at) {
  const m = /^Mac check, (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)/.exec(old);
  const stamp = m?.[1] ?? new Date(at).toISOString();
  return `report-${stamp.replaceAll(":", "-")}.txt`;
}

/** `name` in `dir`, with -2, -3, ... before ".txt" while that file exists.
 * @param {string} dir @param {string} name @returns {string} */
export function freeName(dir, name) {
  let free = name;
  for (let n = 2; existsSync(path.join(dir, free)); n += 1)
    free = name.replace(/\.txt$/, `-${n}.txt`);
  return free;
}

/** The old report's text: "" when there is none, null when it exists and cannot be read.
 * @param {string} file @returns {string | null} */
function readOld(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === "ENOENT" ? "" : null;
  }
}

/** Write report.txt in `dir` with `save` (mac-check.js saveFile), the old one first kept as its
 * dated copy. False when the old one could not be read or kept (report.txt is then left as it
 * is), or the new one could not be written.
 * @param {string} dir @param {string} text @param {number} at
 * @param {(dir: string, name: string, text: string) => boolean} save @returns {boolean} */
export function saveReport(dir, text, at, save) {
  const old = readOld(path.join(dir, "report.txt"));
  if (old === null) return false;
  const kept = old && readOld(path.join(dir, datedName(old, at))) === old; // keepDated made it (#326)
  if (old && !kept && !save(dir, freeName(dir, datedName(old, at)), old)) return false;
  return save(dir, "report.txt", text);
}

/** This report's own dated copy, made now (#326 F3: before its weekly card), with `save`; its file
 * name, or null when it could not be written. A copy with the same text is not written twice.
 * @param {string} dir @param {string} text @param {number} at
 * @param {(dir: string, name: string, text: string) => boolean} save @returns {string | null} */
export function keepDated(dir, text, at, save) {
  const name = datedName(text, at);
  if (readOld(path.join(dir, name)) === text) return name;
  const free = freeName(dir, name);
  return save(dir, free, text) ? free : null;
}
