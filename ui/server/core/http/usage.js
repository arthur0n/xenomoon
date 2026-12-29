// Aggregate token usage from session NDJSON logs.
import { tokenSum } from "../../../lib/session-usage.js";
import { folderUsage } from "../../../lib/session-usage.files.js";
import { features } from "../feature-port.js";
import { LOG_DIR } from "../config.js";

/**
 * The denominator of the efficiency metric: a promotion the human ACCEPTED —
 * `approved` (decided, files not yet moved) or `promoted` (moved into the plugin).
 * `requested` is undecided and `rejected` is a refusal, so neither counts.
 *
 * Promotions are the only DURABLE record of an accepted change on disk. Completed
 * agent tasks look like a denser denominator but are not one: `pruneDoneTasks`
 * deletes every `owner:"agent"` + `done` task at each turn boundary (tasks-store.js,
 * called from session.js), so a count of them measures the current turn, not history.
 */
const ACCEPTED_STATUSES = new Set(["approved", "promoted"]);

/** How many of the heaviest sessions the tokens tab lists — enough to spot an outlier
 * run without turning the panel into a full log index. */
const TOP_SESSIONS = 10;

/** How many changes the human has accepted, across all sessions. @returns {number} */
function acceptedChanges() {
  return features()
    .promotions.readPromotions()
    .filter((p) => ACCEPTED_STATUSES.has(p.status)).length;
}

/**
 * Each log's tokens (sub-agents included) and its own cost: what the SDK's counter rose in that log
 * (the rule is in ui/lib/session-usage.js), so the totals count nothing twice.
 * @param {string} [dir] the log folder
 * @returns {{
 *   sessionCount: number,
 *   totalCount: number,
 *   totals: { input: number, output: number, cacheCreate: number, cacheRead: number, cost: number },
 *   hitRate: number,
 *   accepted: number,
 *   costPerAcceptedChange: number | null,
 *   tokensPerAcceptedChange: number | null,
 *   estimatedCount: number,
 *   topSessions: { name: string, input: number, output: number, cacheCreate: number, cacheRead: number, cost: number, estimated: boolean, total: number }[]
 * }} `estimatedCount` is the sessions in the totals whose cost is an estimate
 */
export function computeUsage(dir = LOG_DIR) {
  const logs = folderUsage(dir);
  /** @type {{ name: string, input: number, output: number, cacheCreate: number, cacheRead: number, cost: number, estimated: boolean, total: number }[]} */
  const sessions = [];
  for (const [f, u] of logs) {
    const { input, output, cacheCreate, cacheRead, cost, startEstimated: estimated } = u;
    const total = tokenSum(u);
    const name = f.replace(/^session-/, "").replace(/\.ndjson$/, "");
    if (total > 0)
      sessions.push({ name, input, output, cacheCreate, cacheRead, cost, estimated, total });
  }

  const totals = sessions.reduce(
    (acc, s) => ({
      input: acc.input + s.input,
      output: acc.output + s.output,
      cacheCreate: acc.cacheCreate + s.cacheCreate,
      cacheRead: acc.cacheRead + s.cacheRead,
      cost: acc.cost + s.cost,
    }),
    { input: 0, output: 0, cacheCreate: 0, cacheRead: 0, cost: 0 },
  );

  const hitRate =
    totals.cacheCreate + totals.cacheRead > 0
      ? Math.round((100 * totals.cacheRead) / (totals.cacheRead + totals.cacheCreate))
      : 0;

  sessions.sort((a, b) => b.total - a.total);

  // The efficiency metric the framework steers by: spend divided by what the human
  // actually took. Total tokens alone can only be driven down by doing less work;
  // this ratio only improves by turning spend into accepted changes. Both are null
  // with nothing accepted yet — a ratio over a zero denominator is not "infinitely
  // expensive", it is unmeasured, and the UI must say so rather than print ∞.
  const accepted = acceptedChanges();
  const spentTokens = totals.input + totals.output + totals.cacheCreate + totals.cacheRead;

  return {
    sessionCount: sessions.length,
    totalCount: logs.size,
    totals,
    hitRate,
    accepted,
    costPerAcceptedChange: accepted > 0 ? totals.cost / accepted : null,
    tokensPerAcceptedChange: accepted > 0 ? spentTokens / accepted : null,
    estimatedCount: sessions.filter((s) => s.estimated).length,
    topSessions: sessions.slice(0, TOP_SESSIONS),
  };
}
