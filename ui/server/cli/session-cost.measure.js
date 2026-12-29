// session-cost.measure.js — the tables of session-cost.js, from one session's facts. Every table is rows
// of counts that add up, so several sessions merge by adding. Pure.
import { isDispatch, MAIN } from "./session-cost.log.js";
import { agentName, changesFiles, failureOf, familyOf, gateKey, readKind } from "./session-cost.names.js"; // prettier-ignore

/** @typedef {import("./session-cost.log.js").SessionLog} SessionLog */
/** @typedef {import("./session-cost.log.js").Call} Call */
/** @typedef {import("./session-cost.log.js").ToolCall} ToolCall */
/** @typedef {import("./session-cost.log.js").ToolResult} ToolResult */
/** @typedef {import("../../lib/session-usage.js").LogUsage} LogUsage */
/** row → column → count. @typedef {Record<string, Record<string, number>>} Table */
/** @typedef {{ contextThreshold: number, gateMinutes: number }} Options */
/** @typedef {{ label: string, tag: string, at: string, tokens: number, what?: string, cost?: number, minutes?: number, kind?: string, calls?: number }} Top */
/** @typedef {{ label: string, tag: string, cost: number, startEstimated: boolean, tables: Record<string, Table>, turns: Top[], dispatches: Top[], results: Top[] }} Measured */

export const CHARS_PER_TOKEN = 4;
/** A tool result above this many characters is in the big-results table. */
export const BIG_RESULT = 10_000;
/** A call rebuilds the cache when it writes over 30k tokens and reads under 60% of the context before. */
const REBUILD_MIN = 30_000;
const REBUILD_READ = 0.6;
const TOP = 10;
const MINUTE = 60_000;

/** Add counts to a row. @param {Table} t @param {string} row @param {Record<string, number>} counts */
function add(t, row, counts) {
  const r = (t[row] ??= {});
  for (const [k, n] of Object.entries(counts)) r[k] = (r[k] ?? 0) + n;
}

/** @param {readonly Record<string, Table>[]} all @returns {Record<string, Table>} */
export function mergeTables(all) {
  /** @type {Record<string, Table>} */
  const out = {};
  for (const tables of all)
    for (const [name, table] of Object.entries(tables)) {
      const into = (out[name] ??= {});
      for (const [row, counts] of Object.entries(table)) add(into, row, counts);
    }
  return out;
}

/** @template T @param {readonly T[]} list @param {(x: T) => string} key @returns {Map<string, T[]>} */
function groupBy(list, key) {
  /** @type {Map<string, T[]>} */
  const out = new Map();
  for (const x of list) {
    const k = key(x);
    const g = out.get(k);
    if (g) g.push(x);
    else out.set(k, [x]);
  }
  return out;
}

const sum = (/** @type {readonly Call[]} */ calls) => calls.reduce((n, c) => n + c.context, 0);

/** Tokens by agent and model, and the sub-agents' start: the context of each one's first call, and how
 * much of it the later calls read again.
 * @param {SessionLog} log @param {Map<string, Call[]>} threads @returns {Record<string, Table>} */
function whoTables(log, threads) {
  /** @type {Table} */ const agents = {};
  /** @type {Table} */ const models = {};
  /** @type {Table} */ const starts = {};
  for (const c of log.calls) {
    add(agents, agentName(c.agent), { tokens: c.context, calls: 1 });
    add(models, c.model, { tokens: c.context, calls: 1 });
  }
  for (const [thread, calls] of threads) {
    const first = calls[0];
    // A thread whose dispatch is in an earlier log went on here: its first call is no start.
    if (!first || thread === MAIN || !log.tools.has(thread)) continue;
    // Estimate: the start stays in the context, so each later call reads it again from the cache.
    const reread = calls.slice(1).reduce((n, c) => n + Math.min(first.context, c.cacheRead), 0);
    add(starts, agentName(first.agent), { dispatches: 1, tokens: first.context, reread });
  }
  return { agents, models, starts };
}

/** Main calls above the threshold, and cache rebuilds by the idle gap before them.
 * @param {Map<string, Call[]>} threads @param {number} threshold @returns {Record<string, Table>} */
