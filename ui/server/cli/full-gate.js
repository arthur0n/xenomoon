// `full-gate <the gate's words>` (#337): full gates of all projects and sessions on this machine
// wait in one queue, 2 at a time. sem (GNU parallel) counts the places; the gate's words reach the
// inner step (full-gate.inner.js) through the environment, never as sem arguments, so quotes, a
// space and a `*` behave the same queued and direct. Exits with the gate's code; ended before the
// gate started it says "did not run" and exits 75. Inside a gate, on CI or without GNU parallel's
// sem: runs directly. sem runs in a process group of its own; sem gives the job (the inner step
// and the gate) another one, which the inner step records. Once sem ended, what is left of both
// groups is stopped, so no gate runs on unwatched.
import { spawn as nodeSpawn, spawnSync } from "node:child_process";
import { accessSync, constants as fsConstants, mkdirSync, readFileSync, readdirSync, rmSync, unlinkSync } from "node:fs"; // prettier-ignore
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  KILL_AFTER_MS,
  MARKER,
  NOT_RUN,
  OWNER_VAR,
  STARTED_SIGNAL,
  WORDS_VAR,
  exitCodeOf,
  exitOf,
  interval,
  isAlive,
  jobGroupFile,
  runInner,
} from "./full-gate.inner.js";

/** The job group the inner step recorded for this full-gate, read once and removed.
 * @param {string} file @returns {number | null} */
function takeJobGroup(file) {
  try {
    const n = Number(readFileSync(file, "utf8").trim());
    return n > 1 ? n : null;
  } catch {
    return null;
  } finally {
    rmSync(file, { force: true });
  }
}

export { NOT_RUN };
export const WAIT_LINE_MS = 5 * 60_000;
/** How often a waiting full-gate clears the places of dead processes. */
export const SWEEP_MS = 10_000;
const QUEUE_ID = "xenomoon-gate";
/** The one queue: its name, its places, output passed straight through, personal settings ignored. */
export const SEM_ARGS = Object.freeze(["--plain", "--fg", "--id", QUEUE_ID, "--jobs", "2", "--ungroup"]); // prettier-ignore
const STOPS = ["SIGINT", "SIGTERM", "SIGHUP"];
const SELF = fileURLToPath(import.meta.url);
const USAGE = "usage: full-gate <the gate's command and its words>";

/** The queue's folder (sem's PARALLEL_HOME) under a home folder. @param {string} home */
export const queueHome = (home) => join(home, ".xenomoon", "gate-queue");

/** @param {string} s */
const quote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
/** The command sem runs (by /bin/sh): the inner step, which reads the gate from the environment.
 * @param {string} node @param {string} script */
export const innerCommand = (node, script) => `exec ${quote(node)} ${quote(script)} --inner`;

/** The first executable `sem` on a PATH, or null. @param {string | undefined} pathVar */
export function findSem(pathVar) {
  for (const dir of (pathVar ?? "").split(delimiter).filter(Boolean)) {
    try {
      accessSync(join(dir, "sem"), fsConstants.X_OK);
      return join(dir, "sem");
    } catch {
      // not in this folder
    }
  }
  return null;
}

/** Is this `sem` GNU parallel's? Another tool can have the name. @param {string} sem
 * @param {NodeJS.ProcessEnv} env */
export function isGnuSem(sem, env) {
  const r = spawnSync(sem, ["--version"], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }); // prettier-ignore
  return /GNU parallel/.test(r.stdout ?? "");
}

/** CI is set: any value but empty, `false` or `0`. @param {string | undefined} ci */
export const onCI = (ci) => !["", "false", "0"].includes((ci ?? "").trim().toLowerCase());

/** Why the gate runs directly, or null when it queues.
 * @param {NodeJS.ProcessEnv} env @param {string | null} sem @param {(sem: string) => boolean} gnu */
export function directReason(env, sem, gnu) {
  if (env[MARKER]) return "inside a full gate";
  if (onCI(env.CI)) return "CI is set";
  if (!sem) return "sem is not installed";
  if (!gnu(sem)) return "the sem on the PATH is not GNU parallel's";
  return null;
}

/** Remove the places whose sem is dead on this machine, whatever host name the file carries
 * (sem itself clears only its own host name's). A place is a file `<pid>@<host>` in
 * `semaphores/id-<queue>`; the file `id-<queue>` beside them is never touched.
 * @param {string} parallelHome @param {(pid: number) => boolean} alive @returns {number} removed */
export function clearDeadPlaces(parallelHome, alive) {
  const dir = join(parallelHome, "semaphores", `id-${QUEUE_ID}`);
  let removed = 0;
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    const pid = /^(\d+)@/.exec(name)?.[1];
    if (!pid || alive(Number(pid))) continue;
    try {
      unlinkSync(join(dir, name));
      removed++;
    } catch {
      // removed by another waiter
    }
  }
  return removed;
}

/** Stop what is left of a process group: TERM, then KILL if it is still there.
 * @param {number} pgid */
export async function stopGroup(pgid) {
  try {
    process.kill(-pgid, "SIGTERM");
  } catch {
    return; // the group is empty
  }
  for (let waited = 0; waited < KILL_AFTER_MS; waited += 100) {
    await sleep(100);
    if (!isAlive(-pgid)) return;
  }
  try {
    process.kill(-pgid, "SIGKILL");
  } catch {
    // ended meanwhile
  }
}

/** @typedef {import("./full-gate.inner.js").SpawnFn} SpawnFn */
/** @typedef {import("./full-gate.inner.js").Signals} Signals */
/** @typedef {{ env?: NodeJS.ProcessEnv, spawn?: SpawnFn, log?: (msg: string) => void,
 * home?: string, sem?: string | null, signals?: Signals, now?: () => number,
 * every?: (ms: number, fn: () => void) => () => void, node?: string, script?: string,
 * pid?: number, alive?: (pid: number) => boolean, groupStop?: (pgid: number) => Promise<void> }} Deps */

