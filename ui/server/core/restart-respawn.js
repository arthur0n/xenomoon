// The unsupervised self-restart's heir: the command it is started with, and the pid file the
// shell's start_server wrote (.xm-run/ui.<port>.pid), so stop_server still finds the new process.
import { spawn as nodeSpawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { realPathOr } from "../../lib/project-paths.js";

const ENTRY = "ui/server/core/index.js";

/** The physical path of `p`, or "" when it does not resolve. @param {string} p @returns {string} */
const physical = (p) => realPathOr(p, () => "");

/** True when the server runs from the install folder itself, through its own entry file.
 * @param {string[]} argv @param {string} cwd @param {string} frameworkDir @returns {boolean} */
function startedFromInstall(argv, cwd, frameworkDir) {
  const dir = physical(frameworkDir);
  if (!dir || physical(cwd) !== dir || !argv[1]) return false;
  return physical(argv[1]) === physical(path.join(dir, ENTRY));
}

/** How to start the copy: the install's own entry spelled as the shell spells it (so stop_server
 * recognises it) and the pid file to update when the shell wrote one; else the exact command.
 * @param {{ argv: string[], cwd: string, frameworkDir: string, portText: string,
 *   exists: (p: string) => boolean }} input
 * @returns {{ args: string[], pidFile: string | null }} */
export function respawnPlan({ argv, cwd, frameworkDir, portText, exists }) {
  if (!startedFromInstall(argv, cwd, frameworkDir)) return { args: argv.slice(1), pidFile: null };
  const pidFile = path.join(cwd, ".xm-run", "ui." + portText + ".pid");
  return { args: [ENTRY, ...argv.slice(2)], pidFile: exists(pidFile) ? pidFile : null };
}

/** Start the detached copy (inherited cwd and env), then point the pid file at it. A failed
 * write or a missing pid never throws: the exit must still follow.
 * @param {{ args: string[], pidFile: string | null }} plan
 * @param {{ argv0?: string, spawn?: typeof nodeSpawn,
 *   writeFile?: (file: string, text: string) => void }} [deps] */
export function respawn(plan, deps = {}) {
  const { argv0 = process.argv0, spawn = nodeSpawn, writeFile = writeFileSync } = deps;
  const child = spawn(argv0, plan.args, { detached: true, stdio: "inherit" });
  child.unref();
  if (!plan.pidFile || !child.pid) return;
  try {
    writeFile(plan.pidFile, `${child.pid}\n`);
  } catch {
    // The pid file stays stale; the restart itself still goes on.
  }
}
