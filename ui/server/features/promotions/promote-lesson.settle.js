// A promoted lesson that has arrived in the domain pack leaves the project (#147): at each project
// start, the project's copy is removed (journaled, kind index rebuilt) once the pack holds the file
// with exactly the promoted pack text and the copy is still the promoted text. Derived from state only, so it can run any number of times.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { clientLibraryRoot, internalLibraryRoot } from "../library/project-library.js";
import { checkedWrite } from "../library/project-write.js";
import { reindex } from "../library/record-ops.js";
import { RecordRefusal, safeRemove } from "../library/safe-path.js";

/** @typedef {import("./promotions-store.js").LessonPromotion} LessonPromotion */
/** @typedef {{ removed: string[], kept: { file: string, why: string }[] }} Settled */

export const CHANGED_WHY =
  "changed after it was promoted: the pack has the promoted text; move what is new into the pack by a pull request or keep it as a project record";

export const PACK_DIFFERS_WHY =
  "the lesson in the pack differs from what was promoted: compare them and delete the project record by hand";

/** @param {string | Buffer} data */
const sha256Of = (data) => createHash("sha256").update(data).digest("hex");

/** Is the pack file a regular file whose text hashes to `packSha256`? null: no file there yet.
 * @param {string} packFile @param {string} packSha256 */
function packMatches(packFile, packSha256) {
  if (!existsSync(packFile)) return null;
  return lstatSync(packFile).isFile() && sha256Of(readFileSync(packFile)) === packSha256;
}

/** The library root (client or internal) holding `file`, else null. @param {string} projectDir @param {string} file */
function rootOf(projectDir, file) {
  return (
    [clientLibraryRoot(projectDir), internalLibraryRoot(projectDir)]
      .map((root) => path.resolve(root))
      .find((root) => file.startsWith(root + path.sep)) ?? null
  );
}

/** Remove one project copy, or the reason it stays; null: nothing to do (not arrived, already gone).
 * @param {string} projectDir @param {string} packLibraryDir @param {NonNullable<LessonPromotion["lesson"]>} lesson
 * @returns {{ removed: string } | { kept: { file: string, why: string } } | null} */
function settleOne(projectDir, packLibraryDir, lesson) {
  const file = path.resolve(lesson.source.file);
  if (!lesson.packSha256 || !existsSync(file)) return null; // a row without the pack hash never settles
  const arrived = packMatches(path.join(packLibraryDir, lesson.relPath), lesson.packSha256);
  if (arrived === null) return null;
  const root = rootOf(projectDir, file);
  if (!root) return { kept: { file, why: "outside the project's client and internal library: never removed" } }; // prettier-ignore
  if (!arrived) return { kept: { file, why: PACK_DIFFERS_WHY } };
  if (sha256Of(readFileSync(file)) !== lesson.source.sha256)
    return { kept: { file, why: CHANGED_WHY } };
  const kind = path.relative(root, file).split(path.sep)[0] ?? "";
  try {
    const done = checkedWrite(root, () => {
      safeRemove(root, file);
      reindex(root, kind);
    });
    return "refused" in done ? { kept: { file, why: done.refused } } : { removed: file };
  } catch (e) {
    if (e instanceof RecordRefusal) return { kept: { file, why: e.message } };
    throw e;
  }
}

/**
 * Remove each promoted lesson's project copy that the pack now holds.
 * @param {{ projectDir: string, packLibraryDir: string, rows: LessonPromotion[] }} args
 * @returns {Settled}
 */
export function settleLessons({ projectDir, packLibraryDir, rows }) {
  /** @type {Settled} */
  const out = { removed: [], kept: [] };
  for (const row of rows) {
    if (row.kind !== "library" || row.status !== "promoted" || !row.lesson) continue;
    const r = settleOne(projectDir, packLibraryDir, row.lesson);
    if (r && "removed" in r) out.removed.push(r.removed);
    else if (r) out.kept.push(r.kept);
  }
  return out;
}

/**
 * The project-start step: read the rows, settle, log one line per removal or kept copy. Never
 * throws: a failure is logged and the start goes on.
 * @param {{ projectDir: string, packLibraryDir: string, readRows: () => LessonPromotion[],
 *   log?: Pick<Console, "log" | "warn"> }} args
 */
export function settleLessonsAtStart({ projectDir, packLibraryDir, readRows, log = console }) {
  try {
    const { removed, kept } = settleLessons({ projectDir, packLibraryDir, rows: readRows() });
    for (const f of removed) log.log(`lessons: removed ${f} (it is in the domain pack now)`);
    for (const k of kept) log.warn(`lessons: kept ${k.file}: ${k.why}`);
  } catch (e) {
    log.warn(
      `lessons: the settle step failed (${/** @type {Error} */ (e).message}); start goes on`,
    );
  }
}
