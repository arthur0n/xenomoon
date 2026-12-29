// `issuekit record --kind qa|review` with a pass verdict (#241): the unit tests the Design names on its
// "Test and proof" line (ui/lib/design-tests.js) must be in the judged work folder, a QA pass must say
// each "ran green" and a Review pass that each "covers the change" (the `unitTest` field,
// ui/lib/issue-kinds.gate.js UNIT_TEST_WORDS). A Design with "unit test: none, <reason>", an old Design
// without the form and an issue with no Design need nothing. A test that moved to another file is
// given as `<new file> — <word> — instead of <Design file>: <why>`: no new Design.
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { parseDesignTests, testLineOf } from "../../lib/design-tests.js";
import { NO_UNIT_TEST, UNIT_TEST_WORDS } from "../../lib/issue-kinds.gate.js";
import { kindOf as fileKind } from "./issuekit-commit.split.js";
import { clean } from "../../lib/issue-texts.js";
import { findOpenFlow } from "../../lib/flow-key.js";
import { issueKeyOf, resolveRepo, str } from "./issuekit-lib.js";

/** @typedef {import("../../lib/types.js").Task} Task */
/** Where the named tests are looked for: the git root of the folder the record judged; in a
 * workspace of several repos, `own` is its child's name and `others` the other children (a Design
 * file starting with one of them belongs to that repo and is checked by that repo's record).
 * @typedef {{ root: string, own: string | null, others: string[] }} TestScope */
/** @typedef {{ kind: string, fields: Record<string, unknown>, issue: string, board: () => Task[],
 *   readDesign: () => { body?: string | null } | { error: string }, scope: () => TestScope,
 *   exists?: (file: string) => boolean }} UnitTestInput */

const PASS = Object.freeze({ qa: "PASS", review: "pass" });

