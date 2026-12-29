// What an SDK session cost, read from its messages. Pure: the project page and the log readers use it.
//
// The rule. `total_cost_usd` and `modelUsage` of a `result` message are counters of the SDK session, not
// figures of the turn: they only rise, sub-agents included. So a turn is the difference between two
// results in a row. A counter starts again from zero in two cases: another `session_id`, or a value
// lower than the one before.
//
// A resumed session goes on in a new log, and its counter goes on too: that log's cost is its last value
// minus the value it started from. The SDK resumes from any earlier state of the session, not always the
// newest, or from zero; the tokens the counter carried in say which (`startOf`). A turn that was killed
// has no result, so its cost is in the log that resumes it.
//
// `result.usage` counts the main session's turn only. Tokens come from the assistant messages, one per
// message id (a message is logged once per content block, always with the same usage), sub-agents
// included. Their `output_tokens` is the count when the message began, so output is read from the
// `modelUsage` counter when there is one.

/** @typedef {{ input_tokens?: number, output_tokens?: number, cache_creation_input_tokens?: number, cache_read_input_tokens?: number }} ApiUsage */
/** @typedef {{ inputTokens?: number, outputTokens?: number, cacheReadInputTokens?: number, cacheCreationInputTokens?: number }} ModelUsage */
/** @typedef {{ input: number, output: number, cacheCreate: number, cacheRead: number }} Tokens */
/** `tokens` is input + cache read + cache write. It and `output` are null when the result has no
 * `modelUsage`. @typedef {{ id: string, cost: number, output: number | null, tokens: number | null }} Counter */
/** @typedef {{ type?: string, session_id?: string, subagent_type?: string, parent_tool_use_id?: string | null, usage?: ApiUsage, total_cost_usd?: number, modelUsage?: Record<string, ModelUsage>, message?: { id?: string, usage?: ApiUsage, content?: unknown } }} UsageMessage */
/** The last counter of a log, and the tokens of its calls after that result (a turn that was killed).
 * @typedef {{ last: Counter, tail: number }} LogSpan */
/** `startCost` is the cost counter the log started from; with `startEstimated` it and `cost` are an
 * estimate, because no earlier log explains what the counter carried in.
 * @typedef {Tokens & { cost: number, startCost: number, startEstimated: boolean, turns: number, incomplete: boolean, byAgent: Record<string, number> }} LogUsage */

/** @returns {Tokens} */
export const noTokens = () => ({ input: 0, output: 0, cacheCreate: 0, cacheRead: 0 });

/** @param {Tokens} t @returns {number} */
export const tokenSum = (t) => t.input + t.output + t.cacheCreate + t.cacheRead;

/** @param {ApiUsage | undefined} u @returns {Tokens} */
export const tokensOf = (u) => ({
  input: u?.input_tokens ?? 0,
  output: u?.output_tokens ?? 0,
  cacheCreate: u?.cache_creation_input_tokens ?? 0,
  cacheRead: u?.cache_read_input_tokens ?? 0,
});

/** @param {Tokens} a @param {Tokens} b @returns {Tokens} */
export const addTokens = (a, b) => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheCreate: a.cacheCreate + b.cacheCreate,
  cacheRead: a.cacheRead + b.cacheRead,
});

/** @param {ModelUsage} u @returns {number} */
const contextTokens = (u) =>
  (u.inputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0);

/** The session counters a `result` message carries; null for a result without a cost.
 * @param {UsageMessage} m @returns {Counter | null} */
export function counterOf(m) {
  if (typeof m.total_cost_usd !== "number") return null;
  const models = m.modelUsage ? Object.values(m.modelUsage) : [];
  return {
    id: m.session_id ?? "",
    cost: m.total_cost_usd,
    output: models.length ? models.reduce((n, u) => n + (u.outputTokens ?? 0), 0) : null,
    tokens: models.length ? models.reduce((n, u) => n + contextTokens(u), 0) : null,
  };
}

/** The cost since the counter before; the whole value when the counter started again.
 * @param {Counter | null} prev @param {Counter} next @returns {number} */
export const costRise = (prev, next) =>
  prev?.id === next.id && next.cost >= prev.cost ? next.cost - prev.cost : next.cost;

/** What the calls no log records can add to a counter: a share of the recorded tokens, plus a fixed
 * part for a small log. Measured on 430 logs: at most 7% on a large log, 55k tokens on a small one. */
const UNRECORDED_SHARE = 0.1;
const UNRECORDED_FIXED = 200_000;
/** How far below an earlier log's total the carried-in tokens may be (measured: at most 101k). */
const BELOW = 150_000;

/** @param {string} id @returns {Counter} */
const zeroOf = (id) => ({ id, cost: 0, output: 0, tokens: 0 });

/** How far the carried-in tokens are from the end of an earlier log; null when they do not fit it.
 * @param {number} carried @param {number} own @param {LogSpan} log @returns {number | null} */
