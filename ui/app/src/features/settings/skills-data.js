// The Skills window's requests, as the old page sends them (fetchJSON / postJSON of ui/lib/json.js):
// GET /api/skills and /api/agent-skills; POST /api/skills, /api/agent-skills, /api/setup/skills with a
// JSON body. Each resolves to { ok: true, data } or { ok: false } (rejected fetch, unparsable body, a
// POST answer that is not JSON) and never throws; a non-2xx JSON answer passes its body through.
// No store: the windows hold what they load.

/** @typedef {import("./skills-view.js").Result} Result */
/** @typedef {import("./skills-view.js").AgentSkillChange} AgentSkillChange */
/** @typedef {{ method: string, headers: Record<string, string>, body: string }} PostInit */
/** @typedef {(url: string, init?: PostInit) => Promise<{ headers: { get: (name: string) => string | null }, json: () => Promise<unknown> }>} FetchFn */

/**
 * @typedef {object} SkillsData
 * @property {() => Promise<Result>} loadSkills - GET /api/skills
 * @property {() => Promise<Result>} loadAgentSkills - GET /api/agent-skills
 * @property {(overrides: Record<string, string>) => Promise<Result>} saveSkills - POST /api/skills
 * @property {(changes: AgentSkillChange[]) => Promise<Result>} saveAgentSkills - POST /api/agent-skills
 * @property {(body: { context: string, overrides: Record<string, string> }) => Promise<Result>} saveSetup - POST /api/setup/skills
 */

/** @param {{ fetch?: FetchFn }} [opts] @returns {SkillsData} */
export function makeSkillsData({ fetch = (url, init) => globalThis.fetch(url, init) } = {}) {
  /** @param {string} url @returns {Promise<Result>} */
  const get = async (url) => {
    try {
      const res = await fetch(url);
      return { ok: true, data: await res.json() };
    } catch {
      return { ok: false };
    }
  };

  /** @param {string} url @param {unknown} body @returns {Promise<Result>} */
  const post = async (url, body) => {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!(res.headers.get("content-type") ?? "").includes("application/json"))
        return { ok: false };
      return { ok: true, data: await res.json() };
    } catch {
      return { ok: false };
    }
  };

  return {
    loadSkills: () => get("/api/skills"),
    loadAgentSkills: () => get("/api/agent-skills"),
    saveSkills: (overrides) => post("/api/skills", { overrides }),
    saveAgentSkills: (changes) => post("/api/agent-skills", { changes }),
    saveSetup: (body) => post("/api/setup/skills", body),
  };
}

/** The page's one instance. */
export const skillsData = makeSkillsData();
