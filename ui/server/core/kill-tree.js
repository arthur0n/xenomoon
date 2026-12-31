// The one way a stop ends what a publish started (#345): the whole process tree of a child, not
// the child alone. The tree is read with `ps` (pid, parent, start time); every process is known by
// its pid AND its start time, so a pid that a new program got after ours ended is never hit. All
// get SIGTERM, the ones still there after the wait get SIGKILL, and the tree is read again until
// none is left. A pid once seen is remembered: a child whose parent died hangs under pid 1 and is
// no longer under the tree, but it is still ended.
// The stop signal is a plain AbortSignal. Its reason may carry `graceMs` (closeReason: 1 s when the
// server closes); else the wait before SIGKILL is STOP_GRACE_MS.
import { execFileSync } from "node:child_process";

/** Milliseconds between SIGTERM and SIGKILL on a stop. */
export const STOP_GRACE_MS = 5_000;
/** The same wait when the server closes: its own shutdown step has little time. */
export const CLOSE_GRACE_MS = 1_000;
/** How often the wait reads the tree again. */
const POLL_MS = 50;
/** The most rounds of SIGTERM, wait, SIGKILL before the leftovers are reported. */
const MAX_ROUNDS = 10;

/** One process as `ps` shows it; `start` is its start time as `ps` prints it; `pgid` its process group.
 * @typedef {{ pid: number, ppid: number, start: string, pgid?: number }} Proc */
/** The seams of the tests. `ps`: the process list; `kill`: send a signal; `sleep`: a wait.
 * `sameGroup`: only the processes of the root's process group: a child started detached (its own
 * group, e.g. the shared Codex broker) is not part of the run and is left, with its own children.
 * @typedef {{ graceMs?: number, start?: string, ps?: () => Proc[], sameGroup?: boolean,
 *   kill?: (pid: number, sig: NodeJS.Signals) => void, sleep?: (ms: number) => Promise<void> }} KillOpts */

/** Every live process (zombies left out), or [] when `ps` cannot run. @returns {Proc[]} */
export function readProcs() {
  /** @type {string} */ let out;
  try {
    out = execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid=,stat=,lstart="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }); // prettier-ignore
  } catch {
    return [];
  }
  /** @type {Proc[]} */ const procs = [];
  for (const line of out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (m && !String(m[4]).startsWith("Z")) procs.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), start: String(m[5]) }); // prettier-ignore
  }
  return procs;
}

/** The start time of a live process, or "" when it is not running. @param {number} pid
 * @param {() => Proc[]} [ps] */
export function startOf(pid, ps = readProcs) {
  return ps().find((p) => p.pid === pid)?.start ?? "";
}

/** Is the process `pid` that started at `start` still running? @param {number} pid
 * @param {string} start @param {() => Proc[]} [ps] */
export const sameProcess = (pid, start, ps = readProcs) => !!start && startOf(pid, ps) === start;

/** @param {number} ms */
const realSleep = (ms) => new Promise((r) => void setTimeout(r, ms));

/** Send `sig`; a process already gone is no error. @param {number} pid @param {NodeJS.Signals} sig */
function realKill(pid, sig) {
  try {
    process.kill(pid, sig);
  } catch {
    // Gone already, or not ours to signal.
  }
}

/** Add to `seen` every process of `procs` whose parent is in `seen` with the same start time, until
 * nothing more is added; answer the processes of `seen` still running as they started.
 * `group`: only processes of this process group are added. `own`: the process group the root leads
 * (it was started in a group of its own, defaultRun): every process of it is added too, also one
 * whose parent exited between two reads (it hangs under pid 1, its parent never seen). Not caught:
 * a descendant that left the group (setsid, a detached spawn) before its parent was seen to exit.
 * @param {Map<number, string>} seen @param {Proc[]} procs @param {number} [group] @param {number} [own]
 * @returns {Proc[]} */
