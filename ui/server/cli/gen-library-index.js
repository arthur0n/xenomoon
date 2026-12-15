// Library kind-index generator — each `library/<kind>/index.md` is BUILT from the records'
// frontmatter, never hand-edited (#24). Default mode checks: exits 1 when an index drifts or a
// record has no / bad frontmatter. Wired into `npm run validate`. Usage: `[--write] [root...]`.
// Roots default to plugin/library + domains/*/plugin/library, plus the repo's own docs/library
// when it exists (#199); pass a project's .claude/library to check that one instead.
import { existsSync } from "node:fs";
import path from "node:path";
import { REPO, defaultRoots, checkRoots } from "../features/library/library-io.js";
import { clientLibraryRoot } from "../features/library/project-library.js";

/**
 * The roots to check: the arguments, else the shipped roots plus `<repo>/docs/library` when it
 * exists. `defaultRoots` stays the shipped set: install-capabilities.js ships exactly those.
 * @param {string[]} args  root arguments (no flags) @param {string} [repo]
 */
export function indexRoots(args, repo = REPO) {
  if (args.length) return args.map((a) => path.resolve(a));
  const own = clientLibraryRoot(repo);
  return existsSync(own) ? [...defaultRoots(repo), own] : defaultRoots(repo);
}

/**
 * Check (or with `--write` regenerate) the indexes; prints the result, returns the exit code.
 * @param {string[]} argv  the CLI arguments @param {string} [repo]
 */
export function runIndex(argv, repo = REPO) {
  const write = argv.includes("--write");
  const roots = indexRoots(
    argv.filter((a) => !a.startsWith("--")),
    repo,
  );
  const { errors, wrote, indexes, records } = checkRoots(roots, write);
  for (const w of wrote) console.log(`wrote ${w}`);
  if (errors.length) {
    console.error(`✗ library: ${errors.length} problem(s):`);
    for (const e of errors) console.error(`    ${e}`);
    return 1;
  }
  console.log(`ok  library: ${records} records, ${indexes} kind indexes in sync`);
  return 0;
}

if (import.meta.main === true) process.exitCode = runIndex(process.argv.slice(2));
