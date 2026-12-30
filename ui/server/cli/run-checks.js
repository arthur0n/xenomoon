// `node ui/server/cli/run-checks.js <name>`: runs `npm run <name>` (one of the three check
// bodies) with the env from checkEnv, so a hub session's variables do not change a result (#185).
// The full gate (validate) waits in the machine's gate queue through full-gate.js (#337).
// Exits with the child's code; a spawn error or a signal exit gives 1.
import { spawn as nodeSpawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkEnv } from "./check-env.js";

export const CHECK_SCRIPTS = Object.freeze(["validate:run", "test:run", "test:onboarding:run"]);
/** The check that is a full gate: it queues. */
export const FULL_GATE = "validate:run";
const FULL_GATE_JS = fileURLToPath(new URL("./full-gate.js", import.meta.url));

/** The command that runs a check: `npm run <name>`, through full-gate for the full gate.
 * @param {string} name @returns {[string, string[]]} */
export function checkCommand(name) {
  const npm = ["npm", "run", name];
  return name === FULL_GATE ? [process.execPath, [FULL_GATE_JS, ...npm]] : ["npm", npm.slice(1)];
}

/** @typedef {(cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv, stdio: "inherit" })
 * => import("node:events").EventEmitter & { kill?: (sig: NodeJS.Signals) => unknown }} SpawnFn */

/** A stop sent to this runner is passed on to the check, which ends and frees its queue place.
 * @param {string | undefined} name @param {{ spawn?: SpawnFn, env?: NodeJS.ProcessEnv,
 * log?: (msg: string) => void, signals?: { on: (sig: string, fn: () => void) => unknown } }} [deps]
 * @returns {Promise<number>} the exit code */
export function runChecks(
  name,
  { spawn = nodeSpawn, env = process.env, log = console.error, signals = process } = {},
) {
  if (!name || !CHECK_SCRIPTS.includes(name)) {
    log(`run-checks: unknown check "${name ?? ""}"; one of: ${CHECK_SCRIPTS.join(", ")}`);
    return Promise.resolve(1);
  }
  return new Promise((resolve) => {
    let child;
    try {
      const [cmd, args] = checkCommand(name);
      child = spawn(cmd, args, { env: checkEnv(env), stdio: "inherit" });
    } catch (err) {
      log(`run-checks: could not start npm run ${name}: ${/** @type {Error} */ (err).message}`);
      resolve(1);
      return;
    }
    for (const sig of /** @type {NodeJS.Signals[]} */ (["SIGINT", "SIGTERM", "SIGHUP"])) {
      signals.on(sig, () => child.kill?.(sig));
    }
    child.on("error", (/** @type {Error} */ err) => {
      log(`run-checks: could not start npm run ${name}: ${err.message}`);
      resolve(1);
    });
    child.on("close", (/** @type {number | null} */ code, /** @type {string | null} */ signal) => {
      resolve(signal || code === null ? 1 : code);
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await runChecks(process.argv[2]);
}
