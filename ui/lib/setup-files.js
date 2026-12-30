// The setup files (#331): CLAUDE.md, .gitignore and library entries. A change only to them never
// gets an issue of its own; it waits on the board for the next real issue. This is the one rule of
// which files count, read by `issuekit new` (its `changes` lines), by the question cards and by the
// pass card. It reads no file and no `process`.
import { clean } from "./issue-texts.js";
import { CLIENT_LIBRARY_DIR, INTERNAL_LIBRARY_DIR } from "./library-paths.js";

/** The setup file a name means: the project instructions, the ignore file or the library.
 * @typedef {"instructions" | "gitignore" | "library"} SetupGroup */

/** The usual names of the setup files, as a line or a card may write them, lower-cased, each with
 * the one file it means. @type {ReadonlyMap<string, SetupGroup>} */
const SETUP_NAMES = new Map(
  /** @type {Array<[string, SetupGroup]>} */ ([
    ...["claude.md", "claude md", "instructions", "project instructions", "the project instructions"].map((n) => [n, "instructions"]), // prettier-ignore
    ...["project instructions file", "instructions file", "agent rules"].map((n) => [n, "instructions"]), // prettier-ignore
    ...[".gitignore", "gitignore", "git ignore", "ignore file"].map((n) => [n, "gitignore"]),
    ...["library", "the library", "library entry", "library entries", "library record", "library records", "project library"].map((n) => [n, "library"]), // prettier-ignore
  ]),
);

/** Areas too wide to tell which file changes: the line must name the file. */
const UNCLEAR_NAMES = new Set([
  "doc",
  "docs",
  "documentation",
  "setup",
  "setup files",
  "config",
  "configuration",
  "files",
  "project files",
  "rules",
  "notes",
]);

/** A project library place (ui/lib/library-paths.js: `docs/library`, `.claude/library`), with or
 * without a trailing slash or a file below it, after a project or worktree folder or none. A folder
 * merely named `library` elsewhere (`src/library/search.js`) is not one. */
const LIBRARY_PATH = new RegExp(
  `(?:^|/)(?:${[CLIENT_LIBRARY_DIR, INTERNAL_LIBRARY_DIR].map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?:/|$)`, // prettier-ignore
);

/** The separator between the file or area and what changes: an em or en dash, or " - ". */
const SEPARATOR = /\s+[—–-]\s+/;

/** What one `changes` line touches: a setup file, an unclear area, or other work.
 * @typedef {"setup" | "unclear" | "other"} ChangeKind */

