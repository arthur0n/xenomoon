// One review per commit (#345): a review that runs Claude holds `<commit>.lock` in the private
// folder (`<git folder>/xenomoon-security`, made 0700 when missing) through repo-turn.js tryTurn.
// The lock names the pid AND its start time (kill-tree.js), so a lock whose process is gone, or
// whose pid another program now has, is taken over. A second review of the same commit, from a
// terminal or from Publish, is refused while the first runs; when it ends, its saved result is used.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { releaseTurn, tryTurn, pidAlive } from "./repo-turn.js";
import { sameProcess, startOf } from "../core/kill-tree.js";

/** @typedef {import("./repo-turn.js").Holder} Holder */
/** The seams of the tests: this process, its start time, and the holder check.
 * @typedef {{ pid?: number, start?: (pid: number) => string, alive?: (pid: number, h: Holder) => boolean, now?: () => Date }} LockDeps */

/** Is the holder running: the same pid with the same start time; a lock without a start time
 * counts by its pid alone, as the repo turn does. @param {number} pid @param {Holder} h */
export const holderRuns = (pid, h) => (h.start ? sameProcess(pid, h.start) : pidAlive(pid));

/** Take the review lock of the commit whose private file is `file` (`<dir>/<commit>.json`): the
 * release, or the holder that runs it now. THROWS when the folder or the lock cannot be written.
 * @param {string} file @param {string} commit @param {LockDeps} [deps]
 * @returns {{ release: () => void } | { holder: Holder }} */
export function takeReviewLock(file, commit, deps = {}) {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = path.join(dir, `${commit}.lock`);
  const pid = deps.pid ?? process.pid;
  const since = (deps.now ?? (() => new Date()))().toISOString();
  const start = (deps.start ?? startOf)(pid);
  const body = JSON.stringify({ pid, issue: commit.slice(0, 7), what: "security review", since, ...(start ? { start } : {}) }); // prettier-ignore
  const r = tryTurn(lock, body, deps.alive ?? holderRuns);
  if ("holder" in r) return r;
  return {
    release: () => {
      releaseTurn(lock, body);
    },
  };
}
