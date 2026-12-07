// The requests the Settings agent cards send (portal.js testAgent/runAgentAuth/runAgentSetup,
// settings.js save and "Apply & restart"), each exactly as ui/lib/json.js postJSON sends it.
// Like postJSON, any JSON answer is passed through whatever its status (a 400 `{ error }` reaches
// the card); a rejected fetch or a non-JSON answer resolves to `{ ok: false }`. Never throws.

/** @typedef {{ method: string, headers: Record<string, string>, body: string }} PostInit */
/** @typedef {(url: string, init: PostInit) => Promise<{ status: number, headers: { get(name: string): string | null }, json: () => Promise<unknown> }>} FetchFn */
/** @typedef {{ ok: true, data: unknown } | { ok: false }} RequestResult */

/**
 * @typedef {object} AgentRequests
 * @property {(id: string, body: Record<string, string>) => Promise<RequestResult>} check - POST /api/agents/:id/check
 * @property {(id: string, force: boolean) => Promise<RequestResult>} auth - POST /api/agents/:id/auth
 * @property {(id: string) => Promise<RequestResult>} setup - POST /api/agents/:id/setup
 * @property {(payload: Record<string, unknown>) => Promise<RequestResult>} save - POST /api/settings
 * @property {() => Promise<RequestResult>} restart - POST /api/restart
 */

/** @param {{ fetch?: FetchFn }} [opts] @returns {AgentRequests} */
export function makeAgentRequests({ fetch = (url, init) => globalThis.fetch(url, init) } = {}) {
  /** @param {string} url @param {unknown} body @returns {Promise<RequestResult>} */
  const post = async (url, body) => {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
        return { ok: false };
      }
      return { ok: true, data: await res.json() };
    } catch {
      return { ok: false };
    }
  };
  /** @param {string} id @param {string} verb */
  const agentPath = (id, verb) => `/api/agents/${encodeURIComponent(id)}/${verb}`;

  return {
    check: (id, body) => post(agentPath(id, "check"), body),
    auth: (id, force) => post(agentPath(id, "auth"), { force }),
    setup: (id) => post(agentPath(id, "setup"), {}),
    save: (payload) => post("/api/settings", payload),
    restart: () => post("/api/restart", {}),
  };
}

/** The page's one instance. */
export const agentRequests = makeAgentRequests();
