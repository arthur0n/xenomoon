// session-cost.print.js — the text of session-cost.js: the tables of one run. Pure: it returns the text.
import { BIG_RESULT, CHARS_PER_TOKEN } from "./session-cost.measure.js";

/** @typedef {import("./session-cost.measure.js").Table} Table */
/** @typedef {import("./session-cost.measure.js").Top} Top */
/** @typedef {import("./session-cost.measure.js").Options} Options */
/** `rates` are the session's own (session-cost.compare.js), for the spread between sessions.
 * @typedef {{ label: string, tag: string, cost: number, startEstimated: boolean, tokens: number, output: number, mainShare: number, calls: number, turns: number, dispatches: number, rates: Record<string, number | null> }} SessionRow */
/** @typedef {{ options: Options, sessions: SessionRow[], skipped: string[], tables: Record<string, Table>, turns: Top[], dispatches: Top[], results: Top[] }} Report */

/** @param {number} n @returns {string} */
export const count = (n) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(0)}k` : String(round(n));
const round = (/** @type {number} */ n) => (n >= 100 ? Math.round(n) : Math.round(n * 100) / 100);
const share = (/** @type {number} */ part, /** @type {number} */ whole) =>
  whole > 0 ? `${((100 * part) / whole).toFixed(1)}%` : "—";
const usd = (/** @type {number} */ n) => `$${n.toFixed(2)}`;

/** @param {string[]} head @param {string[][]} rows @returns {string} */
export function grid(head, rows) {
  if (!rows.length) return "  none";
  const all = [head, ...rows];
  const width = head.map((_, i) => Math.max(...all.map((r) => (r[i] ?? "").length)));
  return all
    .map((r) => {
      const cells = r.map((c, i) => (i ? c.padStart(width[i] ?? 0) : c.padEnd(width[i] ?? 0)));
      return `  ${cells.join("  ").trimEnd()}`;
    })
    .join("\n");
}

/** One cell of a table: from its row's counts, and the whole's tokens and cache writes.
 * @typedef {[string, (r: Record<string, number>) => string]} Column */

/** @param {string} title @param {Table | undefined} table @param {string} by the column to sort on
 * @param {Column[]} columns @param {{ sum?: boolean }} [o] `sum` adds a row for all rows together
 * @returns {string} */
function section(title, table, by, columns, { sum = false } = {}) {
  const rows = Object.entries(table ?? {}).sort((a, b) => (b[1][by] ?? 0) - (a[1][by] ?? 0));
  if (sum && rows.length > 1) rows.push(["all rows", sumOf(rows.map(([, r]) => r))]);
  return `${title}\n${grid(
    ["", ...columns.map(([head]) => head)],
    rows.map(([name, r]) => [name, ...columns.map(([, cell]) => cell(r))]),
  )}`;
}

/** @param {readonly Record<string, number>[]} rows @returns {Record<string, number>} */
function sumOf(rows) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const r of rows) for (const [k, n] of Object.entries(r)) out[k] = (out[k] ?? 0) + n;
  return out;
}

/** @param {Report} r @returns {Record<string, number>} */
const totalsOf = (r) => r.tables.totals?.all ?? {};
/** @param {Table | undefined} t @param {string} column @returns {number} */
export const columnSum = (t, column) =>
  Object.values(t ?? {}).reduce((n, r) => n + (r[column] ?? 0), 0);

/** @param {Report} report @returns {string[]} */
function tables(report) {
  const { tables: t, options } = report;
  const all = totalsOf(report);
  const tokens = all.tokens ?? 0;
  /** @param {string} key @param {string} [head] @returns {Column} */
  const num = (key, head = key) => [head, (r) => count(r[key] ?? 0)];
  /** @param {string} key @param {string} [head] @returns {Column} */
  const part = (key, head = "share") => [head, (r) => share(r[key] ?? 0, tokens)];
  /** @param {string} head @param {string} over @param {string} under @returns {Column} */
  const per = (head, over, under) => [head, (r) => count(r[under] ? (r[over] ?? 0) / r[under] : 0)];
  const main = columnSum(t.context, "tokens");
  const limit = count(options.contextThreshold);
  return [
    section("Who used the tokens", t.agents, "tokens", [num("tokens"), part("tokens"), num("calls")]),
    section("Model", t.models, "tokens", [num("tokens"), part("tokens"), num("calls")]),
    section("What started a turn (tokens: all that ran in it, background sub-agents too)", t.causes, "cost", [
      num("turns"), ["cost", (r) => usd(r.cost ?? 0)], num("tokens"),
      ["status-only turns", (r) => count(r.statusOnly ?? 0)], ["their main tokens", (r) => count(r.statusTokens ?? 0)],
    ]),
    section("Sub-agent start: the context of the first call, and that context read again by the later calls", t.starts, "reread", [
      num("dispatches"), per("tokens each", "tokens", "dispatches"), num("tokens", "first calls"), part("tokens"),
      num("reread", "read again (estimate)"), part("reread"),
    ], { sum: true }),
    section(`Main session context (threshold ${limit} tokens)`, t.context, "tokens", [
      num("calls"), num("tokens", "whole calls"), part("tokens"), ["of main", (r) => share(r.tokens ?? 0, main)],
      num("above", `their part above ${limit}`), part("above"),
    ]),
    section(`Tool results over ${count(BIG_RESULT)} characters (carry is an estimate)`, t.results, "carry", [
      num("count"), num("chars"), num("carry"), part("carry"),
    ]),
    section("File reads, whole or in part", t.reads, "chars", [num("count"), num("chars"), per("chars each", "chars", "count")]),
    section("Cache rebuilds by the idle gap before them", t.rebuilds, "tokens", [
      num("count"), num("tokens"), ["of cache writes", (r) => share(r.tokens ?? 0, all.cacheWrite ?? 0)],
    ], { sum: true }),
    section("Refused and failed tool calls", t.failures, "count", [
      num("count"), ["of tool calls", (r) => share(r.count ?? 0, all.toolCalls ?? 0)],
    ]),
    section(`Gate and test runs (repeats: a lower bound, the same command within ${options.gateMinutes} min and nothing between that may write)`, t.gates, "runs", [num("runs"), num("repeats")]),
    section("Task board calls", t.board, "chars", [num("calls"), num("chars"), per("chars each", "chars", "calls")]),
    section("Review and audit calls", t.reviews, "calls", [num("calls")]),
    section("Issues with the most reviews", mostReviewed(t.issues), "reviews", [num("reviews"), num("dispatches")]),
  ]; // prettier-ignore
}

/** @param {Table | undefined} issues @returns {Table} */
const mostReviewed = (issues) =>
  Object.fromEntries(
    Object.entries(issues ?? {})
      .filter(([, r]) => (r.reviews ?? 0) > 0)
      .sort((a, b) => (b[1].reviews ?? 0) - (a[1].reviews ?? 0))
      .slice(0, 5),
  );

/** @param {string} title @param {readonly Top[]} list @param {boolean} detail @returns {string} */
function tops(title, list, detail) {
  const rows = list.map((x) => [
    `${x.label} ${x.tag.slice(0, 16)}`,
    x.at.slice(5, 16).replace("T", " "),
    count(x.tokens),
    x.kind ?? "",
    x.cost === undefined ? "" : usd(x.cost),
    x.minutes === undefined ? "" : `${x.minutes} min`,
    detail ? (x.what ?? "").replace(/\s+/g, " ") : "",
  ]);
  return `${title}\n${grid(["session", "at", "tokens", "kind", "cost", "ran", ""], rows)}`;
}

const HEADER = [
  "Cost: the rise of the SDK's cost counter in each log, sub-agents included.",
  "Tokens: input + cache read + cache write of every model call, one per message id, sub-agents included.",
  "Output is known per session only (modelUsage), so no share counts it.",
  `Estimate, carry: characters / ${CHARS_PER_TOKEN} x the later calls of the same agent before a compaction.`,
  "Estimate, start context read again: the tokens of a sub-agent's first call (its brief is part of them) x its later calls, at most what each call read from the cache.",
];

const CANNOT_TELL =
  "The log cannot tell: output tokens per agent or turn, the cost of one dispatch, what a sub-agent" +
  " started in an earlier log began with, or a change of a file outside the session. A turn that was" +
  " killed has no cost of its own: the log that resumes it pays it. A resumed log whose carried-in" +
  " tokens fit no earlier log has an estimated start (1 of 429 logs on 2026-12-29, $7.98 of $8,078).";

/** What the total holds that is an estimate; empty when nothing is.
 * @param {readonly SessionRow[]} sessions @returns {string[]} */
function estimatedLine(sessions) {
  const some = sessions.filter((s) => s.startEstimated);
  if (!some.length) return [];
  const cost = usd(some.reduce((n, s) => n + s.cost, 0));
  const many = some.length === 1 ? "1 session" : `${some.length} sessions`;
  return [
    `~: ${many} (${cost}) ${some.length === 1 ? "has" : "have"} an estimated start: no earlier log explains what the counter carried in`,
  ];
}

/** @param {Report} report @param {{ detail: boolean }} show @returns {string} */
export function printReport(report, { detail }) {
  const all = totalsOf(report);
  const tokens = all.tokens ?? 0;
  const sessions = report.sessions.map((s) => [
    `${s.label} ${s.tag.slice(0, 16)}`,
    `${s.startEstimated ? "~" : ""}${usd(s.cost)}`,
    ...[count(s.tokens), `${(100 * s.mainShare).toFixed(0)}%`, count(s.output)],
    ...[count(s.calls), count(s.turns), count(s.dispatches)],
  ]);
  const split = [
    `${usd(all.cost ?? 0)}, ${count(tokens)} tokens, output ${count(all.output ?? 0)}`,
    ...estimatedLine(report.sessions),
    `cache read ${share(all.cacheRead ?? 0, tokens)}, cache write ${share(all.cacheWrite ?? 0, tokens)}, fresh input ${share(all.input ?? 0, tokens)}`,
  ];
  return [
    HEADER.join("\n"),
    `Sessions\n${grid(["", "cost", "tokens", "main", "output", "calls", "turns", "dispatches"], sessions)}`,
    ...(report.skipped.length
      ? [`No finished session with real work: ${report.skipped.join(", ")}`]
      : []),
    `All ${report.sessions.length} sessions\n  ${split.join("\n  ")}`,
    ...tables(report),
    tops("Top 10 turns by tokens", report.turns, detail),
    tops("Top 10 dispatches by tokens", report.dispatches, detail),
    tops("Top 10 tool results by carry (estimate)", report.results, detail),
    CANNOT_TELL,
  ].join("\n\n");
}
