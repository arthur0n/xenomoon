// Pure rules of the session strip and topbar texts for the React project page.
// Mirrors ui/client/features/activity/statusbar.js (which writes the DOM directly):
// context meter, plan usage, usage text, model texts and the session status line.

/** @typedef {import("../../../../client/core/store.js").State} State */

/** @typedef {{ width: string, barClass: string, labelClass: string, label: string }} ContextMeter */

/** Context-window meter: hot at >= 70 %, warn at >= 50 %.
 * @param {State["session"]} sess @returns {ContextMeter} */
export function contextMeter(sess) {
  const pct = sess.contextPct;
  if (pct == null) return { width: "0", barClass: "ctx-bar", labelClass: "ctx-label", label: "" };
  const level = pct >= 70 ? "ctx-hot" : pct >= 50 ? "ctx-warn" : "";
  const used = Math.round((sess.contextTokens ?? 0) / 1000);
  const max = Math.round((sess.contextMax ?? 0) / 1000);
  return {
    width: `${Math.min(100, Math.round(pct))}%`,
    barClass: `ctx-bar${level ? " " + level : ""}`,
    labelClass: `ctx-label${level === "ctx-hot" ? " ctx-hot" : ""}`,
    label: `context ${used}k / ${max}k · ${Math.round(pct)}%`,
  };
}

/** Short label for a rate-limit window. @param {string} t @returns {string} */
export function windowLabel(t) {
  if (t === "five_hour") return "5h";
  if (t === "seven_day") return "7d";
  if (t === "seven_day_opus") return "7d opus";
  if (t === "seven_day_sonnet") return "7d sonnet";
  if (t === "overage") return "overage";
  return t;
}

/** Plan burn: the window with the highest utilization, e.g. "plan 10% · 5h".
 * @param {State["rateLimit"]} rl @returns {{ text: string, className: string }} */
export function planUsage(rl) {
  /** @type {[string, { pct?: number, status?: string }] | null} */
  let top = null;
  for (const entry of Object.entries(rl)) {
    if (entry[1].pct == null) continue;
    if (!top || (entry[1].pct ?? 0) > (top[1].pct ?? 0)) top = entry;
  }
  if (!top) return { text: "", className: "plan-label" };
  const [type, v] = top;
  const pct = Math.round(v.pct ?? 0);
  const hot = v.status === "rejected" || pct >= 80;
  const warn = v.status === "allowed_warning" || pct >= 50;
  return {
    text: `plan ${pct}% · ${windowLabel(type)}`,
    className: `plan-label${hot ? " ctx-hot" : warn ? " ctx-warn" : ""}`,
  };
}

/** Session consumption text and title; null when nothing was spent yet.
 * @param {State["usage"]} u @returns {{ text: string, title: string } | null} */
export function usageText(u) {
  const total = u.input + u.output + u.cacheCreate + u.cacheRead;
  if (!(u.cost > 0 || total > 0)) return null;
  const k = (/** @type {number} */ n) => `${Math.round(n / 1000)}k`;
  return {
    text: `$${u.cost.toFixed(2)} · ${(total / 1000).toFixed(1)}k tok`,
    title:
      `session consumption (local estimate) — ` +
      `in ${k(u.input)} · out ${k(u.output)} · cache write ${k(u.cacheCreate)} · cache read ${k(u.cacheRead)}`,
  };
}

/** @param {State["session"]} sess @returns {string} */
export function sessionModelText(sess) {
  return sess.model || "starting…";
}

/** Topbar model name; "disconnected" only after the socket was open once.
 * @param {{ open: boolean, model: string, everOpen: boolean }} p @returns {string} */
export function topbarModelText({ open, model, everOpen }) {
  if (open) return model || "connecting…";
  return everOpen ? "disconnected" : "connecting…";
}

/** Session status line: an empty status keeps the previous text.
 * @param {string} prev @param {string | null | undefined} status @returns {string} */
export function nextMeta(prev, status) {
  if (status) return status;
  return prev;
}
