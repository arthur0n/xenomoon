// A fresh, locked-down Agent SDK run (#165): it reads a folder and answers one prompt. It never
// runs the folder's code: only Read/Grep/Glob, no settings files, no hooks, no MCP server, no
// saved session. The review-comments verdicts use it on a snapshot of a pull request's head; the
// Claude reviewer (#272) adds its own model, its read-only git tool and its read-boundary hook.
// It runs on the owner's plan only: its environment drops the API-key variables (childEnv).
import { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { MODEL } from "../../core/config.js";
import { sdkModel } from "../../../lib/sdk-model.js";
import { childEnv } from "../../cli/child-env.js";

/** The only built-in tools the agent has (and is allowed without a prompt). */
export const FRESH_TOOLS = ["Read", "Grep", "Glob"];

/** What a caller may add to the locked-down run (#272): the model (default MODEL), in-process MCP
 * servers with the tool names allowed on them, SDK hook callbacks, and the whole child environment
 * (default childEnv of this process's; the Claude reviewer gives a narrower one).
 * @typedef {{ model?: string, mcpServers?: import("@anthropic-ai/claude-agent-sdk").Options["mcpServers"],
 *   allow?: string[], hooks?: import("@anthropic-ai/claude-agent-sdk").Options["hooks"],
 *   env?: Record<string, string> }} FreshExtras */

/** The locked-down query options (each name checked in sdk.d.ts of the SDK 0.3.332; `env`
 * sdk.d.ts:1990, `hooks` sdk.d.ts:2062).
 * @param {{ cwd: string, maxTurns?: number, abortController: AbortController } & FreshExtras} o
 * @returns {import("@anthropic-ai/claude-agent-sdk").Options} */
export function freshOptions({
  cwd,
  maxTurns,
  abortController,
  model,
  mcpServers,
  allow,
  hooks,
  env,
}) {
  return {
    cwd,
    model: sdkModel(model ?? MODEL),
    tools: [...FRESH_TOOLS],
    allowedTools: [...FRESH_TOOLS, ...(allow ?? [])],
    settingSources: [],
    managedSettings: { disableAllHooks: true },
    mcpServers: mcpServers ?? {},
    strictMcpConfig: true,
    persistSession: false,
    abortController,
    env: env ?? childEnv(process.env, {}),
    ...(hooks ? { hooks } : {}),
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

/**
 * Run one prompt in `cwd`. ok only when the run ends with a result of subtype "success" and
 * is_error false (sdk.d.ts:7135: a success with is_error true carries the API error text, e.g. a
 * usage limit, as its result); `model` is the model the run reported at its start. An abort
 * (`signal`, or `deadlineMs` passed) or any other end is `{ ok: false, reason }`; `sdkError` is the
 * SDK's own error text, unwrapped (an is_error result, or the error the run threw), so a caller can
 * test where it starts. `setTimer` is injected by tests only (a fake deadline, no real wait).
 * @param {{ prompt: string, cwd: string, signal?: AbortSignal, deadlineMs?: number, maxTurns?: number,
 *   query?: typeof sdkQuery, setTimer?: typeof realTimer } & FreshExtras} input
 * @returns {Promise<{ ok: true, text: string, model: string } | { ok: false, reason: string, sdkError?: string }>}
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
  try {
    const run = (query ?? sdkQuery)({ prompt, options: freshOptions({ ...opts, abortController }) }); // prettier-ignore
    let model = "";
    for await (const msg of run) {
      if (stopped) break;
      model ||= initModel(msg);
      if (msg.type !== "result") continue;
      if (msg.subtype !== "success") return { ok: false, reason: `the fresh agent ended with ${msg.subtype}` }; // prettier-ignore
      if (msg.is_error) return { ok: false, reason: `the fresh agent ended with an error: ${msg.result}`, sdkError: msg.result }; // prettier-ignore
      return { ok: true, text: msg.result, model };
    }
    return { ok: false, reason: stopped || "the fresh agent gave no result" };
  } catch (e) {
    if (stopped) return { ok: false, reason: stopped };
    return { ok: false, reason: `the fresh agent failed: ${why(e)}`, sdkError: why(e) };
  } finally {
    cancel();
    signal?.removeEventListener("abort", onAbort);
  }
}
