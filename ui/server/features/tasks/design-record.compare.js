/**
 * A Design rewrite compared with the approved one (#292), as pure record code. A part is unchanged
 * only word for word at its place: a slice by its title, text, number and `together`; a decision to
 * keep by its title, sentence, why, audience and repo; each of the eight lines by its text. One
 * approved slice matches at most the one new slice at its own number. A slice the owner approved on
 * an earlier re-showing (`partApproved`, FlowState) counts the same way. No file access.
 */
import { DESIGN_LINES } from "../../../lib/issue-texts.js";

/** @typedef {import("../../../lib/types.js").DesignKeep} DesignKeep */
/** @typedef {import("../../../lib/types.js").SliceContent} SliceContent */
/** @typedef {{ lines: Record<string, string>, slices: SliceContent[], keep?: DesignKeep[] }} Comparable */
/** How a rewrite differs from the approved Design. `approved`: per new slice, in order, whether it
 * is equal to an approved one at its place. `lines`: the ids of the changed lines. `keep`: the
 * indexes of the new decisions to keep that are changed or new. `removed`: the approved slices
 * the rewrite removed (removedSlices). `removedKeep`: the approved decisions to keep no longer
 * kept word for word, by title (else sentence). `same`: nothing differs, the slice count included.
 * @typedef {{ approved: boolean[], lines: string[], keep: number[], removed: Array<{ n: number, title: string }>, removedKeep: string[], same: boolean }} DesignDiff */

/** A slice's content alone: number, title, text and `together` when it has one.
 * @param {SliceContent} s @returns {SliceContent} */
export const sliceContent = ({ n, title, text, together }) =>
  together?.length ? { n, title, text, together: [...together] } : { n, title, text };

/** @param {SliceContent | undefined} a @param {SliceContent} b */
const sameSlice = (a, b) =>
  !!a &&
  a.n === b.n &&
  a.title === b.title &&
  a.text === b.text &&
  JSON.stringify(a.together ?? []) === JSON.stringify(b.together ?? []);

/** @param {DesignKeep} k */
const keepKey = (k) => JSON.stringify([k.title ?? "", k.sentence, k.why, k.audience, k.repo ?? ""]);

/**
 * `next` compared with the approved Design `approved` and the slices approved since (`part`).
 * @param {Comparable} approved @param {SliceContent[] | undefined} part @param {Comparable} next
 * @returns {DesignDiff} */
export function compareDesign(approved, part, next) {
  const before = (/** @type {number} */ n) => approved.slices.find((a) => a.n === n);
  const flags = next.slices.map(
    (s) => sameSlice(before(s.n), s) || (part ?? []).some((p) => sameSlice(p, s)),
  );
  const lines = DESIGN_LINES.map((l) => l.id).filter((id) => approved.lines[id] !== next.lines[id]);
  const oldKeys = (approved.keep ?? []).map(keepKey);
  const newKeys = (next.keep ?? []).map(keepKey);
  const keep = newKeys.flatMap((k, i) => (oldKeys.includes(k) ? [] : [i]));
  // A decision is removed when no new one has its name (title, else sentence); a rewritten one is
  // in `keep` as changed.
  const nameOf = (/** @type {DesignKeep} */ k) => k.title ?? k.sentence;
  const newNames = (next.keep ?? []).map(nameOf);
  const removedKeep = (approved.keep ?? []).map(nameOf).filter((n) => !newNames.includes(n));
  const removed = removedSlices(approved.slices, next.slices);
  const same =
    flags.every(Boolean) &&
    lines.length === 0 &&
    keep.length === 0 &&
    !oldKeys.some((k) => !newKeys.includes(k)) &&
    removedKeep.length === 0 &&
    removed.length === 0 &&
    approved.slices.length === next.slices.length;
  return { approved: flags, lines, keep, removed, removedKeep, same };
}

/** @param {SliceContent} a @param {SliceContent} b */
const sameWords = (a, b) => a.title === b.title && a.text === b.text;

/**
 * The approved slices the rewrite removed, counted by occurrence (#292): an approved slice with no
 * new slice at its place is removed unless an unclaimed new slice has its words; a new slice whose
 * own place holds an approved slice with its words is claimed by that one, so one surviving
 * occurrence never hides a deletion. A changed slice at its place is not removed.
 * @param {SliceContent[]} old @param {SliceContent[]} next @returns {Array<{ n: number, title: string }>} */
function removedSlices(old, next) {
  const claimed = new Set(
    next.filter((s) => old.some((a) => a.n === s.n && sameWords(a, s))).map((s) => s.n),
  );
  /** @type {Array<{ n: number, title: string }>} */
  const removed = [];
  for (const a of old.filter((x) => !next.some((s) => s.n === x.n))) {
    const moved = next.find((s) => !claimed.has(s.n) && sameWords(a, s));
    if (moved) claimed.add(moved.n);
    else removed.push({ n: a.n, title: a.title });
  }
  return removed;
}
