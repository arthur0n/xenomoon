// The step sem runs when a full gate gets its place (#337). It reads the gate's words from the
// environment, tells full-gate the gate starts, and runs the gate in its own process group.
// It watches full-gate and every process between them (sem, its shell): when one of them is gone,
// or this step is stopped, it stops the gate's whole group, so a kill frees the place.
import { execFileSync, spawn as nodeSpawn } from "node:child_process";
import { constants } from "node:os";

/** Set for the gate: a full-gate inside it runs its gate directly (no second place, no deadlock). */
export const MARKER = "XENOMOON_FULL_GATE";
/** The gate's words, as JSON, from full-gate to this step. */
export const WORDS_VAR = "XENOMOON_FULL_GATE_WORDS";
/** The pid of the full-gate that queued the gate. */
export const OWNER_VAR = "XENOMOON_FULL_GATE_OWNER";
/** Sent by this step to full-gate when the gate starts. */
export const STARTED_SIGNAL = "SIGUSR2";
const WATCH_MS = 1000;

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
 * killGroup?: (pid: number) => void, every?: (ms: number, fn: () => void) => Stop }} InnerDeps */

/** The gate's words and its environment (with the marker, without the hand-over variables).
 * @param {NodeJS.ProcessEnv} env */
function gateFrom(env) {
  /** @type {unknown} */
  const parsed = JSON.parse(env[WORDS_VAR] ?? "[]");
  const words = Array.isArray(parsed) ? parsed.map(String) : [];
  /** @type {NodeJS.ProcessEnv} */
  const gateEnv = { ...env, [MARKER]: "1" };
  delete gateEnv[WORDS_VAR];
  delete gateEnv[OWNER_VAR];
  return { words, owner: Number(env[OWNER_VAR]), gateEnv };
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
  try {
    (deps.notify ?? ((pid, sig) => process.kill(pid, sig)))(owner, STARTED_SIGNAL);
  } catch {
    // full-gate is gone already: the watch stops the gate at once.
  }
  log(`full-gate: the gate starts: ${words.join(" ")}`);
  return runWatched(words, gateEnv, watched, deps);
}

/** The gate in its own process group, stopped when a watched process is gone or this step is.
 * @param {string[]} words @param {NodeJS.ProcessEnv} env @param {number[]} watched
 * @param {InnerDeps} deps */
async function runWatched(words, env, watched, deps) {
  const { spawn = /** @type {SpawnFn} */ (nodeSpawn), log = console.error, alive = isAlive } = deps;
  const { every = interval, killGroup = (pid) => process.kill(-pid, "SIGTERM") } = deps;
  const signals = /** @type {Signals} */ (deps.signals ?? process);
  const child = spawn(words[0] ?? "", words.slice(1), { env, stdio: "inherit", detached: true });
  let stopped = false;
  const stop = () => {
    if (stopped || !child.pid) return;
    stopped = true;
    try {
      killGroup(child.pid);
    } catch {
      // the group has ended already
    }
  };
  const unwatch = every(WATCH_MS, () => {
    if (watched.some((pid) => !alive(pid))) stop();
  });
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) signals.on(sig, stop);
  const code = await exitOf(child, log);
  unwatch();
  // The main process ended: what is left of its group stops too, so no child works on after the
  // place is freed. The main process's status stays the result.
  stopped = false;
  stop();
  return code;
}
