// `node ui/server/cli/run-checks.js <name>`: runs `npm run <name>` (one of the three check
// bodies) with the env from checkEnv, so a hub session's variables do not change a result (#185).
// Exits with the child's code; a spawn error or a signal exit gives 1.
import { spawn as nodeSpawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { checkEnv } from "./check-env.js";

export const CHECK_SCRIPTS = Object.freeze(["validate:run", "test:run", "test:onboarding:run"]);

/** @typedef {(cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv, stdio: "inherit" })
 * => import("node:events").EventEmitter} SpawnFn */

/** @param {string | undefined} name @param {{ spawn?: SpawnFn, env?: NodeJS.ProcessEnv,
 * log?: (msg: string) => void }} [deps] @returns {Promise<number>} the exit code */
export function runChecks(
  name,
  { spawn = nodeSpawn, env = process.env, log = console.error } = {},
) {
  if (!name || !CHECK_SCRIPTS.includes(name)) {
    log(`run-checks: unknown check "${name ?? ""}"; one of: ${CHECK_SCRIPTS.join(", ")}`);
    return Promise.resolve(1);
  }
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn("npm", ["run", name], { env: checkEnv(env), stdio: "inherit" });
    } catch (err) {
      log(`run-checks: could not start npm run ${name}: ${/** @type {Error} */ (err).message}`);
      resolve(1);
      return;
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