function grow(seen, procs, group, own) {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const ours = (/** @type {number} */ pid) => seen.has(pid) && byPid.get(pid)?.start === seen.get(pid); // prettier-ignore
  const linked = (/** @type {Proc} */ p) => ours(p.ppid) || (own !== undefined && p.pgid === own);
  for (let added = true; added;) {
    added = false;
    for (const p of procs)
      if (!seen.has(p.pid) && linked(p) && (group === undefined || p.pgid === group)) {
        seen.set(p.pid, p.start);
        added = true;
      }
  }
  return procs.filter((p) => ours(p.pid));
}

/** The groups of grow: `group` (sameGroup: the root's group only) and `own` (the group the root
 * leads, when it was started in one of its own). @param {Proc} root @param {boolean} [sameGroup] */
const groupsOf = (root, sameGroup) => ({
  group: sameGroup ? root.pgid : undefined,
  own: root.pgid === root.pid ? root.pid : undefined,
});

/**
 * End the process tree of `pid`: SIGTERM to all, SIGKILL after `graceMs` to the ones left, then
 * read again until none is left (at most MAX_ROUNDS rounds). `start`: the root's start time when the
 * caller knows it; a root that started at another time is another program and is not touched.
 * @param {number} pid @param {KillOpts} [opts] @returns {Promise<{ left: number[] }>}
 */
export async function killTree(pid, opts = {}) {
  const { graceMs = STOP_GRACE_MS, ps = readProcs, kill = realKill, sleep = realSleep } = opts;
  const root = ps().find((p) => p.pid === pid);
  if (!root || (opts.start && root.start !== opts.start)) return { left: [] };
  const seen = new Map([[pid, root.start]]);
  const { group, own } = groupsOf(root, opts.sameGroup);
  return endAll(() => grow(seen, ps(), group, own), graceMs, kill, sleep);
}

/**
 * End the process group `pgid` whose leader (a root started in a group of its own, defaultRun) has
 * already ended, while members still run (#345: a grandchild holding the output pipe). Pid reuse:
 * a pid is not given to a new process while a process group of that id still exists (POSIX), so
 * while any member lives the id is still the one this run's root got; a leader found alive under
 * that pid is another program (killTree's start check is for that case) and nothing is touched.
 * @param {number} pgid @param {KillOpts} [opts] @returns {Promise<{ left: number[] }>}
 */
export async function killGroup(pgid, opts = {}) {
  const { graceMs = STOP_GRACE_MS, ps = readProcs, kill = realKill, sleep = realSleep } = opts;
  if (ps().some((p) => p.pid === pgid)) return { left: [] };
  return endAll(() => ps().filter((p) => p.pgid === pgid && p.pid !== pgid), graceMs, kill, sleep); // prettier-ignore
}

/** SIGTERM to all `read` answers, SIGKILL after `graceMs` to the ones left, then read again until
 * none is left (at most MAX_ROUNDS rounds). @param {() => Proc[]} read @param {number} graceMs
 * @param {(pid: number, sig: NodeJS.Signals) => void} kill @param {(ms: number) => Promise<void>} sleep */
async function endAll(read, graceMs, kill, sleep) {
  let live = read();
  for (let round = 0; live.length && round < MAX_ROUNDS; round++) {
    for (const p of live) kill(p.pid, "SIGTERM");
    live = await waitGone(live, read, graceMs, sleep);
    for (const p of live) kill(p.pid, "SIGKILL");
    if (live.length) await sleep(POLL_MS);
    live = read();
  }
  return { left: live.map((p) => p.pid) };
}

/** Set when the server closes (hurryStops): every wait before SIGKILL, also one already running,
 * ends at most CLOSE_GRACE_MS later. */
let hurried = false;
/** @type {Set<() => void>} who is told at the close (outward: a push still on its way). */
const onClose = new Set();

/** The server closes: a stop already under way (its 5 s wait running) waits at most CLOSE_GRACE_MS
 * more, so its SIGKILL comes before the shutdown step's own time is up; every `onHurry` is told.
 * `on: false` ends it (tests). @param {boolean} [on] */
export function hurryStops(on = true) {
  hurried = on;
  if (on) for (const fn of [...onClose]) fn();
}

