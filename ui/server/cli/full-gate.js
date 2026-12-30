// `full-gate <the gate's words>` (#337): full gates of all projects and sessions on this machine
// wait in one queue, 2 at a time. sem (GNU parallel) counts the places; the gate's words reach the
// inner step (full-gate.inner.js) through the environment, never as sem arguments, so quotes, a
// space and a `*` behave the same queued and direct. Exits with the gate's code; stopped while
// waiting it says "did not run" and exits 75. Inside a gate, on CI or without sem: runs directly.
import { spawn as nodeSpawn } from "node:child_process";
import { accessSync, constants as fsConstants, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  MARKER,
  OWNER_VAR,
  STARTED_SIGNAL,
  WORDS_VAR,
  exitCodeOf,
  exitOf,
  interval,
  runInner,
} from "./full-gate.inner.js";

/** Stopped while waiting: the gate did not run (never a failed gate). */
export const NOT_RUN = 75;
export const WAIT_LINE_MS = 5 * 60_000;
/** The one queue: its name, its places, output passed straight through, personal settings ignored. */
export const SEM_ARGS = Object.freeze(["--plain", "--fg", "--id", "xenomoon-gate", "--jobs", "2", "--ungroup"]); // prettier-ignore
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

/** Why the gate runs directly, or null when it queues.
 * @param {NodeJS.ProcessEnv} env @param {string | null} sem */
export function directReason(env, sem) {
  if (env[MARKER]) return "inside a full gate";
  if (env.CI) return "CI is set";
  if (!sem) return "sem is not installed";
  return null;
}

/** @typedef {import("./full-gate.inner.js").SpawnFn} SpawnFn */
/** @typedef {import("./full-gate.inner.js").Signals} Signals */
/** @typedef {{ env?: NodeJS.ProcessEnv, spawn?: SpawnFn, log?: (msg: string) => void,
 * home?: string, sem?: string | null, signals?: Signals, now?: () => number,
 * every?: (ms: number, fn: () => void) => () => void, node?: string, script?: string,
 * pid?: number }} Deps */

/** Run the gate's words through the queue, or directly. @param {string[]} words
 * @param {Deps} [deps] @returns {Promise<number>} the gate's exit code */
export function runFullGate(words, deps = {}) {
  const { env = process.env, log = console.error } = deps;
  if (!words[0]) {
    log(USAGE);
    return Promise.resolve(2);
  }
  const sem = deps.sem === undefined ? findSem(env.PATH) : deps.sem;
  const reason = directReason(env, sem);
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
  const { script = SELF, pid = process.pid } = deps;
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
  const stopLines = every(WAIT_LINE_MS, () => {
    if (!started) log(`full-gate: still waiting for a place, ${Math.round((now() - since) / 60_000)} min so far`); // prettier-ignore
  });
  // The stops are caught before sem starts and before the waiting line: a stop sent when the
  // line is read must find them in place.
  for (const sig of STOPS) {
    signals.on(sig, () => {
      if (stoppedBy) return;
      stoppedBy = started ? sig : "waiting";
      stopLines();
      child?.kill?.("SIGINT");
    });
  }
  signals.on(STARTED_SIGNAL, () => {
    started = true;
    stopLines();
  });
  return new Promise((resolve) => {
    child = spawn(sem, [...SEM_ARGS, innerCommand(node, script)], { env: semEnv, stdio: "inherit" }); // prettier-ignore
    log(`full-gate: waiting for a place in the gate queue (2 at a time): ${words.join(" ")}`);
    let failed = false;
    child.on("error", (/** @type {Error} */ err) => {
      failed = true;
      log(`full-gate: could not start sem: ${err.message}`);
    });
    child.on("close", (/** @type {number | null} */ code, /** @type {NodeJS.Signals | null} */ signal) => {
      stopLines();
      // sem stopped (or killed) before the start notice: the gate never ran.
      if (stoppedBy === "waiting" || (!started && signal)) {
        log("full-gate: stopped while waiting, the gate did not run");
        resolve(NOT_RUN);
      } else if (stoppedBy) resolve(exitCodeOf(null, /** @type {NodeJS.Signals} */ (stoppedBy)));
      else resolve(failed ? 1 : exitCodeOf(code, signal));
    }); // prettier-ignore
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--inner") process.exitCode = await runInner();
  else if (args.length === 1 && args[0] === "--help") console.log(USAGE);
  else process.exitCode = await runFullGate(args);
}
