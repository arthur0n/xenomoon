// A fresh, locked-down Agent SDK run (#165): it reads a folder and answers one prompt. It never
// runs the folder's code: only Read/Grep/Glob, no settings files, no hooks, no MCP server, no
// saved session, no memory. The review-comments verdicts use it on a snapshot of a pull request's
// head; the Claude reviewer (#272) adds its own model and its read-only git tool. Every run reads
// only its folder, never a secret file (the read-boundary hook, #272 F2).
// It runs on the owner's plan only: its environment drops the API-key variables (childEnv).
import { USAGE_LIMIT_ERROR_PREFIXES, query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { MODEL } from "../../core/config.js";
import { sdkModel } from "../../../lib/sdk-model.js";
import { childEnv } from "../../cli/child-env.js";
import { readBoundaryHooks } from "../claude-reviewer/read-boundary.js";

/** The only built-in tools the agent has (and is allowed without a prompt). */
export const FRESH_TOOLS = ["Read", "Grep", "Glob"];

/** Whether a raw SDK error text is a usage-limit text: it starts with one of the SDK's prefixes
 * (USAGE_LIMIT_ERROR_PREFIXES, sdk.d.ts:12048). A text that only quotes one is not.
 * @param {string} text */
export const isUsageLimit = (text) => USAGE_LIMIT_ERROR_PREFIXES.some((p) => text.startsWith(p));

/** What a caller may add to the locked-down run (#272): the model (default MODEL), in-process MCP
 * servers with the tool names allowed on them, and the whole child environment (default childEnv
 * of this process's; the Claude reviewer gives a narrower one). #313: `tools`, the built-in tools
 * (default FRESH_TOOLS; [] = none, sdk.d.ts:1963), a `systemPrompt` (sdk.d.ts:2869) and
 * `thinking` (ThinkingConfig, sdk.d.ts:2249); each is left out of the options when not given.
 * @typedef {{ model?: string, mcpServers?: import("@anthropic-ai/claude-agent-sdk").Options["mcpServers"],
 *   allow?: string[], env?: Record<string, string>, tools?: string[], systemPrompt?: string,
 *   thinking?: import("@anthropic-ai/claude-agent-sdk").Options["thinking"] }} FreshExtras */

/** The locked-down query options (each name checked in sdk.d.ts of the SDK 0.3.357; `env`
 * sdk.d.ts:1990, `hooks` sdk.d.ts:2062). Memory off (#272 F5): `autoMemoryEnabled: false`
 * (sdk.d.ts:11273, "Claude will not read from or write to the auto-memory directory") goes in the
 * inline `settings`, the "flag settings" layer, one `--settings` flag (sdk.d.ts:2612-2629;
 * `settingsDelivery: "argv"` pinned, sdk.d.ts:2672-2700, so a future default does not move it); the SDK
 * passes it on unfiltered and `settingSources: []` turns off only the settings files. Not in
 * `managedSettings`: that tier keeps only allowlisted restrictive keys (sdk.d.ts:2630-2645), and
 * this one is not on the list. `managedSettings` keeps `disableAllHooks`, which binds there as
 * `allowManagedHooksOnly: true` (sdk.d.ts:2647-2650): no hook from a settings file runs.
 * @param {{ cwd: string, maxTurns?: number, abortController: AbortController } & FreshExtras} o
 * @returns {import("@anthropic-ai/claude-agent-sdk").Options} */
export function freshOptions(o) {
  const { cwd, maxTurns, abortController, model, mcpServers, allow, env } = o;
  const tools = o.tools ?? FRESH_TOOLS;
  return {
    cwd,
    model: sdkModel(model ?? MODEL),
    tools: [...tools],
    allowedTools: [...tools, ...(allow ?? [])],
    ...(o.systemPrompt ? { systemPrompt: o.systemPrompt } : {}),
    ...(o.thinking ? { thinking: o.thinking } : {}),
    settingSources: [],
    settings: { autoMemoryEnabled: false },
    settingsDelivery: "argv",
    managedSettings: { disableAllHooks: true },
    mcpServers: mcpServers ?? {},
    strictMcpConfig: true,
    persistSession: false,
    abortController,
    env: env ?? childEnv(process.env, {}),
    hooks: readBoundaryHooks(cwd),
    ...(maxTurns ? { maxTurns } : {}),
  };
}

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** The real deadline timer (unref'd, so it never holds the process); returns its cancel.
 * @param {() => void} fn @param {number} ms @returns {() => void} */
function realTimer(fn, ms) {
  const t = setTimeout(fn, ms);
  t.unref();
  return () => {
    clearTimeout(t);
  };
}

/** Arm the deadline, when there is one: it stops the run as timed out. Returns its cancel.
 * @param {number | undefined} ms @param {typeof realTimer | undefined} setTimer
 * @param {(reason: string) => void} stop */
function armDeadline(ms, setTimer, stop) {
  if (!ms) return () => {};
  return (setTimer ?? realTimer)(() => {
    stop(`timed out after ${Math.round(ms / 60_000)} min`);
  }, ms);
}

/** The model the run reports in its init message, or "" when it sent none. @param {unknown} msg */
function initModel(msg) {
  const m = /** @type {{ type?: string, subtype?: string, model?: unknown }} */ (msg);
  return m.type === "system" && m.subtype === "init" && typeof m.model === "string" ? m.model : "";
}

/** Whether a message is an assistant message the SDK marked with error "rate_limit"
 * (SDKAssistantMessage.error, sdk.d.ts:4452, values sdk.d.ts:4543). @param {unknown} msg */
function rateLimitMessage(msg) {
  const m = /** @type {{ type?: string, error?: unknown }} */ (msg);
  return m.type === "assistant" && m.error === "rate_limit";
}

/** @typedef {{ ok: true, text: string, model: string }
 *   | { ok: false, reason: string, sdkError?: string, usageLimit?: boolean }} FreshResult */

/** The run's answer from its result message. A success with is_error carries the API error text as
 * its result (sdk.d.ts:7135); an error result carries its texts in `errors` (sdk.d.ts:7059).
 * `limited`: an assistant message of the run was marked rate_limit.
 * @param {Record<string, unknown>} msg @param {string} model @param {boolean} limited @returns {FreshResult} */
function fromResult(msg, model, limited) {
  if (msg.subtype !== "success") {
    const errors = Array.isArray(msg.errors) ? msg.errors.filter((e) => typeof e === "string") : []; // prettier-ignore
    const sdkError = errors.find(isUsageLimit) ?? errors[0];
    const usageLimit = limited || errors.some(isUsageLimit);
    return { ok: false, reason: `the fresh agent ended with ${String(msg.subtype)}${sdkError ? `: ${sdkError}` : ""}`, ...(sdkError ? { sdkError } : {}), usageLimit }; // prettier-ignore
  }
  const text = typeof msg.result === "string" ? msg.result : "";
  if (msg.is_error) return { ok: false, reason: `the fresh agent ended with an error: ${text}`, sdkError: text, usageLimit: limited || isUsageLimit(text) }; // prettier-ignore
  return { ok: true, text, model };
}

/**
 * Run one prompt in `cwd`. ok only when the run ends with a result of subtype "success" and
 * is_error false; `model` is the model the run reported at its start. An abort (`signal`, or
 * `deadlineMs` passed) or any other end is `{ ok: false, reason }`; `sdkError` is the SDK's own
 * error text, unwrapped (an is_error result, an error result's `errors`, or the error the run
 * threw); `usageLimit` (#272 F7) is true when the run hit a usage limit in any way the SDK reports
 * it: one of those texts starts with a USAGE_LIMIT_ERROR_PREFIXES entry, or an assistant message
 * was marked rate_limit. `setTimer` is injected by tests only (a fake deadline, no real wait).
 * @param {{ prompt: string, cwd: string, signal?: AbortSignal, deadlineMs?: number, maxTurns?: number,
 *   query?: typeof sdkQuery, setTimer?: typeof realTimer } & FreshExtras} input
 * @returns {Promise<FreshResult>}
 */
export async function runFreshAgent({ prompt, signal, deadlineMs, query, setTimer, ...opts }) {
  const abortController = new AbortController();
  /** @type {string} */
  let stopped = "";
  const stop = (/** @type {string} */ reason) => {
    stopped ||= reason;
    abortController.abort();
  };
  const onAbort = () => {
    stop("the run was aborted");
  };
  if (signal?.aborted) return { ok: false, reason: "the run was aborted" };
  signal?.addEventListener("abort", onAbort, { once: true });
  const cancel = armDeadline(deadlineMs, setTimer, stop);
  let limited = false;
  try {
    const run = (query ?? sdkQuery)({ prompt, options: freshOptions({ ...opts, abortController }) }); // prettier-ignore
    let model = "";
    for await (const msg of run) {
      if (stopped) break;
      model ||= initModel(msg);
      limited ||= rateLimitMessage(msg);
      if (msg.type === "result") return fromResult(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (msg)), model, limited); // prettier-ignore
    }
    if (stopped) return { ok: false, reason: stopped };
    return { ok: false, reason: "the fresh agent gave no result", usageLimit: limited };
  } catch (e) {
    if (stopped) return { ok: false, reason: stopped };
    return { ok: false, reason: `the fresh agent failed: ${why(e)}`, sdkError: why(e), usageLimit: limited || isUsageLimit(why(e)) }; // prettier-ignore
  } finally {
    cancel();
    signal?.removeEventListener("abort", onAbort);
  }
}
