/**
 * The unit test a Design names on its "Test and proof" line (#241): `unit test: new|changed|existing
 * <file>` (several files: `unit test: new <file>, changed <file>`), or `unit test: none, <reason>`.
 * The only home of these words and their one reader: the design tool refuses a new line without
 * them (ui/server/features/tasks/design-record.js), and `issuekit record` checks a QA or Review pass
 * against the files they name (ui/server/cli/issuekit-record.tests.js). Pure: no imports but
 * ui/lib, no file access, no `process`.
 */

import { DESIGN_LINES } from "./issue-texts.js";

/** The form of the line that names the unit test, as the refusals show it. */
export const UNIT_TEST_FORM = "unit test: new|changed|existing <file>";
/** The form of the line when no unit test fits. */
export const UNIT_TEST_NONE = "unit test: none, <reason>";
/** The most unit tests a Design may name: the one limit of the Design line and of the `unitTest`
 * field of a QA or Review record (ui/lib/issue-kinds.gate.js), one entry per named test. */
export const MAX_UNIT_TESTS = 4;
/** The kinds of a named unit test. */
export const TEST_KINDS = Object.freeze(/** @type {const} */ (["new", "changed", "existing"]));

/** @typedef {{ kind: "new" | "changed" | "existing", file: string }} NamedTest */
/** What a "Test and proof" line says of its unit test. `absent`: no `unit test:` at all (a Design
 * saved before #241 reads as no rule); `bad`: the words are there in a wrong form (`why`).
 * @typedef {{ form: "tests", tests: NamedTest[] } | { form: "none", reason: string }
 *   | { form: "absent" } | { form: "bad", why: string }} DesignTests */

const HEAD = /\bunit tests?\s*:/i;
const ENTRY = /\s*(new|changed|existing)\s+([^\s,;]+)/iy;
const SEPARATOR = /\s*(?:,|;|\band\b)/iy;
const NONE = /^\s*none\b\s*(,?)\s*([^\n]*)/i;

/** Why `file` is not a file path a test can be found at, or "".
 * @param {string} file @returns {string} */
function fileError(file) {
  if (/[<>]/.test(file)) return `"${file}" is a placeholder, not a file`;
  if (file.startsWith("/") || /^[A-Za-z]:/.test(file))
    return `"${file}" is an absolute path: give the path from the repository root`;
  if (file.split("/").includes("..")) return `"${file}" leaves the repository`;
  return /[\p{L}\p{N}]/u.test(file) ? "" : `"${file}" is not a file`;
}

/** The named tests after `unit test:`: `rest` read as `<kind> <file>` entries, one after another,
 * split by a comma, a semicolon or "and". @param {string} rest @returns {DesignTests} */
function readTests(rest) {
  /** @type {NamedTest[]} */
  const tests = [];
  let at = 0;
  for (;;) {
    ENTRY.lastIndex = at;
    const m = ENTRY.exec(rest);
    if (!m) break;
    const file = (m[2] ?? "").replace(/^\.\//, "").replace(/[.:)]+$/, "");
    const bad = fileError(file);
    if (bad) return { form: "bad", why: bad };
    tests.push({ kind: /** @type {NamedTest["kind"]} */ ((m[1] ?? "").toLowerCase()), file });
    SEPARATOR.lastIndex = ENTRY.lastIndex;
    if (!SEPARATOR.exec(rest)) break;
    at = SEPARATOR.lastIndex;
  }
  if (tests.length > 0) return { form: "tests", tests };
  return { form: "bad", why: `"unit test:" is not followed by new, changed, existing or none` };
}

/**
 * The unit test a "Test and proof" line names: the files with their kind, the reason for none,
 * `absent` when the line has no `unit test:`, `bad` (with why) for a wrong form. The reason of
 * none runs to the end of its sentence or line and must hold a real word.
 * @param {unknown} text @returns {DesignTests}
 */
export function parseDesignTests(text) {
  const line = typeof text === "string" ? text : "";
  const head = HEAD.exec(line);
  if (!head) return { form: "absent" };
  const rest = line.slice(head.index + head[0].length);
  const none = NONE.exec(rest);
  if (!none) return readTests(rest);
  const reason =
    (none[2] ?? "")
      .split(/\.(?:\s|$)/)[0]
      ?.replace(/<[^>]*>/g, "")
      .trim() ?? "";
  if (!none[1] || !/[\p{L}\p{N}]/u.test(reason))
    return { form: "bad", why: `"unit test: none" has no reason after a comma` };
  return { form: "none", reason };
}

/**
 * Why a new "Test and proof" line does not name its unit test, or null: the refusal shows the
 * form. Only a line given to the design tool is checked; a saved Design never is.
 * @param {string} label the line's label @param {string} text @returns {string | null}
 */
export function unitTestLineError(label, text) {
  const r = parseDesignTests(text);
  if (r.form === "tests" && r.tests.length > MAX_UNIT_TESTS)
    return `the line "${label}" names ${r.tests.length} unit tests; a QA or Review record carries at most ${MAX_UNIT_TESTS} (one entry each): name the ${MAX_UNIT_TESTS} that prove the change.`; // prettier-ignore
  if (r.form === "tests" || r.form === "none") return null;
  const what = r.form === "bad" ? `names its unit test in a wrong form (${r.why})` : "does not name its unit test"; // prettier-ignore
  return `the line "${label}" ${what}: write "${UNIT_TEST_FORM}" (several files: "unit test: new <file>, changed <file>"), or "${UNIT_TEST_NONE}" when no unit test fits (a text-only change, a project with no tests). A bug the tests missed needs a new or changed test.`;
}

const TEST_LABEL = DESIGN_LINES.find((l) => l.id === "test")?.label ?? "Test and proof";

/**
 * The "Test and proof" line of a published Design comment (ui/lib/issue-texts.js renderDesign:
 * `- **Test and proof:** <text>`, its next lines indented), or null when the body has none.
 * @param {unknown} body @returns {string | null}
 */
export function testLineOf(body) {
  if (typeof body !== "string") return null;
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const start = `- **${TEST_LABEL}:**`;
  const at = lines.findIndex((l) => l.startsWith(start));
  if (at < 0) return null;
  const more = [];
  for (const l of lines.slice(at + 1)) {
    if (l.trim() !== "" && !/^\s/.test(l)) break;
    more.push(l.trim());
  }
  return [(lines[at] ?? "").slice(start.length).trim(), ...more].join("\n").trim();
}
