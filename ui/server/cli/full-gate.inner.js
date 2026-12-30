// The step sem runs when a full gate gets its place (#337). It reads the gate's words from the
// environment, tells full-gate the gate starts, and runs the gate in this step's process group:
// the group sem gives each job (parallel:12211, setpgrp), recorded for full-gate, which stops it
// once sem ended (a KILL of this step cannot be caught here). It watches full-gate and every
// process between them (sem, its shell): when one of them is gone, or this step is stopped, it
// stops the whole group (TERM, then KILL), so a kill frees the place and leaves no gate running.
// A full-gate gone before the gate starts: the gate does not run.
import { execFileSync, spawn as nodeSpawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { dirname, join } from "node:path";

/** Set for the gate: a full-gate inside it runs its gate directly (no second place, no deadlock). */
export const MARKER = "XENOMOON_FULL_GATE";
/** The gate's words, as JSON, from full-gate to this step. */
export const WORDS_VAR = "XENOMOON_FULL_GATE_WORDS";
/** The pid of the full-gate that queued the gate. */
export const OWNER_VAR = "XENOMOON_FULL_GATE_OWNER";
/** Sent by this step to full-gate when the gate starts. */
export const STARTED_SIGNAL = "SIGUSR2";
/** Stopped while waiting: the gate did not run (never a failed gate). */
export const NOT_RUN = 75;
const WATCH_MS = 1000;
/** A gate that ignores TERM gets KILL this much later. */
export const KILL_AFTER_MS = 3000;

/** @typedef {import("node:events").EventEmitter & { pid?: number,
 * kill?: (sig?: NodeJS.Signals) => boolean }} Child */
/** @typedef {(cmd: string, args: string[], opts: import("node:child_process").SpawnOptions) => Child} SpawnFn */
/** @typedef {{ on: (sig: string, fn: () => void) => unknown }} Signals */
/** @typedef {() => void} Stop */

/** The child's exit code once it closed: 127 when it could not start.
 * @param {Child} child @param {(msg: string) => void} log @returns {Promise<number>} */
export function exitOf(child, log) {
  return new Promise((resolve) => {
    let failed = false;
    child.on("error", (/** @type {Error} */ err) => {
      failed = true;
      log(`full-gate: could not start the gate: ${err.message}`);
    });
    child.on("close", (/** @type {number | null} */ code, /** @type {NodeJS.Signals | null} */ signal) => {
      resolve(failed ? 127 : exitCodeOf(code, signal));
    }); // prettier-ignore
  });
}

/** @param {number} ms @param {() => void} fn @returns {Stop} */
export function interval(ms, fn) {
  const t = setInterval(fn, ms);
  return () => {
    clearInterval(t);
  };
}

/** The exit code of a closed child: its code, or 128 + the signal's number.
 * @param {number | null} code @param {NodeJS.Signals | null} signal */
export function exitCodeOf(code, signal) {
  if (signal) return 128 + (constants.signals[signal] ?? 0);
  return code ?? 1;
}

/** Is the process alive? @param {number} pid */
export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === "EPERM";
  }
}

/** The parent of `pid`, read with ps; null when ps cannot tell. @param {number} pid */
function parentOf(pid) {
  try {
    const out = execFileSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" });
    const n = Number(out.trim());
    return n > 1 ? n : null;
  } catch {
    return null;
  }
}

/** The process group of `pid`, read with ps; null when ps cannot tell. @param {number} pid */
export function groupOf(pid) {
  try {
    const out = execFileSync("/bin/ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" });
    const n = Number(out.trim());
    return n > 1 ? n : null;
  } catch {
    return null;
  }
}

/** Where the inner step records its job's process group for the full-gate `owner`.
 * @param {string} parallelHome @param {number} owner */
export const jobGroupFile = (parallelHome, owner) => join(parallelHome, "gates", String(owner));

/** The processes from this step's parent up to and with the owner (sem and its shell between);
 * the parent and the owner alone when the chain cannot be read.
 * @param {number} ppid @param {number} owner @param {(pid: number) => number | null} parent */
export function watchedChain(ppid, owner, parent) {
  const chain = [];
  for (let pid = /** @type {number | null} */ (ppid); pid && chain.length < 10; pid = parent(pid)) {
    chain.push(pid);
    if (pid === owner) return chain;
  }
  return [ppid, owner];
}

/** @typedef {{ env?: NodeJS.ProcessEnv, spawn?: SpawnFn, log?: (msg: string) => void,
 * signals?: Signals, ppid?: number, alive?: (pid: number) => boolean,
 * parent?: (pid: number) => number | null, notify?: (pid: number, sig: string) => void,
 * killGroup?: (sig: NodeJS.Signals) => void, every?: (ms: number, fn: () => void) => Stop,
 * later?: (ms: number, fn: () => void) => Stop, group?: (pid: number) => number | null,
 * record?: (pgid: number) => void }} InnerDeps */

