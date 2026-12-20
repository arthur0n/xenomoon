// One lock for a file several processes change (#87): `<target>.xm-lock`, created with 'wx'
// so only one process holds it. Synchronous, because every caller is: the wait between tries
// sleeps the thread (Atomics.wait), which is fine for the short read-change-write it guards.
// Not re-entrant: a second withFileLock on the same target inside fn waits for itself until
// the timeout. Pure: only `node:` imports, no side effect at import.
import { closeSync, mkdirSync, openSync, rmSync, statSync, writeSync } from "node:fs";
import path from "node:path";

/** How long a caller waits for the lock before it gives up. */
export const LOCK_WAIT_MS = 15_000;
/** A lock older than this is left over by a dead process and is taken over. */
export const LOCK_STALE_MS = 10_000;
/** The `code` of the error thrown when the lock cannot be had in time. */
export const LOCK_TIMEOUT_CODE = "EXMLOCKTIMEOUT";

const sleeper = new Int32Array(new SharedArrayBuffer(4));
/** @param {number} ms */
const sleep = (ms) => Atomics.wait(sleeper, 0, 0, ms);

/** Whether `err` is the timeout error of withFileLock. @param {unknown} err @returns {boolean} */
export function isLockTimeout(err) {
  return /** @type {NodeJS.ErrnoException} */ (err)?.code === LOCK_TIMEOUT_CODE;
}

/** Remove the lock when it is older than staleMs. @param {string} lock @param {number} staleMs */
function takeOverStale(lock, staleMs) {
  try {
    if (Date.now() - statSync(lock).mtimeMs > staleMs) rmSync(lock, { force: true });
  } catch {
    // Gone between the failed open and the stat: the next try takes it.
  }
}

/** One try to create the lock file. @param {string} lock @returns {boolean} held */
function tryHold(lock) {
  try {
    const fd = openSync(lock, "wx");
    try {
      writeSync(fd, String(process.pid));
    } finally {
      closeSync(fd);
    }
    return true;
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "EEXIST") return false;
    throw err;
  }
}

/**
 * Run `fn` while holding `<target>.xm-lock`. Makes the lock's folder first. Waits at most
 * `waitMs`, then throws an Error whose `code` is LOCK_TIMEOUT_CODE; a lock older than
 * `staleMs` is taken over. The lock is removed when fn returns or throws.
 * @template T
 * @param {string} target the file the lock guards
 * @param {() => T} fn
 * @param {{ waitMs?: number, staleMs?: number }} [opts] shorter times for tests
 * @returns {T}
 */
export function withFileLock(target, fn, opts = {}) {
  const { waitMs = LOCK_WAIT_MS, staleMs = LOCK_STALE_MS } = opts;
  const lock = `${target}.xm-lock`;
  mkdirSync(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + waitMs;
  while (!tryHold(lock)) {
    if (Date.now() >= deadline) {
      const err = /** @type {NodeJS.ErrnoException} */ (
        new Error(`${target}: another process holds ${lock}; gave up after ${waitMs} ms`)
      );
      err.code = LOCK_TIMEOUT_CODE;
      throw err;
    }
    takeOverStale(lock, staleMs);
    sleep(5 + Math.floor(Math.random() * 10));
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}