function contextTables(threads, threshold) {
  /** @type {Table} */ const context = {};
  /** @type {Table} */ const rebuilds = {};
  for (const [thread, calls] of threads) {
    const who = thread === MAIN ? "main" : "sub-agent";
    calls.forEach((c, i) => {
      if (thread === MAIN)
        add(context, c.context > threshold ? "above the threshold" : "below the threshold", {
          tokens: c.context,
          calls: 1,
          above: Math.max(0, c.context - threshold),
        });
      const prev = calls[i - 1];
      if (prev?.segment !== c.segment) return;
      if (c.cacheWrite <= REBUILD_MIN || c.cacheRead >= prev.context * REBUILD_READ) return;
      const gap = (c.ts - prev.end) / MINUTE;
      const after = gap > 60 ? "over 60 min" : gap > 5 ? "5 to 60 min" : "under 5 min";
      add(rebuilds, `${who}, idle ${after}`, { count: 1, tokens: c.cacheWrite });
    });
  }
  return { context, rebuilds };
}

/** Estimate: a result's tokens, read again by every later call of its thread until a compaction.
 * @param {ToolResult} r @param {Map<string, Call[]>} threads @returns {number} */
function carryOf(r, threads) {
  const later = (threads.get(r.thread) ?? []).filter(
    (c) => c.seq >= r.seq && c.segment === r.segment,
  );
  return Math.round((r.chars / CHARS_PER_TOKEN) * later.length);
}

/** Big results with their carry, file reads, failures. @param {SessionLog} log
 * @param {Map<string, Call[]>} threads @returns {Record<string, Table>} */
function resultTables(log, threads) {
  /** @type {Table} */ const results = {};
  /** @type {Table} */ const reads = {};
  /** @type {Table} */ const failures = {};
  /** @type {Table} */ const board = {};
  for (const r of log.results) {
    const tool = log.tools.get(r.id);
    if (r.chars > BIG_RESULT)
      add(results, familyOf(tool), { count: 1, chars: r.chars, carry: carryOf(r, threads) });
    const failure = failureOf(r);
    if (failure) add(failures, failure, { count: 1 });
    if (!tool) continue;
    const kind = failure ? null : readKind(tool);
    if (kind) add(reads, `${tool.name}, ${kind}`, { count: 1, chars: r.chars });
    if (tool.name === "mcp__ui__tasks") {
      const who = tool.thread === MAIN ? "main" : "sub-agent";
      add(board, `${who}: ${tool.input.op ?? "?"}`, { calls: 1, chars: r.chars });
    }
  }
  return { results, reads, failures, board };
}

/** Gate and test runs. A repeat is the same command within `minutes` with no change of a file seen
 * between. A command that writes and tests is a change before its test and after it: the log does not
 * say in which order. @param {ToolCall[]} tools @param {number} minutes @returns {Table} */
function gateTable(tools, minutes) {
  /** @type {Table} */
  const gates = {};
  /** @type {Map<string, { ts: number, changes: number }>} */
  const last = new Map();
  let changes = 0;
  for (const t of [...tools].sort((a, b) => a.ts - b.ts)) {
    const key = t.name === "Bash" ? gateKey(t.input.command ?? "") : null;
    const writes = changesFiles(t);
    if (writes) changes += 1;
    if (!key) continue;
    const before = last.get(key);
    const again = before?.changes === changes && t.ts - before.ts <= minutes * MINUTE;
    add(gates, "gate or test", { runs: 1, repeats: again ? 1 : 0 });
    last.set(key, { ts: t.ts, changes });
    if (writes) changes += 1;
  }
  return gates;
}

/** The issue a call names: its `issue` field, or `#12` in a dispatch description.
 * @param {ToolCall} t @returns {string | undefined} */
