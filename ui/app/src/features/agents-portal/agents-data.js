// The external ("paid") agents catalog for the project page: GET /api/agents; a non-empty list
// replaces the stored one, anything else keeps it (an empty list is returned, never stored); only
// the newest load's answer is stored. The poller loads at start, again after 15 s, then every 2 min.
import { createStore } from "zustand/vanilla";
import { useStore as useZustandStore } from "zustand";
import { pageFetch, request } from "../../core/request.js";

/** @typedef {import("../../../../lib/types.js").AgentPublicDescriptor} AgentDescriptor */
/** @typedef {{ catalog: AgentDescriptor[] | null }} AgentsState */
/** @typedef {(url: string) => Promise<{ json: () => Promise<unknown> }>} FetchFn */

export const FIRST_REFRESH_MS = 15_000; // the boot health sweep's verdict shows quickly
export const REFRESH_INTERVAL_MS = 2 * 60_000; // the slow poll

/**
 * @typedef {object} AgentsStore
 * @property {import("zustand/vanilla").StoreApi<AgentsState>} api - the Zustand store
 * @property {() => Promise<AgentDescriptor[] | null>} load - the list received (may be empty), null
 *   for a failed, unparsable or non-list answer; never rejects
 */

/** @param {{ fetch?: FetchFn }} [opts] @returns {AgentsStore} */
export function makeAgents({ fetch = pageFetch } = {}) {
  const api = createStore(/** @returns {AgentsState} */ () => ({ catalog: null }));
  let generation = 0; // only the newest load's answer is stored

  const load = async () => {
    const mine = ++generation;
    // The body is parsed whatever the status; endpoint missing or unreachable: keep what is shown.
    const answer = await request(fetch, "/api/agents");
    const body = answer ? await answer.read() : null;
    if (!body?.ok || !Array.isArray(body.data)) return null;
    const catalog = /** @type {AgentDescriptor[]} */ (body.data);
    if (catalog.length > 0 && mine === generation) api.setState({ catalog }, true);
    return catalog;
  };

  return { api, load };
}

/** The page's one instance; main.jsx starts its poller. */
export const agents = makeAgents();

/**
 * React hook: the stored catalog, null until the first usable answer.
 * @param {AgentsStore} [store] - defaults to `agents`
 * @returns {AgentDescriptor[] | null}
 */
export function useAgentCatalog(store = agents) {
  return useZustandStore(store.api, (s) => s.catalog);
}

/**
 * Timer functions in method form so the platform ones (whose handle types differ) fit.
 * @typedef {object} PollerDeps
 * @property {() => Promise<unknown>} load
 * @property {{ setTimeout(fn: () => void, ms: number): unknown }["setTimeout"]} setTimeout
 * @property {{ clearTimeout(h: unknown): void }["clearTimeout"]} clearTimeout
 * @property {{ setInterval(fn: () => void, ms: number): unknown }["setInterval"]} setInterval
 * @property {{ clearInterval(h: unknown): void }["clearInterval"]} clearInterval
 */

/** @param {PollerDeps} deps @returns {{ start: () => void, dispose: () => void }} */
export function makeAgentsPoller(deps) {
  /** @type {{ timeout: unknown, interval: unknown } | null} */
  let timers = null;
  const run = () => void deps.load();
  return {
    start: () => {
      if (timers) return;
      run();
      timers = {
        timeout: deps.setTimeout(run, FIRST_REFRESH_MS),
        interval: deps.setInterval(run, REFRESH_INTERVAL_MS),
      };
    },
    dispose: () => {
      if (!timers) return;
      deps.clearTimeout(timers.timeout);
      deps.clearInterval(timers.interval);
      timers = null;
    },
  };
}
