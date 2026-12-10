// Facts about the project that do not come over the websocket: the whole GET /api/state answer
// (the page keeps it as served). load() fetches until one
// success; reload() always fetches (rescan button, end of a turn), one fetch at a time with at most
// one more queued. A failed or malformed answer keeps the last good state. Creating fetches nothing.
// setupStarted() clears `needsSetup` in the stored answer when the server says setup started, so the
// page keeps one copy of the flag. An answer to a request sent before that call may predate the
// start, so it cannot turn `needsSetup` back to true; an answer to a request sent after it is kept
// as served.
import { createStore } from "zustand/vanilla";
import { useStore as useZustandStore } from "zustand";
import { pageFetch, request as send } from "./request.js";

/** @typedef {import("../../../lib/types.js").ProjectState} ProjectState */
/** @typedef {import("./paths.js").PathFolders} PathFolders */
/** @typedef {{ dir: string, folders: PathFolders, project: ProjectState | null }} ProjectInfo */
/** @typedef {(url: string) => Promise<{ ok: boolean, json: () => Promise<unknown> }>} FetchFn */

/**
 * @typedef {object} ProjectInfoStore
 * @property {import("zustand/vanilla").StoreApi<ProjectInfo>} api - the Zustand store
 * @property {() => Promise<void>} load - fetch /api/state until one success; never rejects
 * @property {() => Promise<void>} reload - fetch again; during a running fetch, queue one more
 * @property {() => string} getDir - the project folder, or "" while unknown
 * @property {() => PathFolders} getFolders - the project and install folders; the same object until one changes
 * @property {() => void} setupStarted - the server's `setup_started`: `needsSetup` becomes false
 */

/** Selector for useProject: the stored project object itself. @param {ProjectInfo} s */
export const selectProject = (s) => s.project;

/** Selector for usePathFolders: the stored folders object itself. @param {ProjectInfo} s */
export const selectFolders = (s) => s.folders;

/** Selector for useNeedsSetup: true only when the stored answer says so. @param {ProjectInfo} s */
export const selectNeedsSetup = (s) => s.project?.needsSetup === true;

/** The folders before any answer: nothing is cut. @type {PathFolders} */
const NO_FOLDERS = {};

/**
 * @param {{ fetch?: FetchFn }} [opts]
 * @returns {ProjectInfoStore}
 */
export function makeProjectInfo({ fetch = pageFetch } = {}) {
  const api = createStore(
    /** @returns {ProjectInfo} */ () => ({ dir: "", folders: NO_FOLDERS, project: null }),
  );
  /** @type {Promise<void> | null} */
  let running = null;
  /** @type {Promise<void> | null} */
  let queued = null;
  let done = false;
  // Requests are numbered as they are sent; `startedAfter` is the number of the last one sent
  // before setupStarted() (-1: not called), so an answer can tell whether it predates the start.
  let sentCount = 0;
  let startedAfter = -1;

  const request = async () => {
    const id = ++sentCount;
    try {
      const answer = await send(fetch, "/api/state");
      if (!answer?.ok) return;
      const read = await answer.read();
      const body = read.ok ? read.data : null;
      if (!body || typeof body !== "object") return;
      const dir = /** @type {{ dir?: unknown }} */ (body).dir;
      if (typeof dir !== "string" || !dir) return;
      const raw = /** @type {{ installDir?: unknown }} */ (body).installDir;
      const install = typeof raw === "string" && raw ? raw : undefined;
      // The same folders object while neither folder changed, so a selector on it stays stable.
      const prev = api.getState().folders;
      const folders =
        prev.project === dir && prev.install === install ? prev : { project: dir, install };
      let project = /** @type {ProjectState} */ (body);
      if (id <= startedAfter && project.needsSetup) project = { ...project, needsSetup: false };
      done = true;
      api.setState({ dir, folders, project }, true);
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
    getFolders: () => selectFolders(api.getState()),
    load: () => (done ? Promise.resolve() : (running ?? start())),
    reload,
    setupStarted: () => {
      startedAfter = sentCount;
      const { project } = api.getState();
      if (project?.needsSetup) api.setState({ project: { ...project, needsSetup: false } });
    },
  };
}

/** The page's one instance; main.jsx starts its load. */
export const projectInfo = makeProjectInfo();

/**
 * React hook: the project and install folders for shortenPath ({} while unknown or when
 * /api/state failed); the same object between renders until a folder changes.
 * @param {ProjectInfoStore} [store] - defaults to `projectInfo`
 * @returns {PathFolders}
 */
export function usePathFolders(store = projectInfo) {
  return useZustandStore(store.api, selectFolders);
}

/**
 * React hook: the whole /api/state answer, or null until one arrived.
 * @param {ProjectInfoStore} [store] - defaults to `projectInfo`
 * @returns {ProjectState | null}
 */
export function useProject(store = projectInfo) {
  return useZustandStore(store.api, selectProject);
}

/**
 * React hook: true while the project is not set up and its setup has not started.
 * @param {ProjectInfoStore} [store] - defaults to `projectInfo`
 * @returns {boolean}
 */
export function useNeedsSetup(store = projectInfo) {
  return useZustandStore(store.api, selectNeedsSetup);
}
