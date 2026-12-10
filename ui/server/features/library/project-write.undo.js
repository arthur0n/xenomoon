// The undo of one operation's journal (#76, fix round 2): the journal (safe-path.js) holds what
// the operation itself wrote, removed and created, recorded by the write primitives; the undo
// walks it in reverse and touches a path only while it still holds what the operation left.
// No tree is scanned to decide what the operation wrote. Never a recursive remove.
import { lstatSync, readFileSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { safeWrite } from "./safe-path.js";

/** @typedef {import("./safe-path.js").Journal} Journal */

/** The bytes of regular file `f` now, null when absent, "other" when it is not a regular file.
 * @param {string} f */
function current(f) {
  const st = lstatSync(f, { throwIfNoEntry: false });
  if (!st) return null;
  return st.isFile() ? readFileSync(f) : "other";
}

/** A file the undo left as is, and why. @typedef {{ file: string, why: string }} Left */

/** @param {unknown} e */
const codeOf = (e) => /** @type {NodeJS.ErrnoException} */ (e)?.code ?? String(e);

/** Undo one journal entry: put `before` back while `f` still holds `after`. Never throws.
 * @param {string} root @param {string} f @param {{ before: Buffer | null, after: Buffer | null }} entry
 * @returns {Left | null} */
function undoFile(root, f, { before, after }) {
  try {
    const cur = current(f);
    const same = cur === null ? after === null : cur !== "other" && !!after && cur.equals(after);
    if (!same) return { file: f, why: "changed by someone else" };
    if (before) safeWrite(root, f, before);
    else rmSync(f, { force: true });
    return null;
  } catch (e) {
    return { file: f, why: `could not be put back (${codeOf(e)})` };
  }
}

/**
 * Undo `journal`, last change first: each file put back as it was before, only while it still
 * holds the bytes the operation left (else it is left as is and named); a file that cannot be read
 * or put back is named with its error code and the undo goes on; each folder the operation created
 * removed when empty, deepest first. Never throws. The journal is emptied (a second undo does nothing).
 * @param {Journal} journal @returns {Left[]}  the files left as is
 */
export function undo(journal) {
  /** @type {Left[]} */
  const left = [];
  for (const [f, entry] of [...journal.files].reverse()) {
    const l = undoFile(journal.root, f, entry);
    if (l) left.push(l);
  }
  for (const d of [...journal.dirs].reverse()) {
    try {
      const st = lstatSync(d, { throwIfNoEntry: false });
      if (st?.isDirectory() && readdirSync(d).length === 0) rmdirSync(d);
    } catch {
      /* a folder that cannot be inspected or removed stays; it holds no file of the operation */
    }
  }
  journal.files.clear();
  journal.dirs.length = 0;
  return left;
}

/** The lines naming the files the undo left. @param {Left[]} left */
export const leftText = (left) => left.map((l) => `\n  ${l.file}: ${l.why}, left as is`).join("");
