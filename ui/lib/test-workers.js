// The numbers of the convention "Test runs share one machine" (#336), in one place: the
// framework's own test run (ui/server/cli/test-concurrency.js), the review prompt
// (ui/server/mcp-tools/codex-prompts.js) and the health check (ui/server/cli/doctor-test-workers.js)
// all read them. The rule text is plugin/skills/test-runs/SKILL.md.

/** The most test workers one run may use on a big machine. Several sessions run their test gates
 * at once on one machine; uncapped runs pushed the load so high that slow tests went over their
 * time limits from load, not from a bug. */
export const TEST_WORKERS = 4;

/** From this many cores up the cap applies; a smaller machine (a CI runner) keeps the runner's
 * default. */
export const CAP_FROM_CORES = 8;

/** The worker cap for a machine with `cores` cores, or null when the runner's default is kept.
 * @param {number} cores @returns {number | null} */
export function testWorkerCap(cores) {
  return cores >= CAP_FROM_CORES ? TEST_WORKERS : null;
}
