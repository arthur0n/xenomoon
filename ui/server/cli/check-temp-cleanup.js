// check:temp-cleanup — a test never leaves a temp folder behind (#289).
// 1. Every test, test helper, fixture and check file under ui (its name holds `test`, `fixture` or
//    `.check.`; the files git knows plus new untracked ones) makes a folder in the system temp
//    folder only with testTempDir(prefix) from ui/lib/test-temp-dir.js, which deletes it when the
//    run ends. A direct mkdtemp / mkdtempSync call whose first argument names tmpdir(), TMPDIR or
//    /tmp is refused, whatever delete code the file has. A folder made inside another folder passes.
//    A text check: comments and the inside of strings are not read as code.
// 2. The temp-folder rule sentence for agent runs stands in each of TEMP_RULE.files
//    (whitespace collapsed). `--no-rule` skips this part.
// `--root <dir>` checks another git repo instead of this one (the CLI's own test uses it).
//   node ui/server/cli/check-temp-cleanup.js [--root <dir>] [--under <dir>] [--no-rule]   # exit 1 on any hit
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { maskSource } from "./check-plugin-paths.js";

/** The helper every test calls instead of a direct mkdtemp. */
export const HELPER = "ui/lib/test-temp-dir.js";
const FIX = `call testTempDir(prefix) from ${HELPER} (it deletes the folder when the run ends)`;

/** The rule sentence for agent runs and the three files that must carry it word for word. */
export const TEMP_RULE = {
  sentence:
    "Temp files: make one folder per run with mktemp -d /tmp/xm<issue>-<word>.XXXXXX, keep every temp file in it, and delete it with rm -r before the run ends, pass or fail; never delete a folder you did not make.",
  files: [
    "plugin/skills/caveman-forge/SKILL.md",
    "ui/orchestrator-spine.md",
    "ui/server/mcp-tools/kimi-tool.js",
  ],
};

/** `arg` is where the call's first argument sits in the source ([start, end)).
 * @typedef {{ file: string, line: number, text: string, arg: [number, number] }} TempLeak */

const CALL = /(?<![\w$])mkdtemp(?:Sync)?\s*\(/g;
const SYSTEM_TEMP = /tmpdir\s*\(\s*\)|TMPDIR|\/tmp(?![\w-])/;
const CODE = /\.(?:m?js|jsx)$/;
const NAME = /test|fixture|\.check\./;

/** Is this repo-relative path a file the leak check reads? @param {string} rel */
export function isScanned(rel) {
  return rel !== HELPER && CODE.test(rel) && NAME.test(path.posix.basename(rel));
}

/** The text of the first argument of the call whose `(` is at `open` (masked code gives the
 * nesting; the source gives the text). @param {string} src @param {string} masked @param {number} open */
function firstArgument(src, masked, open) {
  let depth = 0;
  for (let k = open; k < masked.length; k++) {
    const c = masked[k];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    if (depth === 0 || (depth === 1 && c === ",")) return src.slice(open + 1, k);
  }
  return src.slice(open + 1);
}

/** Every direct mkdtemp call of one file whose folder lands in the system temp folder.
 * Pure: the file name is only copied into the hits. @param {string} file @param {string} text
 * @returns {TempLeak[]} */
export function findTempLeaks(file, text) {
  const { masked } = maskSource(text);
  const lines = text.split("\n");
  /** @type {TempLeak[]} */
  const hits = [];
  for (const m of masked.matchAll(CALL)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const first = firstArgument(text, masked, open);
    if (!SYSTEM_TEMP.test(first)) continue;
    const line = text.slice(0, m.index).split("\n").length;
    const arg = /** @type {[number, number]} */ ([open + 1, open + 1 + first.length]);
    hits.push({ file, line, text: lines[line - 1]?.trim() ?? "", arg });
  }
  return hits;
}

/** The files of TEMP_RULE that lack the sentence (whitespace collapsed); a file that cannot
 * be read lacks it. @param {(rel: string) => string | null} read @returns {string[]} */
export function findMissingRule(read) {
  const flat = (/** @type {string} */ s) => s.replace(/\s+/g, " ");
  const want = flat(TEMP_RULE.sentence);
  return TEMP_RULE.files.filter((rel) => !flat(read(rel) ?? "").includes(want));
}

/** Run both parts over the given files. `files` are repo-relative; `under` keeps only the files
 * in that folder; `rule: false` skips the rule part.
 * @param {{ files: string[], read: (rel: string) => string | null, under?: string, rule?: boolean }} o
 * @returns {{ scanned: number, leaks: TempLeak[], missing: string[] }} */
export function runCheck({ files, read, under = "", rule = true }) {
  const dir = under.replace(/\/+$/, "");
  const scanned = files.filter((f) => isScanned(f) && (!dir || f.startsWith(`${dir}/`)));
  const leaks = scanned.flatMap((f) => findTempLeaks(f, read(f) ?? ""));
  return { scanned: scanned.length, leaks, missing: rule ? findMissingRule(read) : [] };
}

/** The files under ui git knows, plus new ones it does not ignore. @param {string} root */
export function gitFiles(root) {
  const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "ui"], { cwd: root, encoding: "utf8" }); // prettier-ignore
  return out.split("\0").filter(Boolean);
}

function main() {
  const args = process.argv.slice(2);
  /** @param {string} flag @returns {string | undefined} the value after `flag` */
  const opt = (flag) => (args.includes(flag) ? (args[args.indexOf(flag) + 1] ?? "") : undefined);
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const root = path.resolve(opt("--root") ?? repoRoot);
  const under = opt("--under") ?? "";
  /** @param {string} rel */
  const read = (rel) => {
    try {
      return readFileSync(path.join(root, rel), "utf8");
    } catch {
      return null;
    }
  };
  const r = runCheck({ files: gitFiles(root), read, under, rule: !args.includes("--no-rule") });
  for (const h of r.leaks) console.error(`✗ ${h.file}:${h.line}: a temp folder made in the system temp folder: ${h.text}\n    ${FIX}`); // prettier-ignore
  for (const f of r.missing) console.error(`✗ ${f}: the temp-folder rule sentence is missing:\n    ${TEMP_RULE.sentence}`); // prettier-ignore
  if (r.leaks.length || r.missing.length) {
    console.error(`✗ temp-cleanup: ${r.leaks.length} direct temp folder(s), ${r.missing.length} file(s) without the rule`); // prettier-ignore
    process.exit(1);
  }
  console.log(
    `✓ temp-cleanup: ${r.scanned} test files, every temp folder goes through testTempDir`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
