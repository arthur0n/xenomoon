// Facts about the project that do not come over the websocket: the whole GET /api/state answer
// (as loadState in ui/client/features/project/project-tree.js keeps it). load() fetches until one
// success; reload() always fetches (rescan button, end of a turn), one fetch at a time with at most
// one more queued. A failed or malformed answer keeps the last good state. Creating fetches nothing.
import { createStore } from "zustand/vanilla";
import { useStore as useZustandStore } from "zustand";

/** @typedef {import("../../../lib/types.js").ProjectState} ProjectState */
/** @typedef {{ dir: string, project: ProjectState | null }} ProjectInfo */
/** @typedef {(url: string) => Promise<{ ok: boolean, json: () => Promise<unknown> }>} FetchFn */

/**
 * @typedef {object} ProjectInfoStore
 * @property {import("zustand/vanilla").StoreApi<ProjectInfo>} api - the Zustand store
 * @property {() => Promise<void>} load - fetch /api/state until one success; never rejects
 * @property {() => Promise<void>} reload - fetch again; during a running fetch, queue one more
 * @property {() => string} getDir - the project folder, or "" while unknown
 */

/** Selector for useProject: the stored project object itself. @param {ProjectInfo} s */
export const selectProject = (s) => s.project;

/**
 * @param {{ fetch?: FetchFn }} [opts]
 * @returns {ProjectInfoStore}
 */
export function makeProjectInfo({ fetch = (url) => globalThis.fetch(url) } = {}) {
  const api = createStore(/** @returns {ProjectInfo} */ () => ({ dir: "", project: null }));
  /** @type {Promise<void> | null} */
  let running = null;
  /** @type {Promise<void> | null} */
  let queued = null;
  let done = false;

  const request = async () => {
    try {
      const res = await fetch("/api/state");
      if (!res.ok) return;
      const body = await res.json();
      if (!body || typeof body !== "object") return;
      const dir = /** @type {{ dir?: unknown }} */ (body).dir;
      if (typeof dir !== "string" || !dir) return;
      done = true;
      api.setState({ dir, project: /** @type {ProjectState} */ (body) }, true);
    } catch {
      // the page works without it: paths are shown in full, the last good state stays
    }
  };

  const start = () => {
    running = request().finally(() => {
      running = null;
    });
    return running;
  };

  /** @returns {Promise<void>} */
  const reload = () => {
    if (!running) return start();
    // `running` clears itself before this then-callback runs, so the queued call starts a fetch.
    queued ??= running.then(() => {
      queued = null;
      return reload();
    });
    return queued;
  };

  return {
    api,
    getDir: () => api.getState().dir,
    load: () => (done ? Promise.resolve() : (running ?? start())),
    reload,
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

/**
 * React hook: the whole /api/state answer, or null until one arrived.
 * @param {ProjectInfoStore} [store] - defaults to `projectInfo`
 * @returns {ProjectState | null}
 */
export function useProject(store = projectInfo) {
  return useZustandStore(store.api, selectProject);
}
