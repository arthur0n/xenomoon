// The reason a Codex run failed, read from Codex's own run log (#233).
//
// A DEGRADED companion run exits nonzero with an empty stderr; the reason (a usage limit and its
// retry time) is only in the run log Codex keeps under its folder:
// `<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl`, one JSON event per line,
// the error in the last `task_complete` event's `error.message`. The log is not trusted: only that
// one message is used, through safeMessage (one line, secrets removed, at most 300 characters),
// and a log that cannot be found, read or parsed is "no reason", never a throw.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { codexHome } from "./codex-check.js";
import { safeMessage } from "../hermes/hermes-login.js";
import { parseJSON } from "../../../lib/json.js";

/** The receipt's words when no log gives a reason. */
export const NO_REASON = "no reason recorded in a Codex log";

/** How long a log without its end event is read again, and the pause between reads. */
const END_WAIT_MS = 2000;
const RETRY_MS = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** @param {number} ms @returns {Promise<void>} */
const realSleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });

/** The run log of one thread: the file under `sessions/` named `rollout-<time>-<threadId>.jsonl`,
 * the newest by the time in its name when a resumed thread has several, or null.
 * @param {string} home @param {string} threadId @returns {string | null} */
function findLog(home, threadId) {
  const dir = path.join(home, "sessions");
  const tail = `-${threadId.toLowerCase()}.jsonl`;
  try {
    const hits = readdirSync(dir, { recursive: true })
      .map(String)
      .filter((f) => path.basename(f).startsWith("rollout-") && f.toLowerCase().endsWith(tail));
    // Same thread id in every name, so the names sort by their time.
    const hit = hits.sort((a, b) => (path.basename(a) < path.basename(b) ? -1 : 1)).at(-1);
    return hit ? path.join(dir, hit) : null;
  } catch {
    return null;
  }
}

/** One log line read as an end event: the error message of a `task_complete` event ("" when it
 * has none), or null when the line is not one. The one place that knows the event's shape.
 * @param {string} line @returns {string | null} */
export function endEventError(line) {
  /** @typedef {{ type?: unknown, error?: { message?: unknown } | string }} LogEvent */
  /** @type {(LogEvent & { payload?: LogEvent }) | null} */
  let entry;
  try {
    entry = /** @type {(LogEvent & { payload?: LogEvent }) | null} */ (parseJSON(line));
  } catch {
    return null;
  }
  const event = entry?.type === "event_msg" ? entry.payload : entry;
  if (event?.type !== "task_complete") return null;
  const error = event.error;
  if (typeof error === "string") return error;
  return typeof error?.message === "string" ? error.message : "";
}

/** The last end event's error message in the log, or null when it has no end event (yet).
 * @param {string} file @returns {string | null} */
function lastEndError(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  /** @type {string | null} */
  let last = null;
  for (const line of text.split("\n")) {
    const said = line.trim() ? endEventError(line) : null;
    if (said !== null) last = said;
  }
  return last;
}

/**
 * The reason a run failed, from its Codex log: Codex's error message made safe, or "" when the
 * thread id is not a UUID (nothing is read), or no log, end event or error is found. A log with
 * no end event yet is read again for up to 2 seconds.
 * @param {string | undefined} threadId
 * @param {{ home?: string, now?: () => number, sleep?: (ms: number) => Promise<void> }} [deps]
 *   the Codex folder (default codexHome()), the clock and the pause (tests inject them)
 * @returns {Promise<string>}
 */
export async function failureReason(threadId, deps = {}) {
  if (!threadId || !UUID.test(threadId)) return "";
  const home = deps.home ?? codexHome();
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? realSleep;
  const deadline = now() + END_WAIT_MS;
  for (;;) {
    const file = findLog(home, threadId);
    const said = file ? lastEndError(file) : null;
    if (said !== null) return safeMessage(said);
    if (now() >= deadline) return "";
    await sleep(RETRY_MS);
  }
}

/** The receipt's reason line. @param {string} reason from failureReason @returns {string} */
export const reasonLine = (reason) => `reason: ${reason ? JSON.stringify(reason) : NO_REASON}`;