/** A file as the check compares it: no leading `./`. @param {string} f */
const norm = (f) => f.replace(/^\.\//, "");

/** One `unitTest` entry read back: the file, and the Design file it stands for when moved.
 * @param {unknown} e @returns {{ file: string, instead: string | null }} */
function entryOf(e) {
  const m = /^(\S+) — .*?(?: — instead of (\S+): \S.*)?$/.exec(clean(e));
  return { file: norm(m?.[1] ?? ""), instead: m?.[2] ? norm(m[2]) : null };
}

/** Whether issue `issue` is on the small route (#324) of `board`. @param {Task[]} board
 * @param {string} issue */
export const isSmall = (board, issue) =>
  findOpenFlow(board, issueKeyOf(issue))?.flow?.route === "small";

/** The "Test and proof" line of the issue's Design: the open flow task's on the board, else the
 * Design comment on the issue. `null` when the issue has no Design; `{ error }` when GitHub cannot
 * be read. @param {UnitTestInput} a @returns {string | null | { error: string }} */
function designLine(a) {
  const local = findOpenFlow(a.board(), issueKeyOf(a.issue))?.flow?.design?.lines?.test; // the board key (#265)
  if (typeof local === "string") return local;
  const r = a.readDesign();
  if ("error" in r) return { error: r.error };
  return r.body ? testLineOf(r.body) : null;
}

/** Is the project's board about the issues of `repo`? The board keys an issue by its number only,
 * so with `--repo` naming another repository its Design is not used (the issue's Design comment
 * is read instead). A project repo that cannot be resolved counts as another one.
 * @param {import("./issuekit-lib.js").Flags} flags @param {string} cwd @param {string} repo @returns {boolean} */
export function boardIsOf(flags, cwd, repo) {
  if (str(flags.repo) === undefined) return true;
  try {
    return resolveRepo({ ...flags, repo: false }, cwd).toLowerCase() === repo.toLowerCase();
  } catch {
    return false;
  }
}

/** Why `file` (as named, from `root`) is not a regular file inside the real `root`, or null: "missing",
 * else the reason (an absolute path, a path or link that leads outside, not a regular file).
 * @param {string} root @param {string} file @returns {string | null} */
export function fileProblem(root, file) {
  if (path.isAbsolute(file)) return "it is an absolute path";
  let real;
  let top;
  try {
    top = realpathSync(root);
    real = realpathSync(path.join(root, file));
  } catch {
    return "missing";
  }
  const rel = path.relative(top, real);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return "it leads outside that folder"; // prettier-ignore
  return statSync(real).isFile() ? null : "it is not a regular file";
}

/** The Design file `file` as this record checks it: null when it belongs to another repo of the
 * workspace, else its path from the root (its repo name taken off). @param {string} file
 * @param {TestScope} s @returns {string | null} */
function scoped(file, s) {
  const [first, ...rest] = file.split("/");
  if (rest.length === 0 || !first) return file;
  if (s.others.includes(first)) return null;
  return first === s.own ? rest.join("/") : file;
}

/**
 * Why a QA or Review pass is refused for its unit tests, or null. Only a pass of kind qa or review
 * whose Design names files is checked; every refusal says what is missing and how to repair it.
 * @param {UnitTestInput} a @returns {string | null}
 */
export function unitTestRefusal(a) {
  const word = UNIT_TEST_WORDS[/** @type {keyof typeof UNIT_TEST_WORDS} */ (a.kind)];
  if (!word || clean(a.fields.verdict) !== PASS[/** @type {keyof typeof PASS} */ (a.kind)])
    return null;
  const given = Array.isArray(a.fields.unitTest) ? a.fields.unitTest : [];
  const entries = given.filter((e) => !NO_UNIT_TEST.test(clean(e))).map(entryOf);
  const scope = () => a.scope();
  const problem = (/** @type {string} */ f) =>
    a.exists ? (a.exists(f) ? null : "missing") : fileProblem(scope().root, f);
  // The small route has no Design (#324): the pass names its unit test or says why none.
  if (isSmall(a.board(), a.issue)) {
    if (!given.length)
      return `#${a.issue} is on the small route, so this ${a.kind} pass names its unit test or says why there is none: give "unitTest": ["<file> — ${word}"] or ["none — <why>"].`;
    // A test file by the commit splitter's rule (issuekit-commit.split.js kindOf), not any file.
    const notTest = entries.find((e) => fileKind(e.file) !== "tests");
    if (notTest)
      return `${notTest.file} is not a test file (a .test. file, or one under tests/ or __tests__/): name the test, or give ["none — <why>"].`;
    return fileRefusal(entries, problem, scope(), word);
  }
  const line = designLine(a);
  if (line !== null && typeof line === "object")
    return `the Design of #${a.issue} could not be read to check its unit test (${line.error}): run it again.`;
  const named = parseDesignTests(line);
  if (named.form !== "tests") return null;
  const how = (/** @type {string} */ f) =>
    `give "unitTest": ["${f} — ${word}"]; if the test now lives in another file, ["<that file> — ${word} — instead of ${f}: <why>"]`;
  const s = scope();
  for (const t of named.tests) {
    const file = scoped(norm(t.file), s);
    if (file === null) continue;
    const e = entries.find((x) => (scoped(x.instead ?? x.file, s) ?? "") === file);
    if (!e)
      return `the Design names the unit test ${t.file} (${t.kind}) and this ${a.kind} pass does not say it ${word}: ${how(t.file)}.`;
  }
  return fileRefusal(entries, problem, s, word);
}

/** Every given file, plain or "instead of", must be a regular file inside the judged root: the
 * first that is not, said with how to repair it, or null.
 * @param {{ file: string, instead: string | null }[]} entries
 * @param {(file: string) => string | null} problem @param {TestScope} scope @param {string} word */
function fileRefusal(entries, problem, scope, word) {
  for (const e of entries) {
    const why = problem(scoped(e.file, scope) ?? e.file);
    if (why === "missing")
      return `the unit test ${e.file} is not in ${scope.root}: write it there, or name the file that now holds it with "<that file> — ${word} — instead of ${e.instead ?? e.file}: <why>".`;
    if (why)
      return `the unit test ${e.file} is not a file inside ${scope.root} (${why}): name a regular file in that folder by its path from there.`;
  }
  return null;
}
