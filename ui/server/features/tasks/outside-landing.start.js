// The outside landing loop (#191): at boot and every 5 minutes one round — the sweep moves the
// landed issues to Proof, then the due Proofs are delivered. The timer is unref'd and stopped by
// `stop`; every reader, clock and timer is handed in (project-server.js wires the real ones).
import { buildOutsideOf, makeLandingCheckAsync, sweepLandings } from "./outside-landing.js";
import { makeProofDelivery } from "./outside-landing.proof.js";
import { deployedOf } from "./proof-run.deploy.js";
import { recordProofStart, writeProofRun } from "./tasks-store.proof-run.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./outside-landing.js").OutsideLand} OutsideLand */
/** @typedef {import("./outside-landing.js").AsyncGit} AsyncGit */
/** @typedef {import("./outside-landing.proof.js").ProofTarget} ProofTarget */

/** How often the sweep runs. */
export const SWEEP_EVERY_MS = 5 * 60_000;

/**
 * @typedef {{
 *   projectDir: string,
 *   readTasks: () => Task[],
 *   landOutside: (land: OutsideLand) => { list: Task[], info: string } | { skipped: string },
 *   broadcast: (obj: { type: "tasks", tasks: Task[] }) => void,
 *   sessions: () => ProofTarget[],
 *   startSession: () => ProofTarget,
 *   paused: () => boolean,
 *   git?: AsyncGit,
 *   gh?: AsyncGit,
 *   buildOutside?: () => boolean,
 *   now?: () => number,
 *   deployed?: (issue: string) => Promise<boolean>,
 *   writeRun?: import("./outside-landing.proof.js").WriteRun,
 *   recordStart?: import("./outside-landing.proof.js").RecordStart,
 *   timers?: Timers,
 *   log?: (line: string) => void,
 *   postRecords?: () => string[],
 * }} LandingLoopDeps
 */
/** @typedef {{ setInterval: (fn: () => void, ms: number) => { unref?: () => unknown }, clearInterval: (t: unknown) => void }} Timers */

/** Starts the loop: one round now, then one every SWEEP_EVERY_MS. git runs without blocking the
 * server; a round still running when the timer fires is skipped (rounds never overlap). A round
 * that throws is logged and the next one runs. Returns `round` (one round now) and `stop`.
 * @param {LandingLoopDeps} deps */
export function startOutsideLanding(deps) {
  const log =
    deps.log ??
    ((line) => {
      console.warn(`[outside-landing] ${line}`);
    });
  /** @type {Timers} */
  const timers = deps.timers ?? {
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (t) => {
      clearInterval(/** @type {ReturnType<typeof setInterval>} */ (t));
    },
  };
  const deliver = makeProofDelivery({
    sessions: deps.sessions,
    startSession: deps.startSession,
    now: deps.now ?? Date.now,
    paused: deps.paused,
    log: deps.log,
    // A proof built in the hub (#241): the deploy read, the board read again, the run written.
    deployed: deps.deployed ?? deployedOf(deps.projectDir),
    readTasks: deps.readTasks,
    writeRun: deps.writeRun ?? writeProofRun,
    recordStart: deps.recordStart ?? recordProofStart,
    broadcast: deps.broadcast,
  });
  let running = false;
  const round = async () => {
    if (running) {
      log("round skipped: the last round is still running");
      return;
    }
    running = true;
    try {
      // Each client record of an open flow with no comment yet gets one first (#294).
      for (const line of deps.postRecords?.() ?? []) log(line);
      const check = makeLandingCheckAsync({ projectDir: deps.projectDir, git: deps.git, gh: deps.gh, fetched: new Map() }); // prettier-ignore
      const list = await sweepLandings({
        readTasks: deps.readTasks,
        check,
        landOutside: deps.landOutside,
        broadcast: deps.broadcast,
        buildOutside: deps.buildOutside ?? buildOutsideOf(deps.projectDir),
        log: deps.log,
      });
      await deliver(list);
    } catch (e) {
      log(`round failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      running = false;
    }
  };
  void round();
  const timer = timers.setInterval(() => void round(), SWEEP_EVERY_MS);
  timer.unref?.();
  return {
    round,
    stop: () => {
      timers.clearInterval(timer);
    },
  };
}
