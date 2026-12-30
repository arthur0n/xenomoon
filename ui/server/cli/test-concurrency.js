// Prints the worker flag of the framework's own `node --test` run (package.json `test:run`):
// `--test-concurrency=4` from 8 cores up, nothing below, so a small machine keeps node's default.
// Why the cap: several sessions run their test gates at once on one machine. Uncapped, each run
// starts one worker per core; the load went so high that slow tests went over their time limits
// from load, not from a bug. The numbers live in ui/lib/test-workers.js.
// NODE_OPTIONS does not take this flag, so the script prints it and the shell puts it in place.
//   node ui/server/cli/test-concurrency.js
//   node ui/server/cli/test-concurrency.js --cores=12   # a given core count, for its test only
import { availableParallelism } from "node:os";
import { pathToFileURL } from "node:url";
import { testWorkerCap } from "../../lib/test-workers.js";

/** The flag for a machine with `cores` cores, or "" when node's default is kept.
 * @param {number} [cores] @returns {string} */
export function concurrencyFlag(cores = availableParallelism()) {
  const cap = testWorkerCap(cores);
  return cap === null ? "" : `--test-concurrency=${cap}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const given = /^--cores=(\d+)$/.exec(process.argv[2] ?? "")?.[1];
  const flag = concurrencyFlag(given ? Number(given) : undefined);
  if (flag) console.log(flag);
}