/** Write this step's process group (sem gives each job one of its own) for full-gate, which stops
 * it once sem ended: a KILL of this step cannot be caught here. Not when it is full-gate's own.
 * @param {NodeJS.ProcessEnv} env @param {number} owner @param {InnerDeps} deps */
function recordJobGroup(env, owner, deps) {
  const { group = groupOf } = deps;
  const job = group(process.pid);
  if (!job || job === group(owner)) return;
  const record =
    deps.record ??
    ((/** @type {number} */ pgid) => {
      if (!env.PARALLEL_HOME) return;
      const file = jobGroupFile(env.PARALLEL_HOME, owner);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, String(pgid));
    });
  try {
    record(job);
  } catch {
    // full-gate then stops sem's group only
  }
}

/** The gate's words and its environment: with the marker; without the hand-over variables and
 * the queue's own sem settings (the gate's own `parallel` keeps the owner's settings).
 * @param {NodeJS.ProcessEnv} env */
function gateFrom(env) {
  /** @type {unknown} */
  const parsed = JSON.parse(env[WORDS_VAR] ?? "[]");
  const words = Array.isArray(parsed) ? parsed.map(String) : [];
  /** @type {NodeJS.ProcessEnv} */
  const gateEnv = { ...env, [MARKER]: "1" };
  for (const name of [WORDS_VAR, OWNER_VAR, "PARALLEL_HOME", "PARALLEL_SHELL"]) delete gateEnv[name]; // prettier-ignore
  return { words, owner: Number(env[OWNER_VAR]), gateEnv };
}

/** @param {number} ms @param {() => void} fn @returns {Stop} */
function timeout(ms, fn) {
  const t = setTimeout(fn, ms);
  return () => {
    clearTimeout(t);
  };
}

/** Run the gate whose words full-gate put in the environment. @param {InnerDeps} [deps]
 * @returns {Promise<number>} the gate's exit code */
export function runInner(deps = {}) {
  const { env = process.env, log = console.error, ppid = process.ppid, parent = parentOf } = deps;
  const { words, owner, gateEnv } = gateFrom(env);
  if (!words[0] || !owner) {
    log("full-gate: the inner step was started without a gate");
    return Promise.resolve(2);
  }
  const watched = watchedChain(ppid, owner, parent);
  const gone = () => {
    log("full-gate: the full-gate that queued this gate is gone, the gate did not run");
    return Promise.resolve(NOT_RUN);
  };
  // A sem left alone (its full-gate killed while it waited) can still get a place later.
  if (!watched.every(deps.alive ?? isAlive)) return gone();
  try {
    (deps.notify ?? ((pid, sig) => process.kill(pid, sig)))(owner, STARTED_SIGNAL);
  } catch {
    return gone(); // the start notice could not reach full-gate: it is gone
  }
  recordJobGroup(env, owner, deps);
  log(`full-gate: the gate starts: ${words.join(" ")}`);
  return runWatched(words, gateEnv, watched, deps);
}

/** The gate in this step's process group, stopped (TERM, then KILL) when a watched process is
 * gone or this step is stopped. What the gate leaves behind after a normal end is stopped by
 * full-gate once sem ended, so a sem that keeps its job in its own group is never stopped early.
 * @param {string[]} words @param {NodeJS.ProcessEnv} env @param {number[]} watched
 * @param {InnerDeps} deps */
async function runWatched(words, env, watched, deps) {
  const { spawn = /** @type {SpawnFn} */ (nodeSpawn), log = console.error, alive = isAlive } = deps;
  const { every = interval, later = timeout } = deps;
  const { killGroup = (/** @type {NodeJS.Signals} */ sig) => process.kill(0, sig) } = deps;
  const signals = /** @type {Signals} */ (deps.signals ?? process);
  const child = spawn(words[0] ?? "", words.slice(1), { env, stdio: "inherit" });
  /** @param {NodeJS.Signals} sig */
  const send = (sig) => {
    try {
      killGroup(sig);
    } catch {
      // the group has ended already
    }
  };
  let stopping = false;
  // This step's own handler keeps it alive through its own TERM until the KILL.
  const stop = () => {
    if (stopping) return;
    stopping = true;
    later(KILL_AFTER_MS, () => {
      send("SIGKILL");
    });
    send("SIGTERM");
  };
  const unwatch = every(WATCH_MS, () => {
    if (watched.some((pid) => !alive(pid))) stop();
  });
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) signals.on(sig, stop);
  const code = await exitOf(child, log);
  unwatch();
  // A stop that has begun keeps its KILL: it reaches what is left of the group after the main
  // process, this step included. The one timer fires once, so this step ends by that KILL or,
  // with the group already empty, when its event loop is empty: at most KILL_AFTER_MS later.
  return code;
}
