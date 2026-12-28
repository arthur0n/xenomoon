// The Claude reviewer (#272): with Codex switched off, a review the flow needs runs as a fresh,
// locked-down Claude run (fresh-agent/run.js) on the same prompt Codex gets. Fable first; only when
// Fable hits its usage limit (any way the SDK reports it: fresh-agent's `usageLimit`) is the run
// repeated once with Opus, inside one deadline for both. Every result names the model that
// reviewed. Tools: Read, Grep and Glob inside the repo only (read-boundary.js, in every fresh run)
// and the read-only git tool (git-tool.js); no Bash. While it runs, a progress line every 20 s.
import { isUsageLimit, runFreshAgent } from "../fresh-agent/run.js";
import { childEnv } from "../../cli/child-env.js";
import { sdkModel } from "../../../lib/sdk-model.js";
import { GIT_SERVER, GIT_TOOL, makeGitServer } from "./git-tool.js";

export { isUsageLimit };

/** The models in order: aliases the SDK accepts (sdk.d.ts:58, "'fable', 'opus'"); Opus only after
 * Fable hit its usage limit. */
export const REVIEW_MODELS = /** @type {const} */ (["fable", "opus"]);
/** Codex's cap on a design attack, an audit and a pr-review (codex-tool.js AUDIT_WALLCLOCK_MS):
 * one deadline for Fable and Opus together (#272 F8). */
export const CLAUDE_CAP_MS = 40 * 60_000;
/** Opus is not started with less time than this left of the shared deadline. */
export const MIN_OPUS_MS = 2 * 60_000;
/** How often a progress line goes to the feed while Claude reviews (Codex's heartbeat). */
export const BEAT_MS = 20_000;

/** What the reviewer is told before the review prompt: its tools, and that it changes nothing. */
const PREAMBLE =
  "You are the reviewer: Codex is switched off, so you take its place and answer the prompt " +
  "below exactly as it asks, in its format. You read the repository in your working folder with " +
  `Read, Grep, Glob and the read-only git tool (${GIT_TOOL}, e.g. args ["diff", "main...HEAD"] ` +
  'or ["log", "--oneline", "-20"]). You have no shell and change nothing. Your final message is ' +
  "the whole review and nothing else.\n\n";

/** @typedef {{ ok: true, text: string, model: string } | { ok: false, reason: string, model: string }} ClaudeReview */
/** @typedef {(input: Parameters<typeof runFreshAgent>[0]) => ReturnType<typeof runFreshAgent>} FreshRunner */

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

/** One progress beat: the model reviewing now and the seconds since the review started.
 * @typedef {(beat: { model: string, seconds: number }) => void} OnBeat */
/** A repeating timer; returns its cancel. @typedef {(fn: () => void, ms: number) => () => void} Every */

/** The real repeating timer (unref'd, so it never holds the process). @type {Every} */
const realEvery = (fn, ms) => {
  const t = setInterval(fn, ms);
  t.unref();
  return () => {
    clearInterval(t);
  };
};

/**
 * One review by Claude in `cwd`: Fable, then Opus once when Fable hit a usage limit. `capMs` is
 * ONE deadline for both runs (default CLAUDE_CAP_MS; the comment verdicts give Codex's 20 min):
 * Opus gets the time left, and is not started with under MIN_OPUS_MS left. `onBeat` gets a beat
 * every BEAT_MS while a run goes. Each run gets reviewerEnv of `deps.env` (default this
 * process's), the git tool too. `fresh`, `env`, `now` and `every` are injected by tests only (no
 * model run, no real environment, no real clock).
 * @param {{ prompt: string, cwd: string, signal?: AbortSignal, capMs?: number, onBeat?: OnBeat }} input
 * @param {{ fresh?: FreshRunner, env?: Record<string, string | undefined>, now?: () => number, every?: Every }} [deps]
 * @returns {Promise<ClaudeReview>}
 */
export async function runClaudeReview(
  { prompt, cwd, signal, capMs = CLAUDE_CAP_MS, onBeat },
  deps = {},
) {
  // prettier-ignore
  const fresh = deps.fresh ?? runFreshAgent;
  const now = deps.now ?? Date.now;
  const env = reviewerEnv(deps.env ?? process.env);
  const started = now();
  let current = sdkModel(REVIEW_MODELS[0]);
  // A beat runs from the timer, outside the review's try: one that throws is dropped, so a failing
  // feed never ends the review or the process.
  const beat = () => {
    try {
      onBeat?.({ model: current, seconds: Math.round((now() - started) / 1000) });
    } catch {
      // the next beat tries again
    }
  };
  const stopBeat = onBeat ? (deps.every ?? realEvery)(beat, BEAT_MS) : () => {};
  /** @type {string[]} */
  const limits = [];
  try {
    for (const alias of REVIEW_MODELS) {
      current = sdkModel(alias);
      const first = alias === REVIEW_MODELS[0];
      const left = first ? capMs : capMs - (now() - started);
      if (!first && left < MIN_OPUS_MS)
        return { ok: false, reason: [...limits, `${current} not started: ${Math.round(left / 1000)}s left of the ${Math.round(capMs / 60_000)} min limit`].join("; "), model: current }; // prettier-ignore
      const r = await fresh({ prompt: PREAMBLE + prompt, cwd, signal, deadlineMs: left, model: alias, mcpServers: { [GIT_SERVER]: makeGitServer(cwd, env) }, allow: [GIT_TOOL], env }); // prettier-ignore
      if (r.ok) return { ok: true, text: r.text, model: r.model || current };
      const reason = [...limits, `${current}: ${r.reason}`].join("; ");
      if (!r.usageLimit) return { ok: false, reason, model: current };
      limits.push(`${current} hit its usage limit (${r.reason})`);
    }
    return { ok: false, reason: limits.join("; "), model: current };
  } finally {
    stopBeat();
  }
}
