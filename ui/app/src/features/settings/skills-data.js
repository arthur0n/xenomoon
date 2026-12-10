// The Skills window's requests (request / postJSON of core/request.js):
// GET /api/skills and /api/agent-skills; POST /api/skills, /api/agent-skills, /api/setup/skills with a
// JSON body. Each resolves to { ok: true, data } or { ok: false } (rejected fetch, unparsable body, a
// POST answer that is not JSON) and never throws; a non-2xx JSON answer passes its body through.
// No store: the windows hold what they load.
import { pageFetch, postJSON, request } from "../../core/request.js";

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
export function makeSkillsData({ fetch = pageFetch } = {}) {
  /** A GET's body is parsed whatever its status and content type. @param {string} url */
  const get = async (url) => {
    const answer = await request(fetch, url);
    return /** @type {Result} */ (answer ? await answer.read() : { ok: false });
  };

  /** @param {string} url @param {unknown} body */
  const post = async (url, body) => /** @type {Result} */ (await postJSON(fetch, url, body));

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
