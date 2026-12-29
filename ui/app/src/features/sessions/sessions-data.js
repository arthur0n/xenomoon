// Recent sessions for the project page :
// GET /api/sessions without the resumed session, at most 12, in the server's order; a failure
// keeps the last list, and only the newest load's answer is stored. remove(id) DELETEs one, drops
// it from the list at once on 200/404, and refreshes however the delete ended; a load started
// before that delete succeeded never shows it again. refresh() (on open and after a delete, #313)
// asks the server to name the sessions that need it (POST /api/session-names), then loads; while a
// row is naming the list is read again every POLL_MS, for at most POLL_FOR_MS.
import { createStore } from "zustand/vanilla";
import { useStore as useZustandStore } from "zustand";
import { pageFetch, postJSON, request } from "../../core/request.js";

/** @typedef {import("../../../../lib/types.js").RecentSession} RecentSession */
/** @typedef {{ list: RecentSession[] }} SessionsState */
/** @typedef {(url: string, init?: { method: string }) => Promise<{ ok: boolean, status?: number, json: () => Promise<unknown> }>} FetchFn */

export const MAX_SESSIONS = 12; // the cap on rows
export const POLL_MS = 2000; // the list is read again this often while a row is naming
export const POLL_FOR_MS = 90_000; // for at most this long

/**
 * @typedef {object} SessionsStore
 * @property {import("zustand/vanilla").StoreApi<SessionsState>} api - the Zustand store
 * @property {() => Promise<void>} load - GET /api/sessions; never rejects
 * @property {() => Promise<void>} refresh - POST /api/session-names, then load; never rejects
 * @property {(id: string) => Promise<void>} remove - DELETE one, then refresh; never rejects
 */

/**
 * @param {{ fetch?: FetchFn, resumeId?: string | null | (() => string | null),
 *   later?: (fn: () => void, ms: number) => unknown, now?: () => number }} [opts]
 * @returns {SessionsStore}
 */
export function makeSessions({
  fetch = pageFetch,
  resumeId = null,
  later = (fn, ms) => setTimeout(fn, ms),
  now = () => Date.now(),
} = {}) {
  const api = createStore(/** @returns {SessionsState} */ () => ({ list: [] }));
  const resumed = () => (typeof resumeId === "function" ? resumeId() : resumeId);

  let generation = 0; // only the newest load's answer is stored; a superseded one is dropped
  let pollTimer = false; // a re-read is waiting
  let pollUntil = 0; // the end of the current naming watch; 0 when nothing is naming

  /** While a row is naming, read the list again in POLL_MS, until POLL_FOR_MS passed. */
  const watch = () => {
    if (!api.getState().list.some((s) => s.naming)) {
      pollUntil = 0;
      return;
    }
    pollUntil ||= now() + POLL_FOR_MS;
    if (pollTimer || now() >= pollUntil) return;
    pollTimer = true;
    later(() => {
      pollTimer = false;
      void load();
    }, POLL_MS);
  };

  const load = async () => {
    const mine = ++generation;
    // a failure of any kind keeps the last list
    const answer = await request(fetch, "/api/sessions");
    if (!answer?.ok) return;
    const body = await answer.read();
    if (!body.ok || !Array.isArray(body.data) || mine !== generation) return;
    const skip = resumed();
    const list = /** @type {RecentSession[]} */ (body.data)
      .filter((s) => s.id !== skip)
      .slice(0, MAX_SESSIONS);
    api.setState({ list }, true);
    watch();
  };

  const refresh = async () => {
    await postJSON(fetch, "/api/session-names", {}); // whatever it answers, the list is read
    await load();
  };

  /** @param {string} id */
  const remove = async (id) => {
    const answer = await request(fetch, `/api/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    // 200 {deleted:true} or 404 {deleted:false} (already gone): removed at once, here. Every
    // load started before this line is superseded by the load below (generation), so none of
    // them can show it again. A rejected delete (null) leaves the row; the list is refreshed
    // either way (a session that moves up into the list may need its name).
    if (answer && (answer.ok || answer.status === 404)) {
      generation += 1; // at once: no load started before the delete can bring the row back
      api.setState({ list: api.getState().list.filter((s) => s.id !== id) }, true);
    }
    await refresh();
  };

  return { api, load, refresh, remove };
}

/** The resumed session's id from the page URL, read when needed (no `location` under node --test). */
const pageResumeId = () =>
  typeof location === "undefined" ? null : new URLSearchParams(location.search).get("resume");

/** The page's one instance; main.jsx starts its refresh and reloads it on `session_names`. */
export const sessions = makeSessions({ resumeId: pageResumeId });

/**
 * React hook: the recent sessions, [] until the first load succeeded.
 * @param {SessionsStore} [store] - defaults to `sessions`
 * @returns {RecentSession[]}
 */
export function useRecentSessions(store = sessions) {
  return useZustandStore(store.api, (s) => s.list);
}
