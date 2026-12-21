// The frontmatter repair of the library migrate (#224): a key whose line real YAML refuses or
// reads differently from the library reader is printed again by the quoting writer (fieldText),
// with the value the library reader reads today; every other line stays byte for byte. Moved out
// of library-migrate.js with the block splitter both use.
import { parseFrontmatter, valueEnd } from "../../../lib/frontmatter.js";
import { yamlProblems } from "../../../lib/frontmatter-yaml.js";
import { LIST_KEYS } from "../../../lib/records.js";
import { fieldText } from "./record-ops.text.js";

/** @typedef {{ key: string, lines: string[] }} Group  one frontmatter key with its continuation lines */

/**
 * Split a frontmatter block into key groups (a key line plus the non-blank, non-key lines after
 * it; a blank or leading line is its own group with key ""), keeping the line ending (LF or CRLF).
 * Joining the groups back gives the text byte for byte. Null when there is no block.
 * @param {string} text
 */
export function splitBlock(text) {
  const eol = text.startsWith("---\r\n") ? "\r\n" : "\n";
  if (!text.startsWith(`---${eol}`)) return null;
  const close = text.indexOf(`${eol}---`, 3);
  if (close === -1) return null;
  /** @type {Group[]} */
  const groups = [];
  for (const l of text.slice(3 + eol.length, close).split(eol)) {
    const key = l.match(/^([A-Za-z][\w-]*):/)?.[1];
    const prev = groups[groups.length - 1];
    if (!key && prev?.key && l.trim()) prev.lines.push(l);
    else groups.push({ key: key ?? "", lines: [l] });
  }
  /** @param {Group[]} gs */
  const join = (gs) => `---${eol}${gs.flatMap((g) => g.lines).join(eol)}${text.slice(close)}`;
  return { groups, join };
}

/**
 * Whether the library reader reads exactly the lines of the group as the key's value (valueEnd,
 * the reader's own rule): one line, or a wrapped list up to its closing `]`. A line it ignores (a
 * comment, a quoted key, a plain continuation, a line after the closing `]`) would be lost if the
 * group were printed again, so such a group is left as it is.
 * @param {Group} g @param {import("../../../lib/frontmatter.js").FrontmatterValue} value
 * @param {string[]} lines  the whole block's lines @param {number} at  the group's first line in them
 */
function readerReadsAll(g, value, lines, at) {
  const rest = g.lines.slice(1);
  if (rest.some((l) => l.trim().startsWith("#"))) return false;
  if (valueEnd(lines, at) !== at + g.lines.length - 1) return false;
  return !rest.length || Array.isArray(value);
}

/**
 * The record text with each key real YAML refuses or reads differently printed again by the
 * quoting writer, and the keys repaired. A clean record (or one with no frontmatter) comes back
 * as it is, with no key. What is left broken (a duplicate key, a key whose group holds a line the
 * reader ignores) is for yamlProblems to name.
 * @param {string} text
 * @returns {{ text: string, keys: string[] }}
 */
export function repairFrontmatter(text) {
  const block = splitBlock(text);
  const { data } = parseFrontmatter(text);
  if (!block || !data || !yamlProblems(text, data).length) return { text, keys: [] };
  /** @type {string[]} */
  const keys = [];
  const lines = block.groups.flatMap((g) => g.lines);
  let at = 0;
  const groups = block.groups.map((g) => {
    const start = at;
    at += g.lines.length;
    const value = data[g.key];
    // A list key the reader could not read as a list keeps its raw lines: the strict check names it.
    const failedList = LIST_KEYS.includes(g.key) && typeof value === "string" && value !== "";
    if (value === undefined || failedList || !readerReadsAll(g, value, lines, start)) return g;
    if (!yamlProblems(`---\n${g.lines.join("\n")}\n---\n`).length) return g;
    keys.push(g.key);
    return { key: g.key, lines: fieldText(g.key, value).split("\n") };
  });
  return { text: block.join(groups), keys };
}
