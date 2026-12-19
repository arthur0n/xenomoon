// The epic body model of the epic tool (epic-tool.js): its sections, parse and serialise, and
// the size and shape checks every op runs on its result. Pure: no gh, no file access.
import { EPIC_LIMITS, entryError, grownError, sectionLimit } from "../../lib/epic-limits.js";

export const SECTIONS = /** @type {const} */ ([
  "Goal",
  "Notes",
  "Open decisions",
  "Decisions so far",
  "Not yet specified",
  "Out of scope",
  "Slices",
]);

/** Parse an epic body into its sections. Unknown leading text is kept under "".
 * @param {string} body @returns {Map<string, string[]>} */
export function parse(body) {
  const map = new Map([["", /** @type {string[]} */ ([])]]);
  let cur = "";
  for (const line of body.split("\n")) {
    const h = /^## (.+)$/.exec(line);
    if (h) {
      cur = (h[1] ?? "").trim();
      if (!map.has(cur)) map.set(cur, []);
    } else {
      const arr = map.get(cur);
      if (arr) arr.push(line);
    }
  }
  return map;
}

/** A section's text in the canonical form `serialize` writes (runs of blank lines collapsed,
 * trimmed; empty when the section has none).
 * @param {Map<string, string[]>} map @param {string} s */
const canonicalText = (map, s) =>
  (map.get(s) ?? [])
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** A section's lines exactly as they are in the stored body, word for word: only the empty lines
 * before its first and after its last non-empty line are dropped (empty when it has none).
 * @param {Map<string, string[]>} map @param {string} s */
export function rawText(map, s) {
  const lines = map.get(s) ?? [];
  const first = lines.findIndex((l) => l.trim());
  if (first === -1) return "";
  let last = lines.length - 1;
  while (!lines[last]?.trim()) last--;
  return lines.slice(first, last + 1).join("\n");
}

/** @param {Map<string, string[]>} map @returns {string} */
export function serialize(map) {
  const parts = [];
  const head = (map.get("") ?? []).join("\n").trim();
  if (head) parts.push(head);
  for (const s of SECTIONS) parts.push(`## ${s}\n\n${canonicalText(map, s) || "_none_"}`);
  return parts.join("\n\n") + "\n";
}

/** Non-empty content lines of a section. @param {Map<string, string[]>} map @param {string} s */
export const items = (map, s) =>
  (map.get(s) ?? []).map((l) => l.trim()).filter((l) => l && l !== "_none_");

/** Append a line to a section, and record it in `added` (the new entries an op writes,
 * each checked against the entry limit).
 * @param {Map<string, string[]>} map @param {string} s @param {string} line
 * @param {Array<[string, string]>} [added] */
export function append(map, s, line, added) {
  map.set(s, [...items(map, s), line]);
  added?.push([s, line]);
}

/** The text of a section as it is measured and compared: its content lines, each line of a
 * multi-line entry trimmed as `items` trims a stored line.
 * @param {Map<string, string[]>} map @param {string} s */
export const sectionText = (map, s) =>
  items(map, s)
    .flatMap((l) => l.split("\n"))
    .map((l) => l.trim())
    .filter((l) => l && l !== "_none_")
    .join("\n");

/**
 * The refusal for an op that would change, once the stored text is read back (serialise,
 * reparse), a section other than what the op wrote: every section must read back exactly as
 * the op left it, so a section the op does not target stays as it was before the op. Null when
 * the shape holds. @param {ReturnType<typeof snapshot>} before @param {Map<string, string[]>} map
 */
export function shapeError(before, map) {
  const back = parse(serialize(map));
  for (const s of SECTIONS) {
    const meant = sectionText(map, s);
    if (sectionText(back, s) === meant) continue;
    const role = meant === before.sections.get(s) ? "a section this op does not target" : "";
    return (
      `this op would change the section "${s}"${role ? ` (${role})` : ""} once the epic is read ` +
      `back: a line in the epic reads as a section heading and would move the lines after it. ` +
      `Remove that heading line (a line starting with "#") from the epic, then run the op again.`
    );
  }
  return null;
}

/** What an epic measured before an op. @param {Map<string, string[]>} map */
export const snapshot = (map) => ({
  sections: new Map(SECTIONS.map((s) => [s, sectionText(map, s)])),
  body: serialize(map),
});

/**
 * The refusal for an op whose result passes a limit, or null: each new entry against the
 * entry limit, then each section and the whole body against theirs. A section or body that
 * is already over its limit is refused only when the op makes it longer (more non-blank
 * lines or more characters, `longer` in ui/lib/epic-limits.js). The sections and the body are
 * measured as they will be PARSED BACK from the stored text (serialise, reparse), so the
 * check and the stored result cannot disagree.
 * @param {ReturnType<typeof snapshot>} before @param {Map<string, string[]>} map
 * @param {Array<[string, string]>} added
 */
export function sizeError(before, map, added) {
  for (const [s, line] of added) {
    const e = entryError(s, line);
    if (e) return e;
  }
  const body = serialize(map);
  const back = parse(body);
  for (const s of SECTIONS) {
    const e = grownError(
      `the section "${s}"`,
      before.sections.get(s) ?? "",
      sectionText(back, s),
      sectionLimit(s),
    );
    if (e) return e;
  }
  return grownError("the whole epic body", before.body, body, EPIC_LIMITS.body);
}

/** The refusal for an op's result, or null: the sizes first, then the shape.
 * @param {ReturnType<typeof snapshot>} before @param {Map<string, string[]>} map
 * @param {Array<[string, string]>} added */
export const opError = (before, map, added) =>
  sizeError(before, map, added) ?? shapeError(before, map);

/** Remove the first line containing `match` (case-insensitive). Returns whether one was removed.
 * @param {Map<string, string[]>} map @param {string} s @param {string} match */
export function removeMatch(map, s, match) {
  const list = items(map, s);
  const i = list.findIndex((l) => l.toLowerCase().includes(match.toLowerCase()));
  if (i === -1) return false;
  list.splice(i, 1);
  map.set(s, list);
  return true;
}
