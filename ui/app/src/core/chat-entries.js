// The one way a chat entry enters the page's chat list (#176): addEntry puts it in the chat order
// (server time, then the session's counter; ui/lib/chat-timeline.js entryOrder) and an entry with
// the same counter replaces the one there. The list is never ordered by arrival or position, and
// eslint's xenomoon/chat-entries rule refuses any other write to a chat list under ui/app/src.
import { entryOrder } from "../../../lib/chat-timeline.js";

/** @typedef {import("./state.js").ChatEntry} ChatEntry */

/** @param {ChatEntry} a @param {ChatEntry} b @returns {boolean} */
function sameEntry(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every(
    (k) => a[/** @type {keyof ChatEntry} */ (k)] === b[/** @type {keyof ChatEntry} */ (k)],
  );
}

/**
 * The chat list with `entry` in its place: after every entry that sorts before it. An entry with
 * the same `seq` is replaced (its images and file names kept when the new one has none); an equal one returns the
 * list itself, so a repeated message (a board snapshot, a replayed card) changes nothing.
 * @param {readonly ChatEntry[]} list in chat order @param {ChatEntry} entry @returns {ChatEntry[]}
 */
export function addEntry(list, entry) {
  const old = list.find((e) => e.seq === entry.seq);
  // The pictures and file names typed on this page stay on its entry (the server keeps neither).
  const keepImages = old?.images && !entry.images;
  const keepFiles = old?.files && !entry.files;
  const next =
    keepImages || keepFiles
      ? {
          ...entry,
          ...(keepImages ? { images: old.images } : {}),
          ...(keepFiles ? { files: old.files } : {}),
        }
      : entry;
  if (old && sameEntry(old, next)) return /** @type {ChatEntry[]} */ (list);
  const rest = old ? list.filter((e) => e !== old) : list;
  let i = rest.length;
  while (i > 0 && entryOrder(/** @type {ChatEntry} */ (rest[i - 1]), next) > 0) i--;
  return [...rest.slice(0, i), next, ...rest.slice(i)];
}

/** Every entry added in turn (addEntry). @param {readonly ChatEntry[]} list
 * @param {readonly ChatEntry[]} entries @returns {ChatEntry[]} */
export function addEntries(list, entries) {
  return entries.reduce(addEntry, /** @type {ChatEntry[]} */ (list));
}

/** The entries of `kind` a server message carries (its `entries`, stamped by the server).
 * @param {{ entries?: import("../../../lib/types.js").ChatEntry[] }} msg
 * @param {import("../../../lib/types.js").ChatEntryKind} kind @returns {ChatEntry[]} */
export function entriesOf(msg, kind) {
  return (msg.entries ?? []).filter((e) => e.kind === kind);
}
