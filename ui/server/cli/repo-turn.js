// The repo's turn (#271): commits and publishes in one repo go one after the other. One lock file in
// the repo's shared git folder (`git rev-parse --git-common-dir`, the same folder for every
// worktree of the repo), so two worktrees of one repo share it and two repos never wait on each
// other. The file names its holder (pid, issue, what it does, since when). It is taken atomically:
// the holder is written to a file of its own first, then hard-linked to the lock name, which fails
// when the lock exists (link(2) EEXIST), so a reader never sees a half-written holder. A holder
// whose pid is gone has died: its lock is taken over.
import { execFileSync } from "node:child_process";
import { linkSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { issueLabel } from "../../lib/issue-ref.js";
import { Stopped, stopSleep } from "../core/kill-tree.js";

/** The lock file's name, in the repo's shared git folder. */
export const TURN_FILE = "xenomoon-turn.lock";
/** How long a commit waits for the turn before it is refused. */
export const COMMIT_WAIT_MS = 90_000;
/** How often a waiter looks at the lock again. */
export const TURN_POLL_MS = 500;

/** Who holds the turn: `since` is an ISO time; `start` (#345): the process's start time, when the
 * taker wrote it (a review lock), so a pid used again by another program is no holder.
 * @typedef {{ pid: number, issue: string, what: string, since: string, start?: string }} Holder */
/**
 * The seams of the tests. `gitDir`: the repo's shared git folder of `cwd`, or "" when `cwd` is no
 * repo; `alive`: is the pid running; `pid`: this process; `now`: milliseconds; `sleep`: a wait.
 * @template S
 * @typedef {{ gitDir?: (cwd: string) => string, alive?: (pid: number) => boolean, pid?: number,
 *   now?: () => number, sleep?: S }} TurnDeps */

/** The shared git folder of `cwd` (absolute), or "" when git cannot tell (no repo).
 * @param {string} cwd @returns {string} */
export function commonGitDir(cwd) {
  try {
    const out = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); // prettier-ignore
    return out.trim();
  } catch {
    return "";
  }
}

/** Is the process `pid` running? EPERM: it runs under another user. @param {number} pid */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === "EPERM";
  }
}

/** The holder in a lock file, or null when there is none or it cannot be read.
 * @param {string} file @returns {Holder | null} */
export function readHolder(file) {
  try {
    /** @type {unknown} */
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const h = /** @type {Partial<Holder>} */ (raw ?? {});
    return typeof h.pid === "number" ? /** @type {Holder} */ (h) : null;
  } catch {
    return null;
  }
}

/** How a message names the holder. @param {Holder} h */
export const holderText = (h) =>
  `${issueLabel(h.issue)} (${h.what}, since ${h.since}, pid ${h.pid})`;

/**
 * One try at the turn: taken, or the live holder. A dead holder's lock is removed and taken.
 * @param {string} file @param {string} body this taker's holder, as written
 * @param {(pid: number, holder: Holder) => boolean} alive is the holder running; it also gets the
 *   whole holder (#345: its start time) @returns {{ taken: true } | { holder: Holder }}
 */
export function tryTurn(file, body, alive) {
  const mine = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
  writeFileSync(mine, body);
  try {
    for (let i = 0; i < 3; i++) {
      try {
        linkSync(mine, file);
        return { taken: true };
      } catch (e) {
        if (/** @type {NodeJS.ErrnoException} */ (e).code !== "EEXIST") throw e;
      }
      const h = readHolder(file);
      if (h && alive(h.pid, h)) return { holder: h };
      // A dead holder, or none readable (it was just given back): the lock goes, and one more try.
      removeLock(file);
    }
    return { holder: readHolder(file) ?? { pid: 0, issue: "?", what: "unknown", since: "?" } };
  } finally {
    removeLock(mine);
  }
}

/** Remove a file that may already be gone. @param {string} file */
function removeLock(file) {
  try {
    unlinkSync(file);
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code !== "ENOENT") throw e;
  }
}

