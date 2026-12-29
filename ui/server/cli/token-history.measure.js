// token-history.measure.js — the token history's measuring half: tagged sessions, the global
// snapshot, and which project's log folder to read. Pure helpers only, nothing from ui/server/core.
// What a session cost and used is ui/lib/session-usage.js: the rise of the SDK's cost counter in that
// log, and the tokens of the main session and its sub-agents.

import { projectLogDir } from "../../lib/project-paths.js";
import { addTokens, noTokens, tokenSum } from "../../lib/session-usage.js";
import { folderUsage } from "../../lib/session-usage.files.js";
import { projectsOf, readProfiles } from "./profiles.js";

/** @typedef {{ id: string, estSavingTok: number|null, landed: boolean, moved: boolean|"pending"|null, deltaTok: number|null, deltaCost: number|null, result: string|null }} Opportunity */
/** @typedef {{ input: number, output: number, cacheCreate: number, cacheRead: number, cost: number, total: number, turns: number, hitRate: number, costPerSession: number, costPerTurn: number, incompleteSessions: string[], estimatedSessions?: string[], byAgent?: Record<string, number> }} Covered */
/** `estimatedSessions`: the sessions in `cost` whose own cost is an estimate (session-usage.js).
 * @typedef {{ cost: number, total: number, hitRate: number, sessionCount: number, incompleteSessions: number, estimatedSessions?: number }} GlobalSnap */
/** `costMethod` is how `covered.cost` was computed, `globalCostMethod` how `global.cost` was: "rise" is
 * the counter's rise in each log, "last" its last value (a resumed log then holds the logs before it
 * too), and a missing one means every `total_cost_usd` was summed (inflated). `method` is what the
 * tokens count: "main-only" leaves the sub-agents out. `recost` corrects the covered figures only.
 * @typedef {"last" | "rise"} CostMethod
 * @typedef {"main-only" | "all-agents"} TokenMethod
 * @typedef {{ date: string, sessions: string[], covered: Covered, global: GlobalSnap, topOffender: string, opportunities: Opportunity[], processNote: string, costMethod?: CostMethod, globalCostMethod?: CostMethod, method?: TokenMethod }} RunRecord */
/** @typedef {{ _doc?: string, records: RunRecord[], covered?: import("./token-history.covered.js").CoveredEntry[] }} History */

/** How a run record written now computes a session's cost, and what its tokens count. */
export const COST_METHOD = "rise";
export const TOKEN_METHOD = "all-agents";

export const r4 = (/** @type {number} */ n) => Math.round(n * 1e4) / 1e4;
const hit = (/** @type {number} */ cr, /** @type {number} */ cc) =>
  cr + cc > 0 ? Math.round((100 * cr) / (cr + cc)) : 0;

/**
 * Metrics for exactly the covered session tags.
 * @param {string[]} tags
 * @param {() => string} logDir
 * @returns {Covered}
 */
export function measure(tags, logDir) {
  const logs = folderUsage(logDir());
  let tokens = noTokens();
  let cost = 0,
    turns = 0;
  /** @type {string[]} */
  const incompleteSessions = [];
  /** @type {string[]} */
  const estimatedSessions = [];
  /** @type {Record<string, number>} */
  const byAgent = {};
  for (const tag of tags) {
    const s = logs.get(`session-${tag}.ndjson`);
    if (!s) continue;
    if (s.incomplete) incompleteSessions.push(tag);
    if (s.startEstimated) estimatedSessions.push(tag);
    tokens = addTokens(tokens, s);
    cost += s.cost;
    turns += s.turns;
    for (const [who, n] of Object.entries(s.byAgent)) byAgent[who] = (byAgent[who] ?? 0) + n;
  }
  return {
    ...tokens,
    cost: r4(cost),
    total: tokenSum(tokens),
    turns,
    hitRate: hit(tokens.cacheRead, tokens.cacheCreate),
    costPerSession: tags.length ? r4(cost / tags.length) : 0,
    costPerTurn: turns ? r4(cost / turns) : 0,
    incompleteSessions,
    estimatedSessions,
    byAgent,
  };
}

/**
 * Snapshot of ALL session logs — the longitudinal trend line.
 * @param {() => string} logDir
 * @returns {GlobalSnap}
 */
export function globalSnapshot(logDir) {
  const logs = [...folderUsage(logDir()).values()].filter((s) => tokenSum(s) > 0);
  const tokens = logs.reduce(addTokens, noTokens());
  return {
    cost: r4(logs.reduce((n, s) => n + s.cost, 0)),
    total: tokenSum(tokens),
    hitRate: hit(tokens.cacheRead, tokens.cacheCreate),
    sessionCount: logs.length,
    incompleteSessions: logs.filter((s) => s.incomplete).length,
    estimatedSessions: logs.filter((s) => s.startEstimated).length,
  };
}

/** Which project's logs to read. Pure: the caller reads the install and exits on a refusal.
 * `flag` is a name in `projects` (the name wins) or else a directory path; no flag → the only
 * project of the map; an empty map → the legacy root `rootDir`; otherwise a refusal message.
 * @param {{ flag?: string, projects: { name: string, dir: string }[], rootDir?: string | null }} input
 * @returns {{ ok: true, dir: string } | { ok: false, message: string }} */
export function pickProject({ flag, projects, rootDir }) {
  if (flag !== undefined) {
    const named = projects.find((p) => p.name === flag);
    return { ok: true, dir: named ? named.dir : flag };
  }
  const only = projects.length === 1 ? projects[0] : undefined;
  if (only) return { ok: true, dir: only.dir };
  if (projects.length > 1)
    return {
      ok: false,
      message: `several projects in this install (${projects.map((p) => p.name).join(", ")}): pass --project <name>`,
    };
  if (rootDir) return { ok: true, dir: rootDir };
  return {
    ok: false,
    message:
      "no project: pass --project <name|dir> or add a project with `npm run install-project -- <dir>`",
  };
}

/** The log folder of the project `flag` picks in the install at `root` (see pickProject);
 * @param {string} root @param {string | undefined} flag
 * `project` is the picked project folder itself.
 * @returns {{ ok: true, dir: string, project: string } | { ok: false, message: string }} */
export function resolveLogDir(root, flag) {
  const saved = readProfiles(root);
  const picked = pickProject({
    flag,
    projects: projectsOf(root),
    rootDir: saved.ok ? saved.projectDir : null,
  });
  if (!picked.ok) return picked;
  return { ok: true, dir: projectLogDir(picked.dir), project: picked.dir };
}