function misfit(carried, own, { last, tail }) {
  if (last.tokens === null) return null;
  const over = carried - last.tokens - tail;
  const under = last.tokens - carried;
  const fits = under <= BELOW && over <= UNRECORDED_FIXED + UNRECORDED_SHARE * (own + tail);
  return fits ? Math.max(over, under, 0) : null;
}

/** What a resumed log's counter started from. `own` is the tokens of the log's calls before its first
 * result; the counter's tokens beyond them were carried in. The start is the last value of the earlier
 * log of the session, any of them, whose tokens those are, or zero when none were carried in. When no
 * log fits, the start is an estimate: the carried-in share of the first value.
 * @param {Counter} first @param {number} own @param {readonly LogSpan[]} earlier oldest first
 * @returns {{ start: Counter, estimated: boolean }} */
export function startOf(first, own, earlier) {
  const zero = zeroOf(first.id);
  if (first.cost === 0) return { start: zero, estimated: false };
  const lower = earlier.filter((log) => log.last.cost <= first.cost).reverse();
  if (first.tokens === null) return { start: lower[0]?.last ?? zero, estimated: true };
  const carried = first.tokens - own;
  /** @type {{ start: Counter, off: number } | null} */
  let best = null;
  for (const log of [...lower, { last: zero, tail: 0 }]) {
    const off = misfit(carried, own, log);
    if (off !== null && (!best || off < best.off)) best = { start: log.last, off };
  }
  if (best) return { start: best.start, estimated: false };
  const share = first.tokens > 0 ? Math.max(0, carried) / first.tokens : 0;
  const output = first.output === null ? null : Math.round(first.output * share);
  return { start: { ...zero, cost: first.cost * share, output }, estimated: true };
}

/** @param {readonly { who: string, tokens: Tokens }[]} calls
 * @returns {{ tokens: Tokens, byAgent: Record<string, number> }} */
function sumCalls(calls) {
  let tokens = noTokens();
  /** @type {Record<string, number>} */
  const byAgent = {};
  for (const { who, tokens: t } of calls) {
    tokens = addTokens(tokens, t);
    byAgent[who] = (byAgent[who] ?? 0) + tokenSum(t);
  }
  return { tokens, byAgent };
}

/** Folds the messages of one log. `total` takes the earlier logs of a session, and whether this log
 * says that it resumed one; it gives the log's figures and the span the session's later logs need. A
 * log with tool work and no result (killed in a turn) is `incomplete`: tokens, no cost.
 * @returns {{ add: (m: UsageMessage) => void, total: (earlier?: (id: string) => readonly LogSpan[], resumed?: boolean) => { usage: LogUsage, span: LogSpan | null } }} */
export function logUsage() {
  /** @type {Map<string, { who: string, tokens: Tokens }>} */
  const calls = new Map();
  /** @type {Counter | null} */
  let first = null;
  /** @type {Counter | null} */
  let last = null;
  /** The tokens of the calls so far, without output: now, at the first result, and at the last. */
  let own = 0;
  let ownAtFirst = 0;
  let ownAtLast = 0;
  let turns = 0;
  let mainOnly = noTokens();
  const context = (/** @type {Tokens | undefined} */ t) => (t ? tokenSum(t) - t.output : 0);
  return {
    add(m) {
      if (m.type === "assistant" && m.message?.id && m.message.usage) {
        const who = m.subagent_type ?? (m.parent_tool_use_id ? "unknown" : "main");
        const tokens = tokensOf(m.message.usage);
        own += context(tokens) - context(calls.get(m.message.id)?.tokens);
        calls.set(m.message.id, { who, tokens });
      }
      if (m.type !== "result") return;
      if (m.usage) {
        turns += 1;
        mainOnly = addTokens(mainOnly, tokensOf(m.usage));
      }
      const c = counterOf(m);
      if (!c) return;
      ownAtLast = own;
      if (!first) ownAtFirst = own;
      first ??= c;
      last = c;
    },
    total(earlierOf, resumed = false) {
      const { tokens, byAgent } = sumCalls([...calls.values()]);
      const incomplete = turns === 0 && calls.size > 0;
      const base = { ...(calls.size ? tokens : mainOnly), turns, incomplete, byAgent };
      if (!first || !last)
        return { usage: { ...base, cost: 0, startCost: 0, startEstimated: false }, span: null };
      const earlier = earlierOf?.(first.id) ?? [];
      const isNew = !resumed && !earlier.length;
      const { start, estimated } = isNew
        ? { start: zeroOf(first.id), estimated: false }
        : startOf(first, ownAtFirst, earlier);
      const usage = {
        ...base,
        output: last.output === null ? base.output : last.output - (start.output ?? 0),
        cost: last.cost - start.cost,
        startCost: start.cost,
        startEstimated: estimated,
      };
      return { usage, span: { last, tail: own - ownAtLast } };
    },
  };
}