/** Give the turn back, only when the lock is still this taker's. @param {string} file @param {string} body */
export function releaseTurn(file, body) {
  try {
    if (readFileSync(file, "utf8") === body) removeLock(file);
  } catch {
    // No lock any more: nothing to give back.
  }
}

/**
 * The lock file and this taker's holder text, or null when `cwd` is in no repo (git fails there on
 * its own; nothing to take turns on).
 * @param {string} cwd @param {{ issue: string | number, what: string }} who
 * @param {TurnDeps<unknown>} deps @returns {{ file: string, body: string } | null}
 */
function turnOf(cwd, who, deps) {
  const dir = (deps.gitDir ?? commonGitDir)(cwd);
  if (!dir) return null;
  const since = new Date().toISOString();
  /** @type {Holder} */
  const holder = { pid: deps.pid ?? process.pid, issue: String(who.issue), what: who.what, since };
  return { file: path.join(dir, TURN_FILE), body: JSON.stringify(holder) };
}

/** The commit's refusal when the wait ran out. @param {Holder} h @param {number} waitMs */
const refusal = (h, waitMs) =>
  new Error(
    `the repo is busy: ${holderText(h)} holds its turn for commits and publishes, and the wait of ${waitMs / 1000} s ran out. Nothing was committed. Run the commit again when that ends.`,
  );

/**
 * Run `fn` holding the repo's turn (synchronous: `issuekit commit`). Waits up to `waitMs`
 * (default COMMIT_WAIT_MS), then throws naming the holder. The turn is given back when `fn` ends,
 * also when it throws.
 * @template T
 * @param {string} cwd @param {{ issue: string | number, what: string, waitMs?: number }} who
 * @param {() => T} fn @param {TurnDeps<(ms: number) => void>} [deps] @returns {T}
 */
export function withTurnSync(cwd, who, fn, deps = {}) {
  const t = turnOf(cwd, who, deps);
  if (!t) return fn();
  const { now = Date.now, sleep = sleepSync, alive = pidAlive } = deps;
  const waitMs = who.waitMs ?? COMMIT_WAIT_MS;
  const start = now();
  for (;;) {
    const r = tryTurn(t.file, t.body, alive);
    if ("taken" in r) break;
    if (now() - start >= waitMs) throw refusal(r.holder, waitMs);
    sleep(TURN_POLL_MS);
  }
  try {
    return fn();
  } finally {
    releaseTurn(t.file, t.body);
  }
}

/**
 * Run `fn` holding the repo's turn (a publish's git part). Waits as long as the holder lives;
 * `onWait` is told the holder each time it is seen. The turn is given back when `fn` ends, also
 * when it throws. A stop (`signal`, #345) ends the wait: it throws `Stopped` and `fn` never runs;
 * the signal is looked at once more right before `fn`.
 * @template T
 * @param {string} cwd @param {{ issue: string | number, what: string }} who
 * @param {() => Promise<T>} fn @param {TurnDeps<(ms: number) => Promise<void>> & { onWait?: (h: Holder) => void, signal?: AbortSignal }} [deps]
 * @returns {Promise<T>}
 */
export async function withTurn(cwd, who, fn, deps = {}) {
  const { signal } = deps;
  if (signal?.aborted) throw new Stopped(who.what);
  const t = turnOf(cwd, who, deps);
  if (!t) return fn();
  const { sleep = (/** @type {number} */ ms) => stopSleep(ms, signal), alive = pidAlive } = deps;
  for (;;) {
    const r = tryTurn(t.file, t.body, alive);
    if ("taken" in r) break;
    deps.onWait?.(r.holder);
    await sleep(TURN_POLL_MS);
    if (signal?.aborted) throw new Stopped(who.what);
  }
  if (signal?.aborted) {
    releaseTurn(t.file, t.body);
    throw new Stopped(who.what);
  }
  try {
    return await fn();
  } finally {
    releaseTurn(t.file, t.body);
  }
}

/** A blocking wait (the commit is synchronous). @param {number} ms */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
