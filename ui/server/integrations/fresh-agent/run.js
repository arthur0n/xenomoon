// A fresh, locked-down Agent SDK run (#165): it reads a folder and answers one prompt. It never
// runs the folder's code: only Read/Grep/Glob, no settings files, no hooks, no MCP server, no
// saved session. The review-comments verdicts use it on a snapshot of a pull request's head.
import { query as sdkQuery } from "@anthropic-ai/claude-agent-sdk";
import { MODEL } from "../../core/config.js";
import { sdkModel } from "../../../lib/sdk-model.js";

/** The only tools the agent has (and is allowed without a prompt). */
export const FRESH_TOOLS = ["Read", "Grep", "Glob"];

/** The locked-down query options (each name checked in sdk.d.ts of the SDK 0.3.332).
 * @param {{ cwd: string, maxTurns?: number, abortController: AbortController }} o
 * @returns {import("@anthropic-ai/claude-agent-sdk").Options} */
export function freshOptions({ cwd, maxTurns, abortController }) {
  return {
    cwd,
    model: sdkModel(MODEL),
    tools: [...FRESH_TOOLS],
    allowedTools: [...FRESH_TOOLS],
    settingSources: [],
    managedSettings: { disableAllHooks: true },
    mcpServers: {},
    strictMcpConfig: true,
    persistSession: false,
    abortController,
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

/**
 * Run one prompt in `cwd`. ok only when the run ends with a result of subtype "success"; an abort
 * (`signal`, or `deadlineMs` passed) or any other end is `{ ok: false, reason }`. `setTimer` is
 * injected by tests only (a fake deadline, no real wait).
 * @param {{ prompt: string, cwd: string, signal?: AbortSignal, deadlineMs?: number, maxTurns?: number,
 *   query?: typeof sdkQuery, setTimer?: typeof realTimer }} input
 * @returns {Promise<{ ok: true, text: string } | { ok: false, reason: string }>}
 */
export async function runFreshAgent({
  prompt,
  cwd,
  signal,
  deadlineMs,
  maxTurns,
  query,
  setTimer,
}) {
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
    const run = (query ?? sdkQuery)({ prompt, options: freshOptions({ cwd, maxTurns, abortController }) }); // prettier-ignore
    for await (const msg of run) {
      if (stopped) break;
      if (msg.type !== "result") continue;
      if (msg.subtype === "success") return { ok: true, text: msg.result };
      return { ok: false, reason: `the fresh agent ended with ${msg.subtype}` };
    }
    return { ok: false, reason: stopped || "the fresh agent gave no result" };
  } catch (e) {
    return { ok: false, reason: stopped || `the fresh agent failed: ${why(e)}` };
  } finally {
    cancel();
    signal?.removeEventListener("abort", onAbort);
  }
}
