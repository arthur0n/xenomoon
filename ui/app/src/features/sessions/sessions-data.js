// Recent sessions for the project page (the data of ui/client/features/sessions/sessions.js):
// GET /api/sessions without the resumed session, at most 12, in the server's order; a failure
// keeps the last list, and only the newest load's answer is stored. remove(id) DELETEs one, drops
// it from the list at once on 200/404, and loads again however the delete ended; a load started
// before that delete succeeded never shows it again.
import { createStore } from "zustand/vanilla";
import { useStore as useZustandStore } from "zustand";

/** @typedef {import("../../../../lib/types.js").RecentSession} RecentSession */
/** @typedef {{ list: RecentSession[] }} SessionsState */
/** @typedef {(url: string, init?: { method: string }) => Promise<{ ok: boolean, status?: number, json: () => Promise<unknown> }>} FetchFn */

export const MAX_SESSIONS = 12; // the old page's cap on rows

/**
 * @typedef {object} SessionsStore
 * @property {import("zustand/vanilla").StoreApi<SessionsState>} api - the Zustand store
 * @property {() => Promise<void>} load - GET /api/sessions; never rejects
 * @property {(id: string) => Promise<void>} remove - DELETE one, then load; never rejects
 */

/**
 * @param {{ fetch?: FetchFn, resumeId?: string | null | (() => string | null) }} [opts]
 * @returns {SessionsStore}
 */
export function makeSessions({
  fetch = (url, init) => globalThis.fetch(url, init),
  resumeId = null,
} = {}) {
  const api = createStore(/** @returns {SessionsState} */ () => ({ list: [] }));
  const resumed = () => (typeof resumeId === "function" ? resumeId() : resumeId);

  let generation = 0; // only the newest load's answer is stored; a superseded one is dropped

  const load = async () => {
    const mine = ++generation;
    try {
      const res = await fetch("/api/sessions");
      if (!res.ok) return;
      const body = await res.json();
      if (!Array.isArray(body) || mine !== generation) return;
      const skip = resumed();
      const list = /** @type {RecentSession[]} */ (body)
        .filter((s) => s.id !== skip)
        .slice(0, MAX_SESSIONS);
      api.setState({ list }, true);
    } catch {
      // keep the last list
    }
  };

  /** @param {string} id */
  const remove = async (id) => {
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
      // 200 {deleted:true} or 404 {deleted:false} (already gone): removed at once, here. Every
      // load started before this line is superseded by the load below (generation), so none of
      // them can show it again.
      if (res.ok || res.status === 404) {
        api.setState({ list: api.getState().list.filter((s) => s.id !== id) }, true);
      }
    } catch {
      // a rejected delete leaves the row; the list is loaded again either way
    }
    await load();
  };

  return { api, load, remove };
}

/** The resumed session's id from the page URL, read when needed (no `location` under node --test). */
const pageResumeId = () =>
  typeof location === "undefined" ? null : new URLSearchParams(location.search).get("resume");

/** The page's one instance; main.jsx starts its load. */
export const sessions = makeSessions({ resumeId: pageResumeId });

/**
 * React hook: the recent sessions, [] until the first load succeeded.
 * @param {SessionsStore} [store] - defaults to `sessions`
 * @returns {RecentSession[]}
 */
export function useRecentSessions(store = sessions) {
  return useZustandStore(store.api, (s) => s.list);
}
