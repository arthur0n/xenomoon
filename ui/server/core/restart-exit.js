// The exit of the restart path ("apply & restart"): run the shutdown steps (Hermes gateway,
// Codex broker sweep, …) first, then exit 87 under the supervisor or respawn a detached copy
// and exit 0. Idempotent: the server's close() callback and the watchdog both call it.

/**
 * @typedef {object} RestartExitDeps
 * @property {() => Promise<unknown>} runShutdown
 * @property {boolean} supervised true under `npm run start-project` (XENOMOON_SUPERVISED)
 * @property {() => void} respawn starts the detached copy of this server
 * @property {(code: number) => void} exit
 * @property {(fn: () => void, ms: number) => unknown} [hold] keeps the event loop alive meanwhile
 * @property {(handle: unknown) => void} [release]
 */

/** @param {RestartExitDeps} deps @returns {() => Promise<void>} */
export function makeRestartExit(deps) {
  const hold = deps.hold ?? ((fn, ms) => setInterval(fn, ms));
  const release =
    deps.release ??
    ((h) => {
      clearInterval(/** @type {ReturnType<typeof setInterval>} */ (h));
    });
  let gone = false;
  return async () => {
    if (gone) return;
    gone = true;
    // The server is closed by now and the shutdown step timers are unref'd: without a ref'd
    // handle Node could end the process with code 0 before exit(87) runs.
    const handle = hold(() => {}, 1000);
    try {
      await deps.runShutdown();
    } catch {
      // runShutdown never rejects; an exit still follows if it ever does.
    } finally {
      release(handle);
    }
    if (deps.supervised) {
      deps.exit(87);
      return;
    }
    deps.respawn();
    deps.exit(0);
  };
}
