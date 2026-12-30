// One line of `npm run doctor` (#343): its mark and how the lines are printed. A line says only
// what the check looked at; a line that cannot tell is "?": "could not check: what, and why".
// "?" never fails the check.
//   ✓ ok   ✗ hard fail (exit 1)   — warning   ? could not check
import { existsSync } from "node:fs";
import path from "node:path";

/** @typedef {{ ok: boolean, hard: boolean, label: string, unknown?: boolean }} Row */

/** The option that makes the run write nothing. */
export const READ_ONLY_FLAG = "--read-only";

/** The one reader of the read-only option, for `npm run doctor` and `xenomoon doctor` alike.
 * `--read-only` and `--read-only=true` ask for a run that writes nothing; any other argument
 * that looks like it (`--read-only=false`, `--readonly`, `--read_only`) is refused before
 * anything is resolved or written, so a typo never becomes a writing run.
 * `npm run doctor <folder> --read-only` without `--` does not hand the word on: npm keeps it and
 * sets `npm_config_read_only` (npm 11), so that variable counts as the option too. npm writes
 * a false value as an empty text (@npmcli/config lib/set-envs.js), so `--read-only=false` and
 * `--no-read-only` arrive as "": refused like a typo. Only an absent variable means "not asked".
 * @param {string[]} argv @param {Record<string, string | undefined>} [env]
 * @returns {{ readOnly: boolean } | { refuse: string }} */
export function readOnlyFlag(argv, env = process.env) {
  const npmFlag = env["npm_config_read_only"];
  if (npmFlag !== undefined && npmFlag !== "true")
    return { refuse: `doctor: "--read-only=${npmFlag || "false"}" is not an option — write ${READ_ONLY_FLAG} for a run that writes nothing. Nothing was checked.` }; // prettier-ignore
  let readOnly = npmFlag === "true";
  for (const a of argv) {
    if (a === READ_ONLY_FLAG || a === `${READ_ONLY_FLAG}=true`) readOnly = true;
    else if (/^--read[-_]?only/i.test(a))
      return { refuse: `doctor: "${a}" is not an option — write ${READ_ONLY_FLAG} for a run that writes nothing. Nothing was checked.` }; // prettier-ignore
  }
  return { readOnly };
}

/** The reason a read-only run gives for a check that would write. @param {string} what */
export const writesWhy = (what) => `${what}, and a ${READ_ONLY_FLAG} run writes nothing`;

/** A "could not check" line. @param {string} what @param {string} why @returns {Row} */
export function unchecked(what, why) {
  return { ok: false, hard: false, unknown: true, label: `could not check ${what}: ${why}` };
}

/** The mark of a line. @param {Row} row */
export function markOf(row) {
  if (row.unknown) return "?";
  return row.ok ? "✓" : row.hard ? "✗" : "—";
}

/** Print the lines; returns how many hard checks failed ("?" never counts).
 * @param {Row[]} rows @param {(line: string) => void} log @returns {number} */
export function printRows(rows, log) {
  let hardFails = 0;
  for (const r of rows) {
    log(`  ${markOf(r)} ${r.label}`);
    if (!r.ok && r.hard && !r.unknown) hardFails += 1;
  }
  return hardFails;
}

/** The hub's own rule for a project folder (config.js PROJECT_FOUND): its project file, or the
 * repo list of a project of several repos. @param {string} dir @param {string} projectFile
 * @param {(dir: string) => unknown} loadWorkspace @returns {Row} */
export function projectPresentRow(dir, projectFile, loadWorkspace) {
  if (existsSync(path.join(dir, projectFile)))
    return { ok: true, hard: true, label: `${projectFile} present` };
  try {
    if (loadWorkspace(dir) !== null)
      return { ok: true, hard: true, label: "a project of several repos (.xenomoon/workspace.json)" }; // prettier-ignore
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return { ok: false, hard: true, label: `no ${projectFile}, and the repo list .xenomoon/workspace.json is broken: ${why}` }; // prettier-ignore
  }
  return { ok: false, hard: true, label: `no ${projectFile} and no repo list (.xenomoon/workspace.json) in ${dir}` }; // prettier-ignore
}

