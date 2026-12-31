// The review's temp clone folders (#345). Each folder carries the pid and start time of the review
// that made it (`owner.json`), so the next review deletes a folder of our prefix whose review is gone
// (killed with SIGKILL, a crash). A folder without that file is left: it may be starting right now.
// The folders of this process are known, so an exit (SIGTERM, Ctrl-C, the parent gone) deletes them.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readProcs, sameProcess } from "../core/kill-tree.js";

/** The name every clone folder starts with. */
export const CLONE_PREFIX = "xm-secrev-";
/** The file in a clone folder that names its review. */
export const OWNER_FILE = "owner.json";

/** The clone folders of this process still on disk. @type {Set<string>} */
const live = new Set();

/** Delete the clone folders under `root` whose review is gone; answers the ones deleted.
 * @param {string} [root] @returns {string[]} */
export function sweepClones(root = os.tmpdir()) {
  /** @type {string[]} */ let names;
  try {
    names = readdirSync(root).filter((n) => n.startsWith(CLONE_PREFIX));
  } catch {
    return [];
  }
  const procs = readProcs();
  /** @type {string[]} */ const gone = [];
  for (const n of names) {
    const dir = path.join(root, n);
    /** @type {unknown} */ let raw;
    try {
      raw = JSON.parse(readFileSync(path.join(dir, OWNER_FILE), "utf8"));
    } catch {
      continue; // no owner file (yet): leave it
    }
    const o = /** @type {{ pid?: unknown, start?: unknown }} */ (raw ?? {});
    if (typeof o.pid === "number" && typeof o.start === "string" && sameProcess(o.pid, o.start, () => procs)) continue; // prettier-ignore
    rmSync(dir, { recursive: true, force: true });
    gone.push(dir);
  }
  return gone;
}

/** A new clone folder under `root`, named for this process; older dead ones are deleted first.
 * @param {string} [root] @returns {string} */
export function makeClone(root = os.tmpdir()) {
  sweepClones(root);
  const dir = mkdtempSync(path.join(root, CLONE_PREFIX));
  live.add(dir);
  const start = readProcs().find((p) => p.pid === process.pid)?.start ?? "";
  writeFileSync(path.join(dir, OWNER_FILE), JSON.stringify({ pid: process.pid, start }));
  return dir;
}

/** Delete one clone folder. @param {string} dir */
export function dropClone(dir) {
  live.delete(dir);
  rmSync(dir, { recursive: true, force: true });
}

/** Delete every clone folder of this process (synchronous: safe in an `exit` handler). */
export function dropLiveClones() {
  for (const dir of [...live]) dropClone(dir);
}

/** How often the review looks whether its parent is gone. */
export const PARENT_POLL_MS = 500;
/** How long the review may take to end after its stop before it exits anyway. */
export const END_MS = 3_000;

/**
 * The review command's own stop (#345): SIGTERM, Ctrl-C (SIGINT) and the end of its parent abort
 * the signal it answers; the run then ends its Claude tree and deletes its clone. When it has not
 * ended after `endMs` it exits; on every exit the clone folders of this process are deleted.
 * @param {{ pollMs?: number, endMs?: number }} [o] @returns {AbortSignal}
 */
export function stopWithProcess(o = {}) {
  const c = new AbortController();
  const parent = process.ppid;
  const stop = () => {
    if (c.signal.aborted) return;
    c.abort(new Error("the review was stopped"));
    setTimeout(() => process.exit(1), o.endMs ?? END_MS).unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  setInterval(() => {
    if (process.ppid !== parent) stop();
  }, o.pollMs ?? PARENT_POLL_MS).unref();
  process.once("exit", dropLiveClones);
  return c.signal;
}