/** Run the gate's words through the queue, or directly. `deps.sem` is a sem already known to be
 * GNU parallel's (null: none). @param {string[]} words @param {Deps} [deps]
 * @returns {Promise<number>} the gate's exit code */
export function runFullGate(words, deps = {}) {
  const { env = process.env, log = console.error, home = homedir() } = deps;
  if (!words[0]) {
    log(USAGE);
    return Promise.resolve(2);
  }
  const sem = deps.sem === undefined ? findSem(env.PATH) : deps.sem;
  const gnu = deps.sem === undefined ? (/** @type {string} */ s) => isGnuSem(s, { ...env, PARALLEL_HOME: queueHome(home) }) : () => true; // prettier-ignore
  const reason = directReason(env, sem, gnu);
  if (reason || !sem) {
    log(`full-gate: ${reason}, the gate runs directly without the queue`);
    return runDirect(words, deps);
  }
  return runQueued(words, sem, deps);
}

/** The gate as a child, its stops passed on. @param {string[]} words @param {Deps} deps */
function runDirect(words, deps) {
  const { env = process.env, spawn = /** @type {SpawnFn} */ (nodeSpawn), log = console.error } = deps; // prettier-ignore
  const signals = /** @type {Signals} */ (deps.signals ?? process);
  const child = spawn(words[0] ?? "", words.slice(1), { env: { ...env, [MARKER]: "1" }, stdio: "inherit" }); // prettier-ignore
  for (const sig of STOPS) {
    signals.on(sig, () => {
      child.kill?.(/** @type {NodeJS.Signals} */ (sig));
    });
  }
  return exitOf(child, log);
}

/** The gate through sem: a line when it starts to wait and every 5 minutes until it starts.
 * @param {string[]} words @param {string} sem @param {Deps} deps @returns {Promise<number>} */
function runQueued(words, sem, deps) {
  const { env = process.env, spawn = /** @type {SpawnFn} */ (nodeSpawn), log = console.error } = deps; // prettier-ignore
  const signals = /** @type {Signals} */ (deps.signals ?? process);
  const { home = homedir(), now = Date.now, every = interval, node = process.execPath } = deps;
  const { script = SELF, pid = process.pid, alive = isAlive, groupStop = stopGroup } = deps;
  const parallelHome = queueHome(home);
  mkdirSync(parallelHome, { recursive: true });
  const semEnv = {
    ...env,
    PARALLEL_HOME: parallelHome,
    PARALLEL_SHELL: "/bin/sh",
    [WORDS_VAR]: JSON.stringify(words),
    [OWNER_VAR]: String(pid),
  };
  const since = now();
  let started = false;
  /** @type {string | null} */
  let stoppedBy = null;
  /** @type {ReturnType<SpawnFn> | null} */
  let child = null;
  clearDeadPlaces(parallelHome, alive);
  const jobFile = jobGroupFile(parallelHome, pid);
  takeJobGroup(jobFile); // a file left by an earlier full-gate with this pid
  const stopLines = every(WAIT_LINE_MS, () => {
    if (!started) log(`full-gate: still waiting for a place, ${Math.round((now() - since) / 60_000)} min so far`); // prettier-ignore
  });
  const stopSweep = every(SWEEP_MS, () => {
    if (!started) clearDeadPlaces(parallelHome, alive);
  });
  const quiet = () => {
    stopLines();
    stopSweep();
  };
  // The stops are caught before sem starts and before the waiting line: a stop sent when the
  // line is read must find them in place. sem is in its own group, so they reach it only here.
  for (const sig of STOPS) {
    signals.on(sig, () => {
      if (stoppedBy) return;
      stoppedBy = started ? sig : "waiting";
      quiet();
      child?.kill?.("SIGINT");
    });
  }
  signals.on(STARTED_SIGNAL, () => {
    started = true;
    quiet();
  });
  return new Promise((resolve) => {
    // stdin ignored: a terminal read from another process group would stop the gate.
    child = spawn(sem, [...SEM_ARGS, innerCommand(node, script)], { env: semEnv, stdio: ["ignore", "inherit", "inherit"], detached: true }); // prettier-ignore
    log(`full-gate: waiting for a place in the gate queue (2 at a time): ${words.join(" ")}`);
    let failed = false;
    child.on("error", (/** @type {Error} */ err) => {
      failed = true;
      log(`full-gate: could not start sem: ${err.message}`);
    });
    const semPid = child.pid;
    /** @param {number | null} code @param {NodeJS.Signals | null} signal */
    const closed = async (code, signal) => {
      quiet();
      // What is left of sem's group and of the job's group (the gate's) is stopped, also after a
      // KILL of the inner step, which nothing can catch.
      const job = takeJobGroup(jobFile);
      if (semPid) await groupStop(semPid);
      if (job && job !== semPid) await groupStop(job);
      if (failed) resolve(1);
      // sem ended before the start notice, whatever its code: the gate never ran.
      else if (!started) {
        log("full-gate: stopped while waiting, the gate did not run");
        resolve(NOT_RUN);
      } else if (stoppedBy) resolve(exitCodeOf(null, /** @type {NodeJS.Signals} */ (stoppedBy)));
      else resolve(exitCodeOf(code, signal));
    };
    child.on("close", (/** @type {number | null} */ code, /** @type {NodeJS.Signals | null} */ signal) => {
      void closed(code, signal);
    }); // prettier-ignore
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--inner") process.exitCode = await runInner();
  else if (args.length === 1 && args[0] === "--help") console.log(USAGE);
  else process.exitCode = await runFullGate(args);
}
