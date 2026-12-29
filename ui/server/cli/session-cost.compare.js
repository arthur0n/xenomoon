// session-cost.compare.js — two runs of session-cost.js side by side. The sessions differ, so only rates
// are compared, and each change stands beside the spread between the sessions of the earlier run.
import { columnSum, count, grid } from "./session-cost.print.js";

/** @typedef {import("./session-cost.measure.js").Table} Table */
/** @typedef {import("./session-cost.print.js").Report} Report */
/** Name → value; null when its divisor is zero. @typedef {Record<string, number | null>} Rates */

/** A rate per issue is shown only when both runs name this many issues: issues differ by several times
 * in size, and under ten of them one large issue moves the average more than a fix does. */
const MIN_ISSUES = 10;
/** Two sessions give no spread worth the name. */
const MIN_SESSIONS = 3;
const PER_ISSUE = / per issue\b/;

/** Every rate two runs are compared on. @param {Record<string, Table>} t @returns {Rates} */
export function ratesOf(t) {
  const all = t.totals?.all ?? {};
  const div = (/** @type {number | undefined} */ a, /** @type {number | undefined} */ b) =>
    b ? (a ?? 0) / b : null;
  const sum = (/** @type {string} */ table, /** @type {string} */ column) =>
    columnSum(t[table], column);
  const issues = issueCount(t);
  const main = sum("context", "tokens");
  const { calls, dispatches } = all;
  /** @type {Rates} */
  const rates = {
    "tokens per call": div(all.tokens, calls),
    "main tokens per main call": div(main, sum("context", "calls")),
    "cost per call, $": div(all.cost, calls),
    "cache write per call": div(all.cacheWrite, calls),
    "main tokens above the threshold, %": div(100 * sum("context", "above"), main),
    "carry of big results per call (estimate)": div(sum("results", "carry"), calls),
    "rebuilt cache per call": div(sum("rebuilds", "tokens"), calls),
    "failed calls per 100 tool calls": div(100 * sum("failures", "count"), all.toolCalls),
    "gate repeats per 100 runs": div(100 * sum("gates", "repeats"), sum("gates", "runs")),
    "board characters per board call": div(sum("board", "chars"), sum("board", "calls")),
    "status-only turns per 100 turns": div(
      100 * sum("causes", "statusOnly"),
      sum("causes", "turns"),
    ),
    "sub-agent tokens per dispatch": div((all.tokens ?? 0) - main, dispatches),
    "start tokens per dispatch": div(sum("starts", "tokens"), sum("starts", "dispatches")),
    "start tokens read again per dispatch": div(sum("starts", "reread"), sum("starts", "dispatches")),
    "cost per issue, $": div(all.cost, issues),
    "tokens per issue": div(all.tokens, issues),
    "dispatches per issue": div(sum("issues", "dispatches"), issues),
    "reviews per issue": div(sum("issues", "reviews"), issues),
  }; // prettier-ignore
  for (const [agent, s] of Object.entries(t.starts ?? {}))
    rates[`start tokens, ${agent}`] = div(s.tokens, s.dispatches);
  return rates;
}

/** @param {Record<string, Table>} t @returns {number} */
const issueCount = (t) => Object.keys(t.issues ?? {}).length;

/** The standard deviation of a rate between sessions; null when fewer than three have it.
 * @param {Report} r @param {string} rate @returns {number | null} */
function spreadOf(r, rate) {
  const values = r.sessions.flatMap((s) => s.rates[rate] ?? []);
  if (values.length < MIN_SESSIONS) return null;
  const mean = values.reduce((n, v) => n + v, 0) / values.length;
  return Math.sqrt(values.reduce((n, v) => n + (v - mean) ** 2, 0) / values.length);
}

/** Why two runs cannot be compared; null when they can.
 * @param {Pick<Report, "options">} before @param {Pick<Report, "options">} after
 * @returns {string | null} */
export function compareRefusal({ options: b }, { options: a }) {
  const other = [
    ...(b.contextThreshold === a.contextThreshold
      ? []
      : [`--context-threshold ${b.contextThreshold} before and ${a.contextThreshold} now`]),
    ...(b.gateMinutes === a.gateMinutes
      ? []
      : [`--gate-minutes ${b.gateMinutes} before and ${a.gateMinutes} now`]),
  ];
  return other.length ? `the two runs used other limits: ${other.join(", ")}` : null;
}

/** @param {number | null | undefined} from @param {number | null | undefined} to
 * @param {number | null} spread @returns {string[]} the change, and the spread it is judged by */
function changeCells(from, to, spread) {
  if (from == null || to == null) return ["—", ""];
  const change = from ? `${(100 * (to / from - 1)).toFixed(0)}%` : "—";
  if (spread === null) return [change, "spread unknown"];
  const noise = Math.abs(to - from) < spread;
  return [change, `±${count(spread)}${noise ? ", within noise" : ""}`];
}

/** @param {Report} before @param {Report} after @returns {string} */
export function printCompare(before, after) {
  const b = ratesOf(before.tables);
  const a = ratesOf(after.tables);
  const issues = [issueCount(before.tables), issueCount(after.tables)];
  const enough = issues.every((n) => n >= MIN_ISSUES);
  const cell = (/** @type {number | null | undefined} */ n) => (n == null ? "—" : count(n));
  const rows = [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((k) => enough || !PER_ISSUE.test(k))
    .map((k) => [k, cell(b[k]), cell(a[k]), ...changeCells(b[k], a[k], spreadOf(before, k))]);
  return [
    `Rates, ${before.sessions.length} sessions before and ${after.sessions.length} after. An issue is one named by a call's issue field or a dispatch's #number.`,
    "Spread: the standard deviation between the sessions of the earlier run. A change smaller than it is within noise: it shows nothing.",
    ...(enough
      ? []
      : [
          `No rate per issue: ${issues[0]} issues before and ${issues[1]} after, at least ${MIN_ISSUES} in each are needed.`,
        ]),
    grid(["", "before", "after", "change", "spread before"], rows),
  ].join("\n");
}
