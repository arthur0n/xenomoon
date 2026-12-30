// A registry of LIVE sessions keyed by SDK session id, so a reconnecting browser can re-attach to
// the same running session (and its in-flight sub-agents) instead of cold-resuming from disk. A
// session registers itself once its SDK session id is known (mid-stream, see connection.js
// buildSessionHooks' onSessionId) and removes itself on teardown. The map is empty after a server
// restart, so a reconnect then falls through to the disk-resume path in handleConnection.
// Two structures on purpose: `live` is keyed by SDK id and only filled mid-stream, while `tracked`
// holds every session by identity from start to teardown, for the status endpoint (issue #60).

/** @typedef {import("./connection.js").LiveSession} LiveSession */

/** @type {Map<string, LiveSession>} */
const live = new Map();

/** The still-running session for this resume id, or undefined if none (fresh / disk-resume).
 * @param {string | null} id @returns {LiveSession | undefined} */
export function getLive(id) {
  return id ? live.get(id) : undefined;
}

/** Is the session with this SDK id open now (#327: the board names a session by its id)?
 * @param {string | null | undefined} id @returns {boolean} */
export const isLiveId = (id) => getLive(id ?? null) !== undefined;

/** @param {string} id @param {LiveSession} ls */
export function registerLive(id, ls) {
  live.set(id, ls);
}

/** @param {string} id */
export function dropLive(id) {
  live.delete(id);
}

/** Every LiveSession from session start to teardown, by identity (independent of `live`).
 * @type {Set<LiveSession>} */
const tracked = new Set();

/** Status-change listeners (issue #92). @type {Set<() => void>} */
const listeners = new Set();
let notifyPending = false;

/** Register a listener called after the session status changed; returns its unsubscribe.
 * @param {() => void} listener @returns {() => void} */
export function onStatusChange(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Coalesced to one delivery per tick, in a microtask: callers assign the returned stamp and flip
// `busy` right after nextActivity() (stream.js, connection.js), so a listener must run after them.
function scheduleNotify() {
  if (notifyPending) return;
  notifyPending = true;
  queueMicrotask(() => {
    notifyPending = false;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (err) {
        console.error("[registry] status-change listener failed:", err);
      }
    }
  });
}

/** @param {LiveSession} ls */
export function trackSession(ls) {
  tracked.add(ls);
  scheduleNotify();
}

/** @param {LiveSession} ls */
export function untrackSession(ls) {
  tracked.delete(ls);
  scheduleNotify();
}

/** @returns {LiveSession[]} */
export function liveSessions() {
  return [...tracked];
}

/** The tracked session with this `key` (#156), also one with no SDK id yet; undefined if none.
 * @param {string | null} key @returns {LiveSession | undefined} */
export function findByKey(key) {
  if (!key) return undefined;
  for (const ls of tracked) if (ls.key === key) return ls;
  return undefined;
}

let activity = 0;

/** A process-wide strictly increasing activity stamp (first call returns 1). @returns {number} */
export function nextActivity() {
  scheduleNotify();
  return ++activity;
}
