// The staged board (#283): an op run on a board that is not stored yet (a flow renamed by op "flow"
// `repo`, tasks-store.rename.js renamedMove). While one is staged, the store's readTasks reads it
// and its writeTasks keeps it in memory, so the op's own writes (a slice mark, a wait card) land
// on the candidate board; the caller stores it in one write, or drops it. Ops are synchronous, so
// one module-level slot is enough. Tests watch the store's real writes here (watchBoardWrites).

/** @typedef {import("../../../lib/types.js").Task} Task */

/** @type {{ list: Task[], wrote: boolean } | null} */
let staged = null;
/** @type {Set<(list: Task[]) => void>} */
const watchers = new Set();

/** The staged board, or undefined when none is staged (the store reads its file). */
export const stagedBoard = () => staged?.list;

/** Keeps `list` as the staged board when one is staged (true: the store writes nothing); false
 * when none is: the store writes its file. @param {Task[]} list @returns {boolean} */
export function heldWrite(list) {
  if (!staged) return false;
  staged = { list, wrote: true };
  return true;
}

/** The store wrote `list` to its file: each watcher is told. @param {Task[]} list */
export function boardWritten(list) {
  for (const w of watchers) w(list);
}

/** Tests: `fn` is told each board the store writes to its file; the returned function stops it.
 * @param {(list: Task[]) => void} fn @returns {() => void} */
export function watchBoardWrites(fn) {
  watchers.add(fn);
  return () => {
    watchers.delete(fn);
  };
}

/** `fn` run with `list` staged: its reads see it, its writes stay in memory. `list` is the staged
 * board at the end (the input when nothing was written), `wrote` whether anything was.
 * @template R @param {Task[]} list @param {() => R} fn
 * @returns {{ res: R, list: Task[], wrote: boolean }} */
export function withStaged(list, fn) {
  const outer = staged;
  staged = { list, wrote: false };
  try {
    const res = fn();
    const end = /** @type {{ list: Task[], wrote: boolean }} */ (staged);
    return { res, list: end.list, wrote: end.wrote };
  } finally {
    staged = outer;
  }
}