/** Whether `version` (x.y.z) meets one comparator set (`>=24 <26`, `^24.1`, `~24.2.0`, `24.x`).
 * Null when a part cannot be read. @param {number[]} v @param {string} set @returns {boolean | null} */
function meetsSet(v, set) {
  const parts = set.trim().split(/\s+/).filter(Boolean);
  for (const raw of parts.length ? parts : ["*"]) {
    const r = meetsOne(v, raw);
    if (r !== true) return r;
  }
  return true;
}

/** The relational operators, by the comparison of the version with the bound. */
const RELATIONS = /** @type {Record<string, (c: number) => boolean>} */ ({
  ">=": (c) => c >= 0,
  ">": (c) => c > 0,
  "<=": (c) => c <= 0,
  "<": (c) => c < 0,
});

/** Whether `v` meets one comparator; null when it cannot be read. @param {number[]} v
 * @param {string} raw @returns {boolean | null} */
function meetsOne(v, raw) {
  const m = /^(\^|~|>=|<=|>|<|=)?v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/.exec(raw);
  if (!m) return null;
  const op = m[1] ?? "";
  const want = [m[2], m[3], m[4]].map((x) => (x === undefined || /[xX*]/.test(x) ? null : Number(x))); // prettier-ignore
  const fixed = want.filter((x) => x !== null).length;
  const lo = want.map((x) => x ?? 0);
  const c = (v[0] ?? 0) - (lo[0] ?? 0) || (v[1] ?? 0) - (lo[1] ?? 0) || (v[2] ?? 0) - (lo[2] ?? 0);
  const rel = RELATIONS[op];
  if (rel) return rel(c);
  if (c < 0 && op !== "") return false;
  return prefixMatches(v, lo, Math.min(keptParts(op, lo, fixed), fixed));
}

/** How many leading parts must match: all fixed ones for = (or none), the major for ^ (above
 * 0), the major and minor for ~. @param {string} op @param {number[]} lo @param {number} fixed */
function keptParts(op, lo, fixed) {
  if (op === "~") return Math.min(fixed, 2);
  if (op !== "^") return fixed;
  return lo[0] ? 1 : lo[1] ? 2 : 3;
}

/** @param {number[]} v @param {number[]} lo @param {number} n */
const prefixMatches = (v, lo, n) => v.slice(0, n).every((x, i) => x === lo[i]);

/** Whether the Node `version` meets an engines range (`||` alternatives). Null when the range
 * cannot be read. @param {string} version @param {string} range @returns {boolean | null} */
export function nodeMeets(version, range) {
  const v = version.replace(/^v/, "").split(".").map(Number);
  let unreadable = false;
  for (const set of range.split("||")) {
    const r = meetsSet(v, set);
    if (r === true) return true;
    if (r === null) unreadable = true;
  }
  return unreadable ? null : false;
}

/** The Node line: this Node against the full engines range of the framework and of each repo
 * of the project. @param {string} version @param {{ where: string, range: string | null }[]} ranges
 * @returns {Row} */
export function nodeRow(version, ranges) {
  const set = ranges.filter((r) => r.range);
  if (!set.length)
    return { ok: true, hard: false, label: `node ${version} (no engines range set)` };
  const results = set.map((r) => ({ ...r, ok: nodeMeets(version, r.range ?? "") }));
  const bad = results.filter((r) => r.ok === false);
  const odd = results.filter((r) => r.ok === null);
  const list = results.map((r) => `${r.where} wants ${r.range}`).join(", ");
  if (bad.length)
    return { ok: false, hard: false, label: `node ${version} does not meet ${bad.map((r) => `${r.where} (${r.range})`).join(", ")} — change node` }; // prettier-ignore
  if (odd.length) return unchecked(`node ${version}`, `the range cannot be read: ${odd.map((r) => `${r.where} (${r.range})`).join(", ")}`); // prettier-ignore
  return { ok: true, hard: false, label: `node ${version} (${list})` };
}
