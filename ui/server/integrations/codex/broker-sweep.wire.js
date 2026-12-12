// When the project server sweeps the Codex brokers of its folder: once after it starts
// listening, and as a shutdown step (SIGINT/SIGTERM, and the restart path through
// runShutdown). Never per session close. Both also stop the brokers of removed folders (alsoGone,
// #170). What the sweep stops, and when it keeps the brokers
// because a live Claude process works in the folder, is decided in broker-sweep.js.
import { sweepProjectBrokers } from "./broker-sweep.js";
import { registerShutdownStep } from "../../core/shutdown.js";

// The stop sweep must finish inside one shutdown step (DEFAULT_STEP_TIMEOUT_MS, 1500 ms), so
// its SIGTERM grace is shorter than the start sweep's, and one overall deadline bounds the whole
// sweep (ps and lsof timeouts, the wait, SIGKILL): when the deadline comes first, SIGKILL is sent
// at the deadline. The start sweep keeps the longer defaults.
export const STOP_GRACE_MS = 1000;
export const STOP_DEADLINE_MS = 1400;

/**
 * @typedef {object} WireDeps
 * @property {typeof sweepProjectBrokers} [sweep]
 * @property {(name: string, step: () => unknown) => unknown} [register]
 * @property {(line: string) => void} [log]
 */

/** Run one sweep; log one line when brokers were stopped or kept, or when it failed. Never
 * rejects. @param {string} projectDir @param {"start" | "stop"} when
 * @param {Required<WireDeps>} d @param {import("./broker-sweep.js").SweepDeps} [deps] */
async function sweepOnce(projectDir, when, d, deps) {
  try {
    const r = await d.sweep(projectDir, deps);
    if (r.outcome !== "none") d.log(`codex: ${when} broker sweep ${r.outcome}: ${r.reason}`);
    return r;
  } catch (e) {
    d.log(`codex: ${when} broker sweep failed: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** Register the stop sweep as a shutdown step and start the start sweep without waiting.
 * Returns the start sweep's promise (it never rejects).
 * @param {string} projectDir @param {WireDeps} [deps] */
export function wireBrokerSweep(projectDir, deps = {}) {
  /** @type {Required<WireDeps>} */
  const d = {
    sweep: deps.sweep ?? sweepProjectBrokers,
    register: deps.register ?? registerShutdownStep,
    log:
      deps.log ??
      ((line) => {
        console.log(line);
      }),
  };
  d.register("codex-broker-sweep", () =>
    sweepOnce(projectDir, "stop", d, {
      graceMs: STOP_GRACE_MS,
      deadlineMs: STOP_DEADLINE_MS,
      alsoGone: true,
    }),
  );
  return sweepOnce(projectDir, "start", d, { alsoGone: true });
}
