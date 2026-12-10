// The all-or-nothing write of one migrated library root (#76): every new text is staged in a temp
// file beside its target, and only when all are staged is each renamed over its target. A failure
// before the renames touches no original; one during them puts the replaced originals back. Errors
// are returned as a problem of the root instead of thrown. No temp file remains either way.
import { randomBytes } from "node:crypto";
import { lstatSync, renameSync, rmSync, writeFileSync } from "node:fs";

/** @typedef {{ writeFileSync: (file: string, text: string) => void, renameSync: (from: string, to: string) => void, rmSync: (file: string, opts: { force: boolean }) => void, lstatSync: typeof lstatSync }} WriteIo */

/** @type {WriteIo} */
const FS = { writeFileSync, renameSync, rmSync, lstatSync };

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/**
 * Write every `[file, text, original]`, or none; the files are renamed in the order given (the
 * caller orders them so that a stop between two renames leaves a state a rerun completes). Returns null when all were written, else the
 * problem text: the failed file and its error, plus any file that could not be put back. A target
 * that is a symlink refuses the whole root before anything is staged (a rename would replace the link).
 * @param {[string, string, string][]} writes
 * @param {WriteIo} [io] the fs functions (tests make one throw)
 * @returns {string | null}
 */
export function writeAllOrNone(writes, io = FS) {
  const link = writes.find(([file]) =>
    io.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink(),
  );
  if (link)
    return `${link[0]}: a record that is a symlink is not rewritten: replace the link by the file, or migrate its target; no file was changed`; // prettier-ignore
  /** @type {string[]} */
  const temps = [];
  for (const [file, text] of writes) {
    const temp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
    temps.push(temp);
    try {
      io.writeFileSync(temp, text);
    } catch (e) {
      removeAll(temps, io);
      return `${file}: not written (${why(e)}); no file was changed`;
    }
  }
  for (const [i, temp] of temps.entries()) {
    const file = writes[i]?.[0] ?? "";
    try {
      io.renameSync(temp, file);
    } catch (e) {
      removeAll(temps.slice(i), io);
      const stuck = putBack(writes.slice(0, i + 1), io);
      const text = `${file}: not written (${why(e)}); the files replaced before it were put back`;
      return stuck.length
        ? `${text}, except ${stuck.join(", ")}, which could not be put back`
        : text;
    }
  }
  return null;
}

/** Remove the temp files; one already gone or unremovable is left to the next run's
 * readLibrary, which reads only `*.md` (library-io.js). @param {string[]} temps @param {WriteIo} io */
function removeAll(temps, io) {
  for (const t of temps) {
    try {
      io.rmSync(t, { force: true });
    } catch {
      /* not a record: readLibrary skips a non-.md file */
    }
  }
}

/** Put the original text back in every file; the files that refuse it.
 * @param {[string, string, string][]} replaced @param {WriteIo} io @returns {string[]} */
function putBack(replaced, io) {
  /** @type {string[]} */
  const stuck = [];
  for (const [file, , original] of replaced) {
    try {
      io.writeFileSync(file, original);
    } catch {
      stuck.push(file);
    }
  }
  return stuck;
}
