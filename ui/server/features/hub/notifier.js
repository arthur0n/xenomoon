// One laptop notification each time a hub row starts to wait on a new question (macOS only), and
// one per new board question or ASYNC TODO in the status `alerts` (#216), remembered apart.
// The listener remembers per row the key it last notified; a status that is not waiting clears it,
// a null or no-stream entry clears nothing. The texts reach osascript only through the environment.
// One command runs at a time, is ended at RUN_LIMIT_MS, and stop() leaves no child and no timer.
import { execFile } from "node:child_process";
import { issueLabel } from "../../../lib/issue-ref.js";

/** @typedef {import("./watcher.js").WatchEntry} WatchEntry */
/** @typedef {import("../../core/http/status.js").StatusPayload} StatusPayload */
/** @typedef {import("../../core/http/status.js").StatusAlert} StatusAlert */
/** @typedef {{ status: number | null, stdout: string, stderr: string }} NotifyRunResult */
/** @typedef {(file: string, args: string[], opts: { env: NodeJS.ProcessEnv, signal: AbortSignal }) => Promise<NotifyRunResult>} NotifyRun */
/** @typedef {{ title: string, body: string }} NotificationText */
/** @typedef {(file: string, args: string[], opts: { env: NodeJS.ProcessEnv, signal: AbortSignal }, cb: (err: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void) => unknown} ExecFileLike */
/** @typedef {(fn: () => void, ms: number) => unknown} SetTimer */
/** @typedef {(handle: any) => void} ClearTimer */

/** The script osascript runs; the texts are read from XM_TITLE / XM_BODY, never written into it. */
export const SCRIPT =
  'display notification (system attribute "XM_BODY") with title (system attribute "XM_TITLE")';
export const BODY_LIMIT = 200;
export const EMPTY_BODY = "It is waiting for you.";
/** A notification command still running after this many ms is ended and counts as a failure. */
export const RUN_LIMIT_MS = 10_000;
/** At most this many notifications wait behind the running one; beyond it the oldest is dropped. */
export const QUEUE_LIMIT = 20;
/** Keys remembered per waiting row (oldest dropped), so a card shown again does not notify twice. */
export const KEYS_PER_ROW = 20;

/** A run over `execFile` without a shell: aborting `signal` kills the child (SIGTERM); a non-zero
 * exit resolves with its code, a spawn failure or an abort with null.
 * @param {ExecFileLike} exec @returns {NotifyRun} */
export function makeDefaultRun(exec) {
  return (file, args, { env, signal }) =>
    new Promise((resolve) => {
      exec(file, args, { env, signal }, (err, stdout, stderr) => {
        const code = /** @type {{ code?: unknown } | null} */ (err)?.code;
        const status = err ? (typeof code === "number" ? code : null) : 0;
        resolve({ status, stdout: String(stdout), stderr: String(stderr) });
      });
    });
}

/** @type {NotifyRun} */
export const defaultRun = makeDefaultRun(execFile);

/** Title and body for a waiting status: line breaks become one space, the body is cut at
 * BODY_LIMIT code points (with "…"), an empty body says the project waits. A card that names its
 * issue (`waitingIssue`, #211) gives the title "<project>: #N waits for you".
 * @param {Pick<StatusPayload, "name" | "lastLine" | "waitingIssue">} status @returns {NotificationText} */
export function notificationText(status) {
  const issue = status.waitingIssue;
  const named = (typeof issue === "number" && issue > 0) || (typeof issue === "string" && issue !== ""); // prettier-ignore
  const title = named ? issueTitle(status.name, issue) : `${status.name} needs you`;
  return { title, body: bodyOf(status.lastLine) };
}

/** The body rule of every notification. @param {unknown} text @returns {string} */
function bodyOf(text) {
  const raw = typeof text === "string" ? text : "";
  const flat = raw.replace(/\s*[\r\n]+\s*/g, " ").trim();
  const points = Array.from(flat);
  const cut = points.length > BODY_LIMIT ? `${points.slice(0, BODY_LIMIT).join("")}…` : flat;
  return cut === "" ? EMPTY_BODY : cut;
}

/** The title of a notification about issue `issue` (#211): "<project>: #N <what>", a repo key
 * "<project>: x#N <what>" (#265, issueLabel).
 * @param {string} name @param {number | string} issue @param {string} [what] @returns {string} */
export const issueTitle = (name, issue, what = "waits for you") =>
  `${name}: ${issueLabel(issue)} ${what}`;