/** One name or path of a line, tidied: no quotes or backticks, lower-cased. @param {string} s */
const tidy = (s) =>
  s
    .replace(/[`"'“”]/g, "")
    .trim()
    .toLowerCase();

/** The one setup file a file or area name is, by what the target is: a path in a library place is
 * the library, whatever its file name; else its file name (CLAUDE.md, .gitignore) or its usual
 * name; null when it is no setup file. @param {string} raw @returns {SetupGroup | null} */
export function setupGroup(raw) {
  const name = tidy(raw);
  if (LIBRARY_PATH.test(name)) return "library";
  const base = name.split("/").pop() ?? name;
  if (base === "claude.md") return "instructions";
  if (base === ".gitignore") return "gitignore";
  return SETUP_NAMES.get(name) ?? null;
}

/** What one file or area name is. @param {string} raw @returns {ChangeKind} */
export function areaKind(raw) {
  if (setupGroup(raw)) return "setup";
  return UNCLEAR_NAMES.has(tidy(raw)) ? "unclear" : "other";
}

/** What one `changes` line ("<file or area> — <what>") touches: every name of its area counts
 * ("CLAUDE.md, .gitignore — …"); one name of other work makes it other work; else one unclear
 * name makes it unclear. null: the line is not written as "<file or area> — <what>".
 * @param {string} line @returns {ChangeKind | null} */
export function changeKind(line) {
  const kinds = areasOf(line)?.map(areaKind);
  if (!kinds) return null;
  if (kinds.includes("other")) return "other";
  return kinds.includes("unclear") ? "unclear" : "setup";
}

/** The file or area names of one `changes` line, read on the text the intake renders (`clean`),
 * or null when it is not "<file or area> — <what>" with text on both sides.
 * @param {string} line @returns {string[] | null} */
function areasOf(line) {
  const text = clean(line);
  const m = SEPARATOR.exec(text);
  if (!m || !clean(text.slice(m.index + m[0].length))) return null;
  const names = text
    .slice(0, m.index)
    .split(/,|\s+and\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return names.length ? names : null;
}

/** A whole word or file name: no letter, digit or `_` right before or after it. @param {string} alts */
const whole = (alts) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alts})(?![\\p{L}\\p{N}_])`, "iu");

/** How free text (the owner's message) names each setup file, whole words only. */
const NAMED_IN_TEXT = Object.freeze({
  instructions: whole("claude\\.md|claude md|instructions|agent rules"),
  gitignore: whole("\\.?gitignore|git ignore|ignore file"),
  library: whole("library"),
});

/** The setup files `text` names. @param {string} text @returns {SetupGroup[]} */
const namedIn = (text) =>
  /** @type {SetupGroup[]} */ (Object.keys(NAMED_IN_TEXT)).filter((g) =>
    NAMED_IN_TEXT[/** @type {SetupGroup} */ (g)].test(text),
  );

/** Whether `text` (the owner's typed words) names a setup file of the `changes` lines: each line's
 * names are classed into exactly one setup file each (setupGroup, the rule of changeKind), and the
 * text must name one of them ("CLAUDE.md" and "project instructions" are one file).
 * @param {string} text @param {unknown} lines @returns {boolean} */
export function namesSetupOf(text, lines) {
  const list = Array.isArray(lines) ? lines.filter((l) => typeof l === "string") : [];
  const wanted = new Set(list.flatMap((l) => areasOf(String(l)) ?? []).map(setupGroup));
  return namedIn(text).some((g) => wanted.has(g));
}

/** The files of `files` that `text` (the owner's typed words) does not name (#334): a setup file
 * by its setup file, the rule of namesSetupOf ("project instructions" names CLAUDE.md); any other
 * file by its file name, with or without its extension, as a whole word ("the README" names
 * README.md). @param {string} text @param {string[]} files @returns {string[]} */
export function filesNotNamed(text, files) {
  const named = namedIn(text);
  const esc = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return files.filter((f) => {
    const group = setupGroup(f);
    if (group) return !named.includes(group);
    const want = tidy(f).replace(/^\.?\//, "");
    const base = want.split("/").pop() ?? "";
    const stem = base.replace(/\.[^.]+$/, "");
    if (!stem) return true;
    // A path in the message that ends in this file name names that path only.
    const inText = tidy(text).match(new RegExp(`[\\p{L}\\p{N}_.\\-/]*/${esc(base)}(?![\\p{L}\\p{N}_])`, "gu")) ?? []; // prettier-ignore
    if (inText.length) return !inText.some((p) => p.replace(/^\.?\//, "") === want);
    return !whole([base, stem].map(esc).join("|")).test(text);
  });
}

/** Why the `changes` lines of a new issue do not open it, or null when one line names other work.
 * `kind`: "none" no line, "form" a line is not "<file or area> — <what>", "unclear" no line names
 * other work and one names an unclear area, "setup" every line is a setup file.
 * @param {unknown} lines @returns {{ kind: "none" | "form" | "unclear" | "setup", line?: string } | null} */
export function changesRefusal(lines) {
  const list = (Array.isArray(lines) ? lines : [])
    .filter((l) => typeof l === "string" && l.trim())
    .map(String);
  if (!list.length) return { kind: "none" };
  const kinds = list.map((line) => ({ line, kind: changeKind(line) }));
  const bad = kinds.find((k) => k.kind === null);
  if (bad) return { kind: "form", line: bad.line };
  if (kinds.some((k) => k.kind === "other")) return null;
  const unclear = kinds.find((k) => k.kind === "unclear");
  return unclear ? { kind: "unclear", line: unclear.line } : { kind: "setup" };
}

/** Words that ask or offer to open an issue: open, file, create, raise or start, then at most an
 * article, then "issue" ("open an issue", "file a new issue", "open issue #12"). "opened" and
 * "create library without issue" do not. */
const OPEN_ISSUE =
  /(?<![\p{L}\p{N}_])(?:open|file|create|raise|start)\s+(?:(?:an?|the|one|a\s+new|new|another|this|that)\s+)?(?:github\s+)?issues?(?![\p{L}\p{N}_])/iu;

/** Whether `text` asks or offers to open an issue. @param {unknown} text @returns {boolean} */
export const asksToOpenIssue = (text) => typeof text === "string" && OPEN_ISSUE.test(text);

/** A setup file named in free text: CLAUDE.md, .gitignore, a library entry or record, the project
 * instructions, a path in a library folder. */
const SETUP_IN_TEXT =
  /claude\.md|\.gitignore|(?<![\p{L}\p{N}_])library\s+(?:entr(?:y|ies)|records?)|project\s+instructions|(?:\.claude|docs)\/library\//iu;

/** Whether `text` names a setup file. @param {unknown} text @returns {boolean} */
export const namesSetupFile = (text) => typeof text === "string" && SETUP_IN_TEXT.test(text);

/** Whether `text` offers to open an issue for a setup file (a card, #331). Asking to add the change
 * to the current issue does not. @param {unknown} text @returns {boolean} */
export const offersSetupIssue = (text) => asksToOpenIssue(text) && namesSetupFile(text);

/** Where a setup change goes instead of an issue of its own: the next real issue. */
export const SETUP_RULE =
  "A change only to CLAUDE.md, .gitignore or library entries gets no issue of its own. " +
  'It waits on the board for the next real issue: the tasks tool, {op:"add", nextIssue:{change:"CLAUDE.md — <what>"}}. ' +
  "Only the owner's own words asking for that issue open it.";
