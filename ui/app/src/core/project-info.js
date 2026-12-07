// Facts about the project that do not come over the websocket: today the project folder, read
// once from GET /api/state (as loadState in ui/client/features/project/project-tree.js does).
// A failed or malformed answer leaves the folder "" (paths are then shown in full); a later load
// may try again. Creating an instance fetches nothing.
import { createStore } from "zustand/vanilla";
import { useStore as useZustandStore } from "zustand";

/** @typedef {{ dir: string }} ProjectInfo */
/** @typedef {(url: string) => Promise<{ ok: boolean, json: () => Promise<unknown> }>} FetchFn */

/**
 * @typedef {object} ProjectInfoStore
 * @property {import("zustand/vanilla").StoreApi<ProjectInfo>} api - the Zustand store
 * @property {() => Promise<void>} load - fetch /api/state once; never rejects
 * @property {() => string} getDir - the project folder, or "" while unknown
 */

/**
 * @param {{ fetch?: FetchFn }} [opts]
 * @returns {ProjectInfoStore}
 */
export function makeProjectInfo({ fetch = (url) => globalThis.fetch(url) } = {}) {
  const api = createStore(/** @returns {ProjectInfo} */ () => ({ dir: "" }));
  /** @type {Promise<void> | null} */
  let pending = null;
  let done = false;

  const request = async () => {
    try {
      const res = await fetch("/api/state");
      if (!res.ok) return;
      const body = /** @type {{ dir?: unknown } | null} */ (await res.json());
      const dir = body?.dir;
      if (typeof dir !== "string" || !dir) return;
      done = true;
      // Same dir → same state object → no notify (zustand vanilla.mjs:6 Object.is).
      api.setState((s) => (s.dir === dir ? s : { dir }), true);
    } catch {
      // the page works without the folder: paths are shown in full
    } finally {
      pending = null;
    }
  };

  return {
    api,
    getDir: () => api.getState().dir,
    load: () => {
      if (done) return Promise.resolve();
      pending ??= request();
      return pending;
    },
  };
}

/** The page's one instance; main.jsx starts its load. */
export const projectInfo = makeProjectInfo();

/**
 * React hook: the project folder, or "" while unknown or when /api/state failed.
 * @param {ProjectInfoStore} [store] - defaults to `projectInfo`
 * @returns {string}
 */
export function useProjectDir(store = projectInfo) {
  return useZustandStore(store.api, (s) => s.dir);
}