/** Title and body for one board alert (#216): a question asks, a to-do is an ASYNC TODO, a notice
 * tells (#241); one that
 * names its issue says it in the title (#211). The body is the card's own sentence.
 * @param {string} name @param {StatusAlert} alert @returns {NotificationText} */
function alertText(name, alert) {
  const todo = alert.kind === "todo";
  // A notice (#241) tells, it asks nothing.
  const notice = alert.kind === "notice";
  const plain = todo ? `${name}: ASYNC TODO` : notice ? `${name}: notice` : `${name} asks you`;
  const what = todo ? "ASYNC TODO" : notice ? "notice" : undefined;
  const title = alert.issue ? issueTitle(name, alert.issue, what) : plain;
  return { title, body: bodyOf(alert.text) };
}

/** The alerts of a status not yet sent for row `id`, and the row's memory set to the keys the
 * status holds now (a key that left and comes back alerts again). An older project server sends
 * no `alerts`: read as empty. Kept apart from the waiting-row memory.
 * @param {Map<string, Set<string>>} sent @param {string} id @param {StatusPayload} status
 * @returns {StatusAlert[]} */
function newAlerts(sent, id, status) {
  const alerts = Array.isArray(status.alerts) ? status.alerts : [];
  const keyOf = (/** @type {StatusAlert} */ a) => JSON.stringify([status.path, a.key]);
  const before = sent.get(id) ?? new Set();
  sent.set(id, new Set(alerts.map(keyOf)));
  return alerts.filter((a) => !before.has(keyOf(a)));
}

/** True when the status's waitingKey is the key of one of its board alerts (#216).
 * @param {StatusPayload} status @returns {boolean} */
const isAlertKey = (status) =>
  Array.isArray(status.alerts) && status.alerts.some((a) => a.key === status.waitingKey);

/** What identifies the question a waiting status shows: its project folder (a row can be pointed
 * at another project) with its waitingKey, else (an older project server) its text.
 * @param {StatusPayload} status @returns {string} */
function questionKey(status) {
  if (typeof status.waitingKey === "string")
    return JSON.stringify(["key", status.path, status.waitingKey]);
  const line = typeof status.lastLine === "string" ? status.lastLine : "";
  return JSON.stringify(["line", status.path, line]);
}

/** Remember `key` for row `id`; false when it was already remembered. The memory is bounded per
 * row by KEYS_PER_ROW and in rows by the projects on the machine (a row that left is kept).
 * @param {Map<string, string[]>} notified @param {string} id @param {string} key */
function rememberKey(notified, id, key) {
  const keys = notified.get(id) ?? [];
  if (keys.includes(key)) return false;
  keys.push(key);
  if (keys.length > KEYS_PER_ROW) keys.shift();
  notified.set(id, keys);
  return true;
}

/** The fixed text a failed run is logged with: never stderr, an error message or the environment,
 * which carry the project name and the question. @param {unknown} status */
const failureText = (status) =>
  typeof status === "number" ? `osascript exit ${status}` : "spawn error";

/** @typedef {{ job: { text: NotificationText, done: (shown: boolean) => void }, controller: AbortController, timer: unknown }} Active */

/**
 * One command at a time, in order; at most QUEUE_LIMIT wait (the oldest is dropped); each is ended
 * at RUN_LIMIT_MS. Every push resolves when its notification is done, dropped or stopped: true only
 * when `send` said it was shown, false when it failed, timed out, was dropped or stopped.
 * @param {{
 *   send: (text: NotificationText, signal: AbortSignal) => Promise<boolean>,
 *   failed: (why: string) => void,
 *   setTimer: SetTimer,
 *   clearTimer: ClearTimer,
 * }} deps
 */
