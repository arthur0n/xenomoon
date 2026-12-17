// The external ("paid") agents catalog for the project page: GET /api/agents, loaded by the Settings
// window's External agents section each time the window opens; a non-empty list replaces the stored
// one, anything else keeps it (an empty list is returned, never stored); only the newest load's
// answer is stored.
import { createStore } from "zustand/vanilla";
import { pageFetch, request } from "../../core/request.js";

/** @typedef {import("../../../../lib/types.js").AgentPublicDescriptor} AgentDescriptor */
/** @typedef {{ catalog: AgentDescriptor[] | null }} AgentsState */
/** @typedef {(url: string) => Promise<{ json: () => Promise<unknown> }>} FetchFn */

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

/** The page's one instance. */
export const agents = makeAgents();