/** Is the server closing? */
export const isHurried = () => hurried;

/** Call `fn` when the server closes (at once when it already does); the unsubscribe.
 * @param {() => void} fn @returns {() => void} */
export function onHurry(fn) {
  if (hurried) {
    fn();
    return () => {};
  }
  onClose.add(fn);
  return () => {
    onClose.delete(fn);
  };
}

/** Read the tree every POLL_MS until none of it is left or `graceMs` is over; answers what is left.
 * Once hurried, the wait ends at most CLOSE_GRACE_MS (by the wall clock) after it saw it.
 * @param {Proc[]} live @param {() => Proc[]} read @param {number} graceMs
 * @param {(ms: number) => Promise<void>} sleep @returns {Promise<Proc[]>} */
async function waitGone(live, read, graceMs, sleep) {
  let left = live;
  let hurryEnd = 0;
  for (let waited = 0; left.length && waited < graceMs; waited += POLL_MS) {
    if (hurried && !hurryEnd) hurryEnd = Date.now() + CLOSE_GRACE_MS;
    if (hurryEnd && Date.now() >= hurryEnd) break;
    await sleep(Math.min(POLL_MS, graceMs - waited));
    left = read();
  }
  return left;
}

/** A stop's reason that asks for a shorter wait before SIGKILL. @param {string} why
 * @param {number} [graceMs] */
export const closeReason = (why, graceMs = CLOSE_GRACE_MS) => Object.assign(new Error(why), { graceMs }); // prettier-ignore

/** The wait before SIGKILL a stop asks for. @param {AbortSignal | undefined} signal */
export function graceOf(signal) {
  /** @type {unknown} */ const reason = signal?.reason;
  const g = reason instanceof Error ? /** @type {{ graceMs?: unknown }} */ (reason).graceMs : undefined; // prettier-ignore
  return typeof g === "number" && g >= 0 ? g : STOP_GRACE_MS;
}

/** What a stopped wait or run answers; `gone` settles when the tree is gone.
 * @typedef {{ stopped: () => boolean, gone: () => Promise<void>, off: () => void }} StopHook */

/**
 * End `child`'s tree when `signal` stops (at once when it has already stopped). `off` unhooks it,
 * once the child ended on its own. No signal: a hook that never fires. `ownGroup`: the child was
 * started in a process group of its own (detached); when it already ended, the members of that
 * group still running (one holding the output pipe, so `close` never comes) are ended (killGroup).
 * @param {{ pid?: number, exitCode: number | null, signalCode: NodeJS.Signals | null }} child
 * @param {AbortSignal | undefined} signal @param {Omit<KillOpts, "graceMs"> & { ownGroup?: boolean }} [opts]
 * @returns {StopHook}
 */
export function killOnStop(child, signal, opts = {}) {
  let hit = false;
  /** @type {Promise<void>} */ let gone = Promise.resolve();
  const { ownGroup, ...kill } = opts;
  const onStop = () => {
    hit = true;
    if (!child.pid) return;
    const k = { ...kill, graceMs: graceOf(signal) };
    if (child.exitCode === null && child.signalCode === null)
      gone = killTree(child.pid, k).then(() => {}); // prettier-ignore
    else if (ownGroup) gone = killGroup(child.pid, k).then(() => {});
  };
  if (signal?.aborted) onStop();
  else signal?.addEventListener("abort", onStop, { once: true });
  return {
    stopped: () => hit,
    gone: () => gone,
    off: () => signal?.removeEventListener("abort", onStop),
  };
}

/** Sleep `ms`, cut short when `signal` stops. @param {number} ms @param {AbortSignal} [signal]
 * @returns {Promise<void>} */
export function stopSleep(ms, signal) {
  if (!signal) return realSleep(ms);
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const t = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** The error a wait throws when the stop came before its work started. */
export class Stopped extends Error {
  constructor(what = "the work") {
    super(`stopped: ${what} was not started`);
    this.name = "Stopped";
  }
}