const issueOf = (t) =>
  t.input.issue ?? (isDispatch(t) ? /#(\d+)/.exec(t.input.description ?? "")?.[1] : undefined);

/** Review and audit calls, per kind and per issue. @param {ToolCall[]} tools @param {string} label
 * @returns {Record<string, Table>} */
function reviewTables(tools, label) {
  /** @type {Table} */ const reviews = {};
  /** @type {Table} */ const issues = {};
  for (const t of tools) {
    const issue = issueOf(t)?.replace(/^\D+/, "");
    const review = t.name === "mcp__ui__codex";
    if (review) add(reviews, `codex: ${t.input.kind ?? "?"}`, { calls: 1 });
    if (issue)
      add(issues, `${label} #${issue}`, {
        reviews: review ? 1 : 0,
        dispatches: isDispatch(t) ? 1 : 0,
      });
  }
  return { reviews, issues };
}

/** @param {SessionLog} log @param {string} label @param {string} tag
 * @returns {{ causes: Table, turns: Top[] }} */
function turnTables(log, label, tag) {
  /** @type {Table} */
  const causes = {};
  const calls = groupBy(log.calls, (c) => String(c.turn));
  const mainTools = groupBy(
    [...log.tools.values()].filter((t) => t.thread === MAIN),
    (t) => String(t.turn),
  );
  let start = log.first;
  const turns = log.turns.map((turn, i) => {
    const own = calls.get(String(i)) ?? [];
    const tokens = sum(own);
    const main = own.filter((c) => c.thread === MAIN);
    const statusOnly =
      !["owner", "compaction"].includes(turn.cause) &&
      main.length > 0 &&
      (mainTools.get(String(i)) ?? []).every((t) =>
        ["mcp__ui__tasks", "ToolSearch"].includes(t.name),
      );
    add(causes, turn.cause, {
      turns: 1,
      cost: turn.cost,
      tokens,
      statusOnly: statusOnly ? 1 : 0,
      statusTokens: statusOnly ? sum(main) : 0,
    });
    const at = new Date(turn.ts).toISOString();
    const minutes = Math.round((turn.ts - start) / MINUTE);
    start = turn.ts;
    return { label, tag, at, tokens, cost: turn.cost, minutes, kind: turn.cause };
  });
  return { causes, turns };
}

/** The big results one by one, the carry as their tokens. @param {SessionLog} log
 * @param {Map<string, Call[]>} threads @param {{ label: string, tag: string }} name @returns {Top[]} */
const bigResults = (log, threads, { label, tag }) =>
  log.results.flatMap((r) => {
    const tool = log.tools.get(r.id);
    if (!tool || r.chars <= BIG_RESULT) return [];
    const what = (tool.input.command ?? tool.input.file_path ?? "").slice(0, 160);
    const at = new Date(tool.ts).toISOString();
    return [{ label, tag, at, tokens: carryOf(r, threads), kind: familyOf(tool), what }];
  });

/** @param {readonly Top[]} list @returns {Top[]} the ten with the most tokens */
export const topOf = (list) => [...list].sort((a, b) => b.tokens - a.tokens).slice(0, TOP);

/** One session's tables. `usage` is the log's own cost and output (session-usage.js).
 * @param {SessionLog} log @param {LogUsage} usage @param {{ label: string, tag: string }} name
 * @param {Options} options @returns {Measured} */
export function measureSession(log, usage, { label, tag }, { contextThreshold, gateMinutes }) {
  const threads = groupBy(log.calls, (c) => c.thread);
  const tools = [...log.tools.values()];
  const { causes, turns } = turnTables(log, label, tag);
  const dispatched = tools.filter(isDispatch);
  /** @type {Table} */
  const totals = {};
  add(totals, "all", { sessions: 1, cost: usage.cost, output: usage.output });
  for (const c of log.calls)
    add(totals, "all", { calls: 1, tokens: c.context, input: c.input, cacheRead: c.cacheRead, cacheWrite: c.cacheWrite }); // prettier-ignore
  add(totals, "all", { dispatches: dispatched.length, toolCalls: tools.length });
  const dispatches = dispatched.map((t) => {
    const calls = threads.get(t.id) ?? [];
    const end = calls.at(-1)?.end ?? t.ts;
    return {
      label,
      tag,
      at: new Date(t.ts).toISOString(),
      tokens: sum(calls),
      calls: calls.length,
      minutes: Math.round((end - t.ts) / MINUTE),
      kind: agentName(t.input.subagent_type ?? "general-purpose"),
      what: t.input.description ?? "",
    };
  });
  return {
    label,
    tag,
    cost: usage.cost,
    startEstimated: usage.startEstimated,
    tables: {
      totals,
      ...whoTables(log, threads),
      causes,
      ...contextTables(threads, contextThreshold),
      ...resultTables(log, threads),
      gates: gateTable(tools, gateMinutes),
      ...reviewTables(tools, label),
    },
    turns: topOf(turns),
    dispatches: topOf(dispatches),
    results: topOf(bigResults(log, threads, { label, tag })),
  };
}
