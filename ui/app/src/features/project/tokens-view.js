// Pure figures of the Settings window's Tokens section for the React page: the /api/usage answer as rows of data.

/** @typedef {{ name: string, input: number, output: number, cacheCreate: number, cacheRead: number, cost: number, estimated: boolean, total: number }} UsageSession */
/** @typedef {{ sessionCount: number, totalCount: number, estimatedCount: number, totals: { input: number, output: number, cacheCreate: number, cacheRead: number, cost: number }, hitRate: number, accepted: number, costPerAcceptedChange: number | null, tokensPerAcceptedChange: number | null, topSessions: UsageSession[] }} Usage */
/** @typedef {{ kind: "kv", key: string, value: string, hit?: boolean } | { kind: "divider" } | { kind: "head", text: string }} TokensRow */

export const TOKENS_NOTE =
  "Local estimate from SDK-reported usage — not billing-accurate; cache and cross-device usage may drift from the app meter.";

/** A token count as a compact string (e.g. 65.5M, 594K). @param {number} n @returns {string} */
export function fmtTokens(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

/** @param {string} key @param {string} value @param {boolean} [hit] @returns {TokensRow} */
const kv = (key, value, hit) =>
  hit ? { kind: "kv", key, value, hit } : { kind: "kv", key, value };
/** @type {TokensRow} */
const DIVIDER = { kind: "divider" };

/** The name of the cost row: it says when the total holds sessions whose cost is an estimate.
 * @param {number} estimated @returns {string} */
const costKey = (estimated) =>
  estimated > 0 ? `cost (${estimated} session${estimated === 1 ? "" : "s"} estimated)` : "cost";

/** The key/value rows of the tab, in order. @param {Usage} d @returns {TokensRow[]} */
export function tokensRows(d) {
  return [
    kv("cache hit rate", `${d.hitRate}%`, true),
    DIVIDER,
    kv("input", fmtTokens(d.totals.input)),
    kv("output", fmtTokens(d.totals.output)),
    kv("cache write", fmtTokens(d.totals.cacheCreate)),
    kv("cache read", fmtTokens(d.totals.cacheRead)),
    kv(costKey(d.estimatedCount), `$${d.totals.cost.toFixed(2)}`, true),
    DIVIDER,
    kv("sessions", `${d.sessionCount} / ${d.totalCount}`),
    DIVIDER,
    { kind: "head", text: "per accepted change" },
    kv("accepted changes", String(d.accepted)),
    kv(
      "cost / accepted",
      d.costPerAcceptedChange == null ? "—" : `$${d.costPerAcceptedChange.toFixed(2)}`,
      true,
    ),
    kv(
      "tokens / accepted",
      d.tokensPerAcceptedChange == null ? "—" : fmtTokens(d.tokensPerAcceptedChange),
    ),
  ];
}

/** The top-session rows; the newest name is the current run. [] when none.
 * @param {readonly UsageSession[]} sessions
 * @returns {{ current: boolean, label: string, meta: string, breakdown: string }[]} */
export function sessionRows(sessions) {
  if (!sessions.length) return [];
  const current = sessions.reduce((a, b) => (b.name > a.name ? b : a)).name;
  return sessions.map((s) => {
    const parts = s.name.match(/(\d{2})-(\d{2})T(\d{2})-(\d{2})/);
    const stamp = parts ? `${parts[1]}-${parts[2]} ${parts[3]}:${parts[4]}` : s.name.slice(0, 16);
    const isCurrent = s.name === current;
    return {
      current: isCurrent,
      label: isCurrent ? `${stamp} · current` : stamp,
      meta: `${fmtTokens(s.total)} tok · ${s.estimated ? "~" : ""}$${s.cost.toFixed(2)}`,
      breakdown: `in ${fmtTokens(s.input)} · out ${fmtTokens(s.output)} · cW ${fmtTokens(s.cacheCreate)} · cR ${fmtTokens(s.cacheRead)}`,
    };
  });
}
