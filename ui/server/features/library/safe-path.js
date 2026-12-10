// The one path guard of every library write (#76, fix round 1): a record, index or log write, a
// land's removal and the checked write's undo refuse a target that is a symlink, sits under a
// symlinked folder between the library root and it, or resolves outside the root's real path.
// Every write and removal is recorded in the running operation's journal (fix round 2).
import { closeSync, constants as fsConstants, existsSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import path from "node:path";

/** A refused operation: its message is what the CLI prints after `✗ `; nothing was written. */
export class RecordRefusal extends Error {}

/** The real path of `p`: its nearest existing folder resolved, the missing rest appended.
 * @param {string} p */
function realOf(p) {
  let rest = "";
  let at = path.resolve(p);
  while (!existsSync(at) && path.dirname(at) !== at) {
    rest = path.join(path.basename(at), rest);
    at = path.dirname(at);
  }
  return path.join(realpathSync(at), rest);
}

/** `inner` is `outer` or inside it. @param {string} outer @param {string} inner */
const inside = (outer, inner) => inner === outer || inner.startsWith(outer + path.sep);

/**
 * Throws a RecordRefusal naming the path when writing `file` could leave the library `root`: the
 * file or a folder between the root and it is a symlink (lstat), or the real path of its folder is
 * not inside the root's real path. The root itself may sit under a symlinked parent.
 * @param {string} root @param {string} file
 */
export function refuseUnsafe(root, file) {
  const base = path.resolve(root);
  const target = path.resolve(file);
  if (!inside(base, target) || target === base)
    throw new RecordRefusal(`${target} is outside the library ${base}: nothing written`);
  let at = base;
  for (const part of path.relative(base, target).split(path.sep)) {
    at = path.join(at, part);
    const st = lstatSync(at, { throwIfNoEntry: false });
    if (!st) break;
    if (st.isSymbolicLink())
      throw new RecordRefusal(`${at} is a symlink: a library write never follows one; nothing written`); // prettier-ignore
  }
  if (!inside(realOf(base), realOf(path.dirname(target))))
    throw new RecordRefusal(`${target} resolves outside the library ${base}: nothing written`);
}

/** One operation's journal (#76, fix round 2): each file it wrote or removed, its bytes before the
 * first change and after the last (null: absent), and the folders it created, in creation order.
 * @typedef {{ root: string, files: Map<string, { before: Buffer | null, after: Buffer | null }>,
 *   dirs: string[] }} Journal */

/** An empty journal of an operation on the library `root`. @param {string} root @returns {Journal} */
export const newJournal = (root) => ({ root, files: new Map(), dirs: [] });

/** @type {Journal | null} the journal of the operation running now (writes are synchronous) */
let active = null;

/** Run `fn` with every write primitive below recording into `journal`.
 * @template T @param {Journal} journal @param {(journal: Journal) => T} fn @returns {T} */
export function journaled(journal, fn) {
  const prev = active;
  active = journal;
  try {
    return fn(journal);
  } finally {
    active = prev;
  }
}

/** The bytes of regular file `f` now; null when absent or not a regular file. @param {string} f */
function bytesOf(f) {
  return lstatSync(f, { throwIfNoEntry: false })?.isFile() ? readFileSync(f) : null;
}

/** Record in the active journal that `file` now holds `after`; `before` read before the change.
 * An existing entry keeps its `before`; its `after` is replaced unless `update` is false.
 * @param {string} file @param {Buffer | null | undefined} before @param {Buffer | null} after @param {boolean} [update] */
function note(file, before, after, update = true) {
  if (!active) return;
  const e = active.files.get(file);
  if (e) {
    if (update) e.after = after;
  } else active.files.set(file, { before: before ?? null, after });
}

/** The bytes before a change of `file`, read only when the active journal has none yet.
 * @param {string} file */
const firstBefore = (file) => (active && !active.files.has(file) ? bytesOf(file) : undefined);

const NOFOLLOW = fsConstants.O_NOFOLLOW;

/** @typedef {{ openSync: typeof openSync, ftruncateSync: typeof ftruncateSync, writeFileSync: (file: string | number, data: string | Buffer) => void, closeSync: typeof closeSync, rmSync: typeof rmSync }} WriteIo */
/** @type {WriteIo} */
const FS = { openSync, ftruncateSync, writeFileSync, closeSync, rmSync };

/** Write `data` to `file`, recorded in the active journal. The open refuses a symlink as the final
 * component (O_NOFOLLOW, where the platform has it) with a RecordRefusal, so a symlink put there
 * after refuseUnsafe still fails at the write. The journal entry is made before the truncation; a
 * write that fails after it puts the original bytes back at once (absent: removed) and rethrows.
 * @param {string} file @param {string | Buffer} data @param {WriteIo} [io] the fs functions (tests make one throw) */
export function writeRecorded(file, data, io = FS) {
  const original = bytesOf(file);
  const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | (NOFOLLOW ?? 0);
  let fd;
  try {
    fd = io.openSync(file, flags);
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === "ELOOP")
      throw new RecordRefusal(`${file} is a symlink: a library write never follows one; nothing written`); // prettier-ignore
    throw e;
  }
  note(file, original, original, false);
  try {
    io.ftruncateSync(fd, 0);
    io.writeFileSync(fd, data);
  } catch (e) {
    putBack(file, original, flags, io);
    throw e;
  } finally {
    io.closeSync(fd);
  }
  note(file, original, Buffer.from(data));
}

/** Put `original` back in `file` after a failed write (null: remove it); a failure here leaves the
 * file differing from its journal entry, so the undo names it. @param {string} file
 * @param {Buffer | null} original @param {number} flags @param {WriteIo} io */
function putBack(file, original, flags, io) {
  try {
    if (!original) {
      io.rmSync(file, { force: true });
      return;
    }
    const fd = io.openSync(file, flags | fsConstants.O_TRUNC);
    try {
      io.writeFileSync(fd, original);
    } finally {
      io.closeSync(fd);
    }
  } catch {
    /* named by the undo */
  }
}

/** Make the folder `dir` (and its missing parents), each one made recorded in the active journal.
 * @param {string} dir */
function makeDir(dir) {
  const first = mkdirSync(dir, { recursive: true });
  if (!first || !active) return;
  /** @type {string[]} */
  const made = [];
  for (let d = dir; d !== path.dirname(first); d = path.dirname(d)) made.unshift(d);
  active.dirs.push(...made);
}

/** Write `data` to `file` under `root` (its folders made), after refuseUnsafe.
 * Stated limit: a PARENT folder swapped for a symlink after refuseUnsafe is not caught (one owner's agents on one machine do not race the tool).
 * @param {string} root @param {string} file @param {string | Buffer} data */
export function safeWrite(root, file, data) {
  refuseUnsafe(root, file);
  makeDir(path.dirname(file));
  writeRecorded(file, data);
}

/** Remove the file `file` under `root` (absent: nothing), after refuseUnsafe; recorded.
 * @param {string} root @param {string} file */
export function safeRemove(root, file) {
  refuseUnsafe(root, file);
  const before = firstBefore(file);
  if (!lstatSync(file, { throwIfNoEntry: false })) return;
  rmSync(file, { force: true });
  note(file, before, null);
}
