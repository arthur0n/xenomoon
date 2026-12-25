// The Claude reviewer (#272): with Codex switched off, a review the flow needs runs as a fresh,
// locked-down Claude run (fresh-agent/run.js) on the same prompt Codex gets. Fable first; only when
// Fable answers with an SDK usage-limit text (USAGE_LIMIT_ERROR_PREFIXES, sdk.d.ts:12048) is the
// run repeated once with Opus. Every result names the model that reviewed. Tools: Read, Grep and
// Glob inside the repo only (read-boundary.js) and the read-only git tool (git-tool.js); no Bash.
import { USAGE_LIMIT_ERROR_PREFIXES } from "@anthropic-ai/claude-agent-sdk";
import { runFreshAgent } from "../fresh-agent/run.js";
import { childEnv } from "../../cli/child-env.js";
import { sdkModel } from "../../../lib/sdk-model.js";
import { GIT_SERVER, GIT_TOOL, makeGitServer } from "./git-tool.js";
import { readBoundaryHooks } from "./read-boundary.js";

/** The models in order: aliases the SDK accepts (sdk.d.ts:58, "'fable', 'opus'"); Opus only after
 * a usage-limit text from Fable. */
export const REVIEW_MODELS = /** @type {const} */ (["fable", "opus"]);
/** Codex's cap on a design attack, an audit and a pr-review (codex-tool.js AUDIT_WALLCLOCK_MS). */
export const CLAUDE_CAP_MS = 40 * 60_000;

/** What the reviewer is told before the review prompt: its tools, and that it changes nothing. */
const PREAMBLE =
  "You are the reviewer: Codex is switched off, so you take its place and answer the prompt " +
  "below exactly as it asks, in its format. You read the repository in your working folder with " +
  `Read, Grep, Glob and the read-only git tool (${GIT_TOOL}, e.g. args ["diff", "main...HEAD"] ` +
  'or ["log", "--oneline", "-20"]). You have no shell and change nothing. Your final message is ' +
  "the whole review and nothing else.\n\n";

/** @typedef {{ ok: true, text: string, model: string } | { ok: false, reason: string, model: string }} ClaudeReview */
/** @typedef {(input: Parameters<typeof runFreshAgent>[0]) => ReturnType<typeof runFreshAgent>} FreshRunner */

/** Whether a failed run's raw SDK error text (fresh-agent's `sdkError`, no wrapper) is a usage-limit
 * text: it starts with one of the SDK's prefixes. A text that only quotes one is not.
 * @param {string} text */
export const isUsageLimit = (text) => USAGE_LIMIT_ERROR_PREFIXES.some((p) => text.startsWith(p));

/** Variables the run keeps although their names look like credentials: the plan sign-in tokens
 * the SDK reads (sdk.d.ts:3291-3292). The macOS Keychain sign-in needs no variable of that shape. */
export const PLAN_SIGN_IN_ENV = ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_SESSION_ACCESS_TOKEN"];

/** A name that looks like a credential: a part KEY, TOKEN, SECRET, PASSWORD, PASSWD, CREDENTIAL,
 * AUTH or AUTHORIZATION (plural too) that ends the name or is followed by "_", any case (GH_TOKEN,
 * AWS_SECRET_ACCESS_KEY, PGPASSWORD, GOOGLE_APPLICATION_CREDENTIALS, npm_config__auth,
 * HTTP_AUTHORIZATION, SSH_AUTH_SOCK; not KEYCHAIN_PATH or GIT_AUTHOR_NAME). */
const CREDENTIAL_NAME = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH(?:ORIZATION)?)S?(?:_|$)/i; // prettier-ignore

/** The reviewer's environment: childEnv's (no API key, no other provider), without every variable
 * whose name looks like a credential, except PLAN_SIGN_IN_ENV.
 * @param {Record<string, string | undefined>} env @returns {Record<string, string>} */
export function reviewerEnv(env) {
  const base = childEnv(env, {});
  return Object.fromEntries(Object.entries(base).filter(([k]) => PLAN_SIGN_IN_ENV.includes(k) || !CREDENTIAL_NAME.test(k))); // prettier-ignore
}

/** The reviewer as a receipt names it. @param {string} model */
export const reviewerName = (model) => `Claude ${model}`;

/**
 * One review by Claude in `cwd`: Fable, then Opus once when Fable hit a usage limit.
 * `capMs` is the deadline of each run (default CLAUDE_CAP_MS; the comment verdicts give Codex's 20
 * min). Each run gets reviewerEnv of `deps.env` (default this process's). `fresh` and `env` are
 * injected by tests only (no model run, no real environment).
 * @param {{ prompt: string, cwd: string, signal?: AbortSignal, capMs?: number }} input
 * @param {{ fresh?: FreshRunner, env?: Record<string, string | undefined> }} [deps]
 * @returns {Promise<ClaudeReview>}
 */
export async function runClaudeReview({ prompt, cwd, signal, capMs = CLAUDE_CAP_MS }, deps = {}) {
  const fresh = deps.fresh ?? runFreshAgent;
  const env = reviewerEnv(deps.env ?? process.env);
  /** @type {string[]} */
  const limits = [];
  for (const alias of REVIEW_MODELS) {
    const model = sdkModel(alias);
    const r = await fresh({
      prompt: PREAMBLE + prompt,
      cwd,
      signal,
      deadlineMs: capMs,
      model: alias,
      mcpServers: { [GIT_SERVER]: makeGitServer(cwd) },
      allow: [GIT_TOOL],
      hooks: readBoundaryHooks(cwd),
      env,
    });
    if (r.ok) return { ok: true, text: r.text, model: r.model || model };
    const reason = [...limits, `${model}: ${r.reason}`].join("; ");
    if (!isUsageLimit(r.sdkError ?? "")) return { ok: false, reason, model };
    limits.push(`${model} hit its usage limit (${r.reason})`);
  }
  return { ok: false, reason: limits.join("; "), model: sdkModel("opus") };
}
