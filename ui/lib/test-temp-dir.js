// Test support: a temp folder that deletes itself. Every folder made here is deleted when the
// process exits, or on Ctrl-C (SIGINT) or kill (SIGTERM); after a signal the same signal is sent
// again, so the run still stops as it would have. Tests, test helpers and checks use this
// instead of a direct mkdtemp in the system temp folder (npm run check:temp-cleanup holds it).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** Every folder this process made with testTempDir and has not deleted yet. */
/** @type {Set<string>} */
const made = new Set();
let listening = false;

/** Delete every folder made so far. Never throws: it runs inside exit and signal handlers. */
function removeAll() {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // a folder that cannot be deleted must not stop the others or the exit
    }
    made.delete(dir);
  }
}

/** @param {NodeJS.Signals} signal */
function onSignal(signal) {
  removeAll();
  process.removeListener("SIGINT", onSignal);
  process.removeListener("SIGTERM", onSignal);
  process.kill(process.pid, signal);
}

/** Register the exit and signal listeners once per process. */
function listen() {
  if (listening) return;
  listening = true;
  process.on("exit", removeAll);
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
}

/** Make a new temp folder (mkdtemp) and give its path; it is deleted when the process ends.
 * @param {string} prefix the folder's name prefix (mkdtemp adds 6 characters)
 * @param {string} [base] the folder to make it in; the system temp folder by default
 * @returns {string} */
export function testTempDir(prefix, base = tmpdir()) {
  listen();
  // absolute, so a chdir before the exit cannot make the cleanup miss the folder
  const dir = mkdtempSync(path.join(path.resolve(base), prefix));
  made.add(dir);
  return dir;
}
