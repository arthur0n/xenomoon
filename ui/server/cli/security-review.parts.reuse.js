// A part that did not change is not reviewed again (#345). A finished part is saved by its key: the
// rules version and its text without the line numbers of its hunk heads and without its index
// lines (security-review.store.js hashOf); a file that is not text keeps its index line, read with
// the full blob ids, so two contents of one path never share a saved part. Each part also saves its
// pieces: per changed line its file's head line and the line (a file with no changed line: its head
// line alone), so the next packing can rebuild the same groups first and pack the rest around
// them. A rebuilt group is reused only when its key, made again from its real text, is equal.
// A reused finding's line moves with its hunk.
import { createHash } from "node:crypto";

/** @typedef {import("./security-review.parts.js").Unit} Unit */
/** @typedef {import("./security-review.parts.js").FileDiff} FileDiff */
/** @typedef {import("./security-review.js").Finding} Finding */
/** Where a finding is in its part: the hunk of its file (counted in the part) and that hunk's first
 * line then. @typedef {{ hunk: number, start: number }} Place */
/** A finding as a saved part keeps it. @typedef {Finding & { place?: Place }} SavedFinding */
/** The saved groups whose first piece is the given one: each its list of pieces.
 * @typedef {(first: string) => string[][]} SavedGroups */

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
const INDEX_LINE = /^index [0-9a-f]+\.\.[0-9a-f]+/;
const DIFFER = /^Binary files .* differ$/m;

/** @param {string} s */
const short = (s) => createHash("sha256").update(s).digest("hex").slice(0, 32);

/** The file sections of a diff's text, each from its `diff --git` line. @param {string} text */
const sectionsOf = (text) => text.split(/(?=^diff --git )/m);

/** The text a part's key is made of: `text` (its diff read with --full-index) without the line
 * numbers of its hunk heads and, in a text file, without the blob ids of its index line; the file's
 * mode on that line stays (a symlink and a regular file with the same edit are two keys).
 * @param {string} text */
export function keyText(text) {
  return sectionsOf(text)
    .map((sec) => {
      const keep = DIFFER.test(sec);
      return sec
        .split("\n")
        .map((l) => (keep ? l : l.replace(INDEX_LINE, "index")))
        .map((l) => l.replace(HUNK, "@@ @@"))
        .join("\n");
    })
    .join("");
}

/** The pieces of each unit, in order: per changed line a hash of its file's head line and the line,
 * a file with no changed line its head line alone; null for a unit that shows a piece of a long
 * line or is a step (never rebuilt). @param {Unit[]} units @param {FileDiff[]} files
 * @returns {(string[] | null)[]} */
export function unitEntries(units, files) {
  /** @type {Map<number, number>} */ const from = new Map();
  /** @type {Map<number, { sign: string, text: string }[]>} */ const flat = new Map();
  return units.map((u) => {
    const a = from.get(u.file) ?? 0;
    from.set(u.file, u.to);
    const f = files[u.file];
    if (!f || u.cut !== undefined || u.piece || u.step) return null;
    const ops = flat.get(u.file) ?? f.hunks.flatMap((h) => h.ops);
    flat.set(u.file, ops);
    const mine = ops.slice(a, u.to);
    return mine.length ? mine.map((o) => short(`${f.head}\n${o.sign}${o.text}`)) : [short(`${f.head}\n`)]; // prettier-ignore
  });
}

/** The pieces of a group, or undefined when one of its units is never rebuilt.
 * @param {Unit[]} group @param {Map<Unit, string[] | null>} entryOf */
export function groupPieces(group, entryOf) {
  /** @type {string[]} */ const out = [];
  for (const u of group) {
    const e = entryOf.get(u);
    if (!e) return undefined;
    out.push(...e);
  }
  return out;
}

/** How many units from `i` make exactly the saved group `pieces`; 0 when they do not.
 * @param {(string[] | null)[]} entries @param {number} i @param {string[]} pieces */
function consumes(entries, i, pieces) {
  let at = 0;
  let j = i;
  while (at < pieces.length) {
    const e = entries[j];
    if (!e || at + e.length > pieces.length || e.some((x, k) => x !== pieces[at + k])) return 0;
    at += e.length;
    j++;
  }
  return j - i;
}

/** The groups of `units` in their order: a saved group that the units from a place make again is
 * that group; the units between them are packed by `packer` as before.
 * @param {Unit[]} units @param {(string[] | null)[]} entries @param {SavedGroups} saved
 * @param {(units: Unit[]) => Unit[][]} packer @returns {Unit[][]} */
export function packAround(units, entries, saved, packer) {
  /** @type {Unit[][]} */ const groups = [];
  /** @type {Unit[]} */ let rest = [];
  for (let i = 0; i < units.length;) {
    const first = entries[i]?.[0];
    const n = first ? Math.max(0, ...saved(first).map((p) => consumes(entries, i, p))) : 0;
    if (!n) {
      rest.push(/** @type {Unit} */ (units[i]));
      i++;
      continue;
    }
    if (rest.length) groups.push(...packer(rest));
    rest = [];
    groups.push(units.slice(i, i + n));
    i += n;
  }
  if (rest.length) groups.push(...packer(rest));
  return groups;
}

/** The new-side lines (first, count) of each hunk of the file `file` names in a diff's text, or
 * null when no section is that file. @param {string} text @param {string} file
 * @returns {{ start: number, count: number }[] | null} */
function hunkStarts(text, file) {
  for (const sec of sectionsOf(text)) {
    const name = /^\+\+\+ b\/(.*)$/m.exec(sec)?.[1] ?? /^diff --git a\/.* b\/(.*)$/m.exec(sec)?.[1];
    if (!name || !(file === name || file.endsWith(`/${name}`))) continue;
    return sec.split("\n").flatMap((l) => {
      const m = HUNK.exec(l);
      return m ? [{ start: Number(m[1]), count: m[2] === undefined ? 1 : Number(m[2]) }] : [];
    });
  }
  return null;
}

/** The findings of a part with their place in its text `text` (none for a line it does not show).
 * @param {Finding[]} findings @param {string} text @returns {SavedFinding[]} */
export function placed(findings, text) {
  return findings.map((f) => {
    const hunks = hunkStarts(text, f.file) ?? [];
    const hunk = hunks.findIndex((h) => h.start <= f.line && f.line < h.start + h.count);
    return hunk < 0 ? f : { ...f, place: { hunk, start: hunks[hunk]?.start ?? 0 } };
  });
}

/** Reused findings in the part as it is now (`text`): a placed finding's line moves as far as its
 * hunk moved; one with no place, or whose hunk is gone, keeps its line.
 * @param {SavedFinding[]} findings @param {string} text @returns {Finding[]} */
export function moved(findings, text) {
  return findings.map(({ place, ...f }) => {
    const now = place ? hunkStarts(text, f.file)?.[place.hunk]?.start : undefined;
    return place && now !== undefined ? { ...f, line: f.line + now - place.start } : f;
  });
}
