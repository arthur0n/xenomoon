// token-history.measure.js — the token history's measuring half: parse one session log, measure
// tagged sessions, the global snapshot, and which project's log folder to read.
// Self-contained on purpose (see token-history.js): pure helpers only, nothing from ui/server/core.
// A session's cost is the LAST `total_cost_usd` of its `result` events: the field is cumulative.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";
import { projectLogDir } from "../../lib/project-paths.js";
import { projectsOf, readProfiles } from "./profiles.js";

/** @typedef {{ input_tokens?: number, output_tokens?: number, cache_creation_input_tokens?: number, cache_read_input_tokens?: number }} Usage */
/** @typedef {{ message?: { type?: string, usage?: Usage, total_cost_usd?: number, message?: { id?: string, usage?: Usage } } }} LogLine */
/** @typedef {{ id: string, estSavingTok: number|null, landed: boolean, moved: boolean|"pending"|null, deltaTok: number|null, deltaCost: number|null, result: string|null }} Opportunity */
/** @typedef {{ input: number, output: number, cacheCreate: number, cacheRead: number, cost: number, total: number, turns: number, hitRate: number, costPerSession: number, costPerTurn: number, incompleteSessions: string[] }} Covered */
/** @typedef {{ cost: number, total: number, hitRate: number, sessionCount: number, incompleteSessions: number }} GlobalSnap */
/** `costMethod` is how `covered.cost` was computed, `globalCostMethod` how `global.cost` was; a
 * missing one means every `total_cost_usd` was summed (inflated). `recost` sets only `costMethod`.
 * @typedef {{ date: string, sessions: string[], covered: Covered, global: GlobalSnap, topOffender: string, opportunities: Opportunity[], processNote: string, costMethod?: "last", globalCostMethod?: "last" }} RunRecord */
/** @typedef {{ _doc?: string, records: RunRecord[], covered?: import("./token-history.covered.js").CoveredEntry[] }} History */

/** How a run record written now computes a session's cost. */
export const COST_METHOD = "last";

export const r4 = (/** @type {number} */ n) => Math.round(n * 1e4) / 1e4;
const hit = (/** @type {number} */ cr, /** @type {number} */ cc) =>
  cr + cc > 0 ? Math.round((100 * cr) / (cr + cc)) : 0;

/**
 * Sum one session log. `message.usage` + `message.total_cost_usd` live on the SDK `result`
 * events (one per turn), so summing usage-bearing lines yields the session total and `turns`.
 * A session killed mid-turn (rate limit, crash, closed server) has NO result events — its
 * spend would silently count as $0. Fallback: sum the per-API-call usage on assistant events
 * (deduped by API message id — streaming logs repeat the same usage per content block) and
 * mark the session `incomplete` (token totals recovered; cost stays unknown/0).
 * @param {string} file
 * @returns {{ input: number, output: number, cacheCreate: number, cacheRead: number, cost: number, turns: number, incomplete: boolean }}
 */
/** Fold one Usage into a mutable accumulator.
 * @param {{ input: number, output: number, cacheCreate: number, cacheRead: number }} a
 * @param {Usage} u */
function addUsage(a, u) {
  a.input += u.input_tokens ?? 0;
  a.output += u.output_tokens ?? 0;
  a.cacheCreate += u.cache_creation_input_tokens ?? 0;
  a.cacheRead += u.cache_read_input_tokens ?? 0;
}

/** Fold an assistant event's per-API-call usage into the fallback accumulator, deduped by
 * API message id (streaming logs repeat the same usage per content block).
 * @param {{ id?: string, usage?: Usage } | undefined} am
 * @param {{ input: number, output: number, cacheCreate: number, cacheRead: number }} api
 * @param {Set<string>} seen */
function foldApiUsage(am, api, seen) {
  if (am?.usage && am.id && !seen.has(am.id)) {
    seen.add(am.id);
    addUsage(api, am.usage);
  }
}

/**
 * @param {string} file
 * @returns {{ input: number, output: number, cacheCreate: number, cacheRead: number, cost: number, turns: number, incomplete: boolean }}
 */
export function parseSession(file) {
  const result = { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 };
  const api = { input: 0, output: 0, cacheCreate: 0, cacheRead: 0 };
  let cost = 0,
    turns = 0;
  const seenApiMsg = /** @type {Set<string>} */ (new Set());
  try {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line) continue;
      try {
        const m = /** @type {LogLine} */ (parseJSON(line))?.message;
        if (!m) continue;
        // `total_cost_usd` is cumulative per session: the last result event holds the session cost.
        if (m.type === "result" && typeof m.total_cost_usd === "number") cost = m.total_cost_usd;
        foldApiUsage(m.message, api, seenApiMsg);
        // Only SDK `result` events are turns — `system` events (thinking_tokens,
        // task_progress) carry a zero-stub usage that must not count.
        if (m.type === "result" && m.usage) {
          turns += 1;
          addUsage(result, m.usage);
        }
      } catch {}
    }
  } catch {}
  const incomplete = turns === 0 && seenApiMsg.size > 0;
  return { ...(incomplete ? api : result), cost, turns, incomplete };
}

/**
 * Metrics for exactly the covered session tags.
 * @param {string[]} tags
 * @param {() => string} logDir
 * @returns {Covered}
 */
export function measure(tags, logDir) {
  let input = 0,
    output = 0,
    cacheCreate = 0,
    cacheRead = 0,
    cost = 0,
    turns = 0;
  /** @type {string[]} */
  const incompleteSessions = [];
  for (const tag of tags) {
    const s = parseSession(path.join(logDir(), `session-${tag}.ndjson`));
    if (s.incomplete) incompleteSessions.push(tag);
    input += s.input;
    output += s.output;
    cacheCreate += s.cacheCreate;
    cacheRead += s.cacheRead;
    cost += s.cost;
    turns += s.turns;
  }
  const total = input + output + cacheCreate + cacheRead;
  return {
    input,
    output,
    cacheCreate,
    cacheRead,
    cost: r4(cost),
    total,
    turns,
    hitRate: hit(cacheRead, cacheCreate),
    costPerSession: tags.length ? r4(cost / tags.length) : 0,
    costPerTurn: turns ? r4(cost / turns) : 0,
    incompleteSessions,
  };
}

/**
 * Snapshot of ALL session logs — the longitudinal trend line.
 * @param {() => string} logDir
 * @returns {GlobalSnap}
 */
export function globalSnapshot(logDir) {
  let files = /** @type {string[]} */ ([]);
  try {
    files = readdirSync(logDir()).filter((f) => f.endsWith(".ndjson"));
  } catch {}
  let cost = 0,
    total = 0,
    cacheCreate = 0,
    cacheRead = 0,
    sessionCount = 0,
    incompleteSessions = 0;
  for (const f of files) {
    const s = parseSession(path.join(logDir(), f));
    const t = s.input + s.output + s.cacheCreate + s.cacheRead;
    if (t <= 0) continue;
    sessionCount += 1;
    if (s.incomplete) incompleteSessions += 1;
    cost += s.cost;
    total += t;
    cacheCreate += s.cacheCreate;
    cacheRead += s.cacheRead;
  }
  return {
    cost: r4(cost),
    total,
    hitRate: hit(cacheRead, cacheCreate),
    sessionCount,
    incompleteSessions,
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
