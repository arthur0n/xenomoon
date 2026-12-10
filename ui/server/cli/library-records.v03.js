// OKF v0.3 half of the records CLI (#76): `migrate --v03 [--dry-run] [root...]`, which runs
// migrateLibraryV03 over each root and prints what changed. The link fields amend/supersede
// write live in features/library/record-ops.js; library-records.js parses argv and calls this.
import { migrateLibraryV03 } from "../features/library/library-migrate.js";

/**
 * `migrate --v03`: rewrite each root OKF v0.2 → v0.3, print each file's changes, then the
 * problems. A root with a problem is written not at all; so is every root under `dryRun`.
 * @param {string[]} roots @param {{ dryRun: boolean, shown: (f: string) => string }} o
 * @returns {number}  the exit code: 1 when any root has a problem
 */
export function runMigrateV03(roots, { dryRun, shown }) {
  let problems = 0;
  for (const base of roots) {
    const out = migrateLibraryV03(base, { dryRun });
    for (const c of out.changes) console.log(`${shown(base)}/${c.file}: ${c.changes.join("; ")}`);
    for (const p of out.problems) console.error(`✗ ${shown(base)}/${p}`);
    problems += out.problems.length;
    const what = out.wrote ? "written" : out.problems.length ? "nothing written" : "not written";
    console.log(`v0.3 ${shown(base)}: ${out.changes.length} files to change, ${what}`);
  }
  if (dryRun) console.log("dry run: nothing written");
  return problems ? 1 : 0;
}