function makeQueue({ send, failed, setTimer, clearTimer }) {
  /** @type {Active["job"][]} */
  const waiting = [];
  /** @type {Active | null} */
  let current = null;
  let stopped = false;

  /** @param {Active} active @param {boolean} shown */
  function finish(active, shown) {
    if (current !== active) return;
    current = null;
    clearTimer(active.timer);
    active.job.done(shown);
    next();
  }

  /** @param {Active} active */
  function timedOut(active) {
    if (current !== active) return;
    active.controller.abort();
    failed(`timeout (osascript ended after ${RUN_LIMIT_MS} ms)`);
    finish(active, false);
  }

  function next() {
    const job = stopped || current ? undefined : waiting.shift();
    if (!job) return;
    /** @type {Active} */
    const active = { job, controller: new AbortController(), timer: undefined };
    current = active;
    active.timer = setTimer(() => {
      timedOut(active);
    }, RUN_LIMIT_MS);
    void send(job.text, active.controller.signal).then((shown) => {
      finish(active, shown);
    });
  }

  return {
    /** @param {NotificationText} text @returns {Promise<boolean>} */
    push(text) {
      if (stopped) return Promise.resolve(false);
      return new Promise((done) => {
        waiting.push({ text, done });
        if (waiting.length > QUEUE_LIMIT) waiting.shift()?.done(false);
        next();
      });
    },
    stop() {
      stopped = true;
      for (const job of waiting.splice(0)) job.done(false);
      const active = current;
      if (!active) return;
      current = null;
      clearTimer(active.timer);
      active.controller.abort();
      active.job.done(false);
    },
  };
}

/**
 * @param {{
 *   run?: NotifyRun,
 *   platform?: NodeJS.Platform,
 *   enabled?: boolean,
 *   log?: (...args: unknown[]) => void,
 *   setTimeout?: SetTimer,
 *   clearTimeout?: ClearTimer,
 * }} [options]
 */
export function makeNotifier({
  run = defaultRun,
  platform = process.platform,
  enabled = true,
  log = console.error,
  setTimeout: setTimer = setTimeout,
  clearTimeout: clearTimer = clearTimeout,
} = {}) {
  /** @type {Map<string, string[]>} row id -> keys notified while the row stays waiting */
  const notified = new Map();
  /** @type {Map<string, Set<string>>} row id -> board alert keys already sent (#216) */
  const sentAlerts = new Map();
  let failureLogged = false;
  let stopped = false;

  /** @param {string} why a fixed text, never one that holds the notification's texts */
  function failed(why) {
    if (failureLogged) return;
    failureLogged = true;
    log("[hub] notification failed (logged once):", why);
  }

  /** Show one notification; never throws. True only when osascript ended with exit 0. An aborted
   * run (time limit or stop) reports nothing here.
   * @param {NotificationText} text @param {AbortSignal} signal @returns {Promise<boolean>} */
  async function show({ title, body }, signal) {
    try {
      const env = { ...process.env, XM_TITLE: title, XM_BODY: body };
      const result = await run("osascript", ["-e", SCRIPT], { env, signal });
      if (signal.aborted) return false;
      if (result?.status === 0) return true;
      failed(failureText(result?.status));
    } catch {
      if (!signal.aborted) failed(failureText(null));
    }
    return false;
  }

  const queue = makeQueue({ send: show, failed, setTimer, clearTimer });

  /** The waiting-row alert (forms, permission cards, a row's question, text waits). A row waiting
   * on a board question (its waitingKey is a key of its `alerts`) is left to the alerts path, so
   * one question gives one notification (#216).
   * @param {string} id @param {StatusPayload} status @returns {Promise<void>} */
  function waitingRow(id, status) {
    if (status.state !== "waiting") {
      notified.delete(id);
      return Promise.resolve();
    }
    if (isAlertKey(status)) return Promise.resolve();
    if (!rememberKey(notified, id, questionKey(status))) return Promise.resolve();
    return queue.push(notificationText(status)).then(() => {});
  }

  return {
    /** The watcher listener. Resolves when the notification it started (if any) is done, dropped
     * or stopped. @param {string} id @param {WatchEntry | null} entry @returns {Promise<void>} */
    onRowChange(id, entry) {
      if (stopped || !enabled || platform !== "darwin") return Promise.resolve();
      if (entry?.kind !== "stream") return Promise.resolve();
      const { status } = entry;
      const alerts = newAlerts(sentAlerts, id, status).map((a) =>
        queue.push(alertText(status.name, a)),
      );
      return Promise.all([...alerts, waitingRow(id, status)]).then(() => {});
    },
    /** One notification of the hub itself (the Mac check, #260), through the same queue. Resolves
     * true only when osascript ended with exit 0; false when it failed, timed out, was dropped or
     * stopped, and at once when the notifier is off, stopped or not on macOS.
     * @param {NotificationText} text @returns {Promise<boolean>} */
    announce(text) {
      if (stopped || !enabled || platform !== "darwin") return Promise.resolve(false);
      return queue.push(text);
    },
    /** End the running command, drop the waiting ones, clear the timer and the rows' memory;
     * later calls do nothing. */
    stop() {
      stopped = true;
      notified.clear();
      sentAlerts.clear();
      queue.stop();
    },
  };
}
