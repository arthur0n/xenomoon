// The one switch point for every review the flow needs (#272): Codex when it is switched on (the
// companion run, unchanged), the Claude reviewer only when Codex is switched OFF, and only for the
// kinds in CLAUDE_KINDS. Never a quiet switch after a failed Codex run: with Codex on, a Codex
// failure stays a failure. The Claude run comes back in the companion's shape (a `task` payload
// whose rawOutput is the review), so the receipt, the parked file and the saved attack read it the
// same way, plus `reviewer`, the model that reviewed.
import { getCodexConfig } from "../core/config.js";
import { reviewerName, runClaudeReview } from "../integrations/claude-reviewer/run.js";
import { unavailable } from "./codex-tool.ready.js";
import { relay, runCompanion } from "./codex-tool.run.js";

/** @typedef {(obj: import("../../lib/types.js").OutMsg) => void} Send */
/** @typedef {typeof runClaudeReview} ClaudeRunner */
/** One review run's result: the companion's, and with Claude the reviewer's name.
 * @typedef {{ code: number, stdout: string, stderr: string, reviewer?: string }} ReviewRun */
/** What one run needs: the companion argv (Codex) and the task prompt (Claude), the tree, the feed.
 * @typedef {{ args: string[], prompt: string, cwd: string, capMs: number, verb: string, send: Send,
 *   runId: string, signal?: AbortSignal }} ReviewInput */

/** The run modes Claude takes over when Codex is off: the design attack, the pull-request review
 * and the audit (Review after Build, and Fix's re-check). "review" and plain "adversarial-review"
 * stay Codex-only. */
export const CLAUDE_KINDS = ["design", "pr-review", "audit"];

/** Who reviews a run of `mode` now. @param {string} mode @returns {"codex" | "claude"} */
export function reviewerFor(mode) {
  return !getCodexConfig().enabled && CLAUDE_KINDS.includes(mode) ? "claude" : "codex";
}

/** Why a run of `mode` cannot start now, or null: the Claude reviewer needs no setup; Codex's
 * answer is unavailable()'s. @param {string} mode @returns {string | null} */
export function reviewBlocked(mode) {
  return reviewerFor(mode) === "claude" ? null : unavailable();
}

/**
 * One review run of `mode`. Codex: runCompanion with `args`, as before. Claude: the prompt in the
 * tree; a failed run throws, like a companion that cannot start, naming the model.
 * @param {string} mode @param {ReviewInput} run
 * @param {{ claude?: ClaudeRunner }} [deps] the Claude runner (tests inject a fake)
 * @returns {Promise<ReviewRun>}
 */
export async function runReviewer(mode, run, deps = {}) {
  const { args, prompt, cwd, capMs, verb, send, runId, signal } = run;
  if (reviewerFor(mode) === "codex") return runCompanion(args, send, runId, { cwd, capMs, verb, signal }); // prettier-ignore
  // A progress line every 20 s in the feed, as Codex's heartbeat (#272 F15), naming the model.
  const onBeat = (/** @type {{ model: string, seconds: number }} */ b) => {
    relay(send, "progress", `${verb}… ${b.seconds}s (${reviewerName(b.model)})`, runId, "claude");
  };
  const r = await (deps.claude ?? runClaudeReview)({ prompt, cwd, signal, onBeat });
  const reviewer = reviewerName(r.model);
  if (!r.ok) throw new Error(`the Claude reviewer (${r.model}) did not complete: ${r.reason}`);
  const stdout = JSON.stringify({ status: "completed", rawOutput: r.text });
  return { code: 0, stdout, stderr: "", reviewer };
}
