// One awaited shutdown path for the project server. Cleanup code registers a named step; on
// SIGINT/SIGTERM every step runs once, in registration order, each awaited and bounded by a
// timeout, and then the process exits. A step that throws or times out is logged and the next
// step still runs. `runShutdown()` runs the same steps for a planned exit (the restart path)
// and leaves the exit to its caller.
//
// Node removes a signal's default termination as soon as one listener for it exists, so the
// signal handler here must exit explicitly. The listeners are installed on the first
// registration only: a server that registers nothing keeps Node's default signal behaviour.
//
// Budget: `stop_server` sends SIGTERM and forces SIGKILL after about 5 s, so the default per-step
// timeout keeps two or three steps inside that window.

/** @typedef {() => unknown} ShutdownStep */
/** @typedef {{ name: string, outcome: "ok" | "error" | "timeout", error?: string }} StepResult */
/**
 * @typedef {object} ShutdownOptions
 * @property {{ once(event: string, fn: () => void): unknown }} [proc] signal source (process)
 * @property {(code: number) => void} [exit] called after the steps on a signal
 * @property {number} [stepTimeoutMs] the most one step may take
 * @property {(line: string) => void} [log] where a failed or slow step is reported
 */

export const DEFAULT_STEP_TIMEOUT_MS = 1500;
const SIGNALS = /** @type {const} */ (["SIGINT", "SIGTERM"]);

/** Resolve with the step's outcome; never rejects.
 * @param {string} name @param {ShutdownStep} step @param {number} timeoutMs
 * @returns {Promise<StepResult>} */
async function runStep(name, step, timeoutMs) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {Promise<StepResult>} */
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve({ name, outcome: "timeout" });
    }, timeoutMs);
    timer.unref();
  });
  /** @type {Promise<StepResult>} */
  const work = (async () => {
    try {
      await step();
      return { name, outcome: "ok" };
    } catch (e) {
      return { name, outcome: "error", error: e instanceof Error ? e.message : String(e) };
    }
  })();
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Build a shutdown path bound to one signal source and one exit function.
 * @param {ShutdownOptions} [opts] */
export function createShutdown(opts = {}) {
  const proc = opts.proc ?? process;
  const exit =
    opts.exit ??
    ((code) => {
      process.exit(code);
    });
  const stepTimeoutMs = opts.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
  const log =
    opts.log ??
    ((line) => {
      console.warn(line);
    });
  /** @type {Map<string, ShutdownStep>} */
  const steps = new Map();
  /** @type {Promise<StepResult[]> | null} */
  let running = null;
  let installed = false;

  /** Run every registered step once; a second call gets the first call's promise.
   * @returns {Promise<StepResult[]>} */
  function runShutdown() {
    running ??= (async () => {
      /** @type {StepResult[]} */
      const results = [];
      for (const [name, step] of steps) {
        const result = await runStep(name, step, stepTimeoutMs);
        if (result.outcome === "timeout") log(`shutdown: step ${name} timed out`);
        if (result.outcome === "error") log(`shutdown: step ${name} failed: ${result.error}`);
        results.push(result);
      }
      return results;
    })();
    return running;
  }

  const onSignal = () => {
    void runShutdown().then(() => {
      exit(0);
    });
  };

  /** Install the SIGINT/SIGTERM listeners; idempotent. */
  function install() {
    if (installed) return;
    installed = true;
    for (const sig of SIGNALS) proc.once(sig, onSignal);
  }

  /** Register a named step (a later one with the same name replaces it) and install the
   * listeners. Returns a function that removes the step.
   * @param {string} name @param {ShutdownStep} step */
  function registerShutdownStep(name, step) {
    steps.set(name, step);
    install();
    return () => {
      if (steps.get(name) === step) steps.delete(name);
    };
  }

  return { registerShutdownStep, runShutdown, install };
}

const processShutdown = createShutdown();
export const registerShutdownStep = processShutdown.registerShutdownStep;
export const runShutdown = processShutdown.runShutdown;
