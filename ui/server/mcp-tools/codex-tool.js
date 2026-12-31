// mcp__ui__codex — the Hive's handle on the external OpenAI Codex reviewer.
//
// Codex is somebody else's model, so it is wired the way Hermes and
// Kimi are: an in-process MCP tool that spawns the vendored companion CLI, relays progress to the
// feed, and returns a DISTILLED receipt. It deliberately does NOT go through a Claude sub-agent —
// the old `codex-review` agent burned a sonnet turn to read the companion's JSON and summarize it,
// which put a Claude model (and a Claude model badge in the roster) on a worker that has no Claude
// in it. The distillation below is deterministic: the companion already emits the structure, so
// formatting it is string work, not inference.
//
// BLOCKING by design, unlike the Hermes tool. A review is a quality GATE — the caller acts on the
// verdict in the same turn it asked for it — so this awaits the run instead of delivering findings
// later as a synthetic turn. The wall-clock cap keeps "blocking" from meaning "forever".
//
// The call asks nothing: the owner switched Codex on at setup, so it is a flow action (#158) and
// canUseTool allows it with no card once every refusal has passed
// (session-permissions.js `flowAction`, as for HERMES_TOOL). The `require-codex-consent` Bash hook covers every
// OTHER path to Codex: user-typed `/codex:*` slash commands, the companion's `task`
// verb (the rescue path), and the raw `codex` binary.
import { statSync } from "node:fs";
import path from "node:path";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { PROJECT_DIR } from "../core/config.js";
import { failureReason, reasonLine } from "../integrations/codex/codex-rollout.js";
import { readFindingsTotal } from "../integrations/codex/design-findings.js";
import { parseJSON } from "../../lib/json.js";
import { attackEnd, attackStart, designAttackNote, notSavedLine } from "./design-attack.js";
import { promptContext } from "./epic-neighbours.js";
import { parseIssueRef } from "../../lib/issue-ref.js";
import { resolveToolIssue } from "./issue-ctx.js";
import { auditPrompt, designPrompt } from "./codex-prompts.js";
import { fieldRefusal } from "./codex-tool.refusals.js";
import * as PR from "./codex-tool.pr-review.js";
import { writeRunFile } from "./run-file.js";
import { relay, taskArgs } from "./codex-tool.run.js";
import { resetReadiness } from "./codex-tool.ready.js";
import { reviewBlocked, reviewerFor, runReviewer } from "./reviewer.js";

/** @typedef {(obj: import("../../lib/types.js").OutMsg) => void} Send */

// The companion's `--json` payload, as much of it as a receipt needs. Hand-written rather than
// imported: the companion is a VENDORED clone we do not control, so this is our reading of its
// contract (schemas/review-output.schema.json for `result`), and every field stays optional so a
// shape drift upstream degrades the receipt instead of throwing.
/** @typedef {{ severity?: string, title?: string, file?: string, line_start?: number, line_end?: number, confidence?: string, recommendation?: string }} CodexFinding */
/** @typedef {{ verdict?: string, summary?: string, findings?: CodexFinding[], next_steps?: string[] }} CodexResult */
// Trap: `status` (string, the task verb's run state) and `codex.status` (number, an exit code)
// are DIFFERENT fields that share a name — never conflate them. The task verb ("audit" kind)
// puts its prose in `rawOutput`, not `codex.stdout`.
/** @typedef {{ target?: { label?: string }, codex?: { status?: number, stdout?: string, stderr?: string }, result?: CodexResult, status?: string, threadId?: string, sourceThreadId?: string, turnId?: string, jobId?: string, rawOutput?: string, touchedFiles?: string[], reasoningSummary?: string, parseError?: string }} CodexPayload */

/** A tool text result, in the shape the agent SDK expects. @param {string} text */
const ok = (text) => ({ content: [{ type: /** @type {const} */ ("text"), text }] });

// A review is minutes, not seconds; the companion has no timeout of its own, so this is the only
// thing standing between a wedged `codex` CLI and a session that never returns.
const RUN_WALLCLOCK_MS = 20 * 60_000;
// An exhaustive audit at effort:high over a branch is the slowest thing this tool can do —
// killing it at the review cap converts a paid run into a BROKEN TOOL receipt.
const AUDIT_WALLCLOCK_MS = 40 * 60_000;
// A native review under this length comes back whole — most are, and a receipt that IS the review
// costs the caller nothing extra. Past it, the receipt becomes a skeleton (see receiptFromProse).
const INLINE_CHARS = 3000;
// Skeleton bounds: how many structural lines survive, and how much of each. An audit gets a
// higher cap — one line per finding IS the enumeration it exists to produce, and an audit that
// found 80 defects must not show 60.
const SKELETON_LINES = 60;
const AUDIT_SKELETON_LINES = 120;
const SKELETON_LINE_CHARS = 160;
// Audit reasoning effort when the caller does not choose: exhaustiveness is the point.
const DEFAULT_EFFORT = "high";
const STDERR_TAIL = 400;

/** Which tree this call reviews. A pipeline lane runs in a git worktree; without `cwd` the
 * review silently judges the main bound checkout — the receipt names the tree either way.
 * @param {{ cwd?: string }} input
 * @returns {{ dir: string, label: string } | { error: string }} */
function resolveTree(input) {
  if (!input.cwd) return { dir: PROJECT_DIR, label: `${PROJECT_DIR} (bound project)` };
  const dir = path.resolve(PROJECT_DIR, input.cwd);
  try {
    if (statSync(dir).isDirectory()) return { dir, label: dir };
  } catch {
    // fall through — reported below as a setup answer, not a review
  }
  return {
    error:
      `cwd "${input.cwd}" is not a directory — pass the worktree root, or omit cwd to review ` +
      `the bound project (${PROJECT_DIR}).`,
  };
}

/** Count findings by severity, worst first. @param {CodexFinding[]} findings @returns {string} */
function severityTally(findings) {
  const counts = ["critical", "high", "medium", "low"]
    .map((sev) => ({ sev, n: findings.filter((f) => f.severity === sev).length }))
    .filter(({ n }) => n > 0)
    .map(({ sev, n }) => `${n} ${sev}`);
  return counts.length > 0 ? counts.join(", ") : "none";
}

/** One finding as a single line: severity, title, location, and the head of its recommendation.
 * @param {CodexFinding} f @returns {string} */
function findingLine(f) {
  const span =
    f.line_start && f.line_end && f.line_end !== f.line_start
      ? `${f.line_start}-${f.line_end}`
      : String(f.line_start ?? "");
  const where = f.file ? `${f.file}${span ? `:${span}` : ""}` : "(no file)";
  const rec = ((f.recommendation ?? "").split("\n")[0] ?? "").trim();
  return (
    `- [${f.severity ?? "?"}] ${f.title ?? "(untitled)"} — ${where}` +
    (f.confidence ? ` (confidence ${f.confidence})` : "") +
    (rec ? ` → ${rec}` : "")
  );
}

/** Distil an ADVERSARIAL review, whose payload is schema-checked structure — verdict, summary,
 * findings, next steps. Fully deterministic; this is the shape the retired sub-agent was paid to
 * produce by hand. @param {CodexPayload} payload @param {string} file @returns {string} */
function receiptFromStructured(payload, file) {
  const r = payload.result;
  if (!r) {
    const why = payload.parseError ?? "the model returned no structured result";
    return `Codex adversarial-review produced no structured output (${why}). Full output: ${file}`;
  }
  const findings = r.findings ?? [];
  const steps = r.next_steps ?? [];
  return [
    `verdict: ${r.verdict ?? "(none stated)"} · ${findings.length} finding(s) (${severityTally(findings)})`,
    r.summary ? `summary: ${r.summary}` : "",
    ...findings.map(findingLine),
    steps.length > 0 ? `next: ${steps.join(" · ")}` : "",
    `full review: ${file}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The structural spine of a long markdown review: its headings and the lead line of each bullet,
 * which is where Codex puts one finding apiece. Deterministic and lossy BY SHAPE rather than by
 * position — a blind head-clip cuts mid-sentence and silently drops every finding past the cut,
 * where this keeps one line per finding across the whole review.
 * @param {string} prose @param {number} maxLines @returns {string[]} */
function skeleton(prose, maxLines) {
  const structural = prose
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => /^#{1,6}\s/.test(l) || /^\s*(?:[-*+]|\d+\.)\s/.test(l))
    .map((l) => (l.length > SKELETON_LINE_CHARS ? l.slice(0, SKELETON_LINE_CHARS) + "…" : l));
  return structural.length > maxLines
    ? [...structural.slice(0, maxLines), `…(${structural.length - maxLines} more)`]
    : structural;
}

/** The rubric mandates a `TOTAL: n findings (…)` trailer, so a skeletonized audit can still
 * state its own count as the receipt's headline. Read by the one TOTAL reader: the finding blocks
 * are the count, and a TOTAL line that disagrees with them is named as a warning (#214); a missing
 * line, or a wrong one with no block, says so instead.
 * @param {string} prose @returns {string} */
function auditHeadline(prose) {
  const total = readFindingsTotal(prose);
  if ("error" in total) return `TOTAL line missing or wrong: ${total.error}`;
  return total.warning ? `${total.line} (warning: ${total.warning})` : total.line;
}

/** Thread/turn/job ids plus the resume hint — emitted only for ids the payload actually carried;
 * a receipt that invents an id is worse than one that omits it. @param {CodexPayload} p
 * @returns {string[]} */
function traceLines(p) {
  const ids = [
    p.threadId ? `thread: ${p.threadId}` : "",
    p.sourceThreadId ? `source thread: ${p.sourceThreadId}` : "",
    p.turnId ? `turn: ${p.turnId}` : "",
    p.jobId ? `job: ${p.jobId}` : "",
  ].filter(Boolean);
  const lines = ids.length > 0 ? [ids.join(" · ")] : [];
  if (p.threadId) lines.push(`resume: codex resume ${p.threadId}`);
  return lines;
}

/** A DEGRADED run: the companion exited nonzero, even with valid JSON — a PARTIALLY FAILED run
 * whose output is never evidence. The one test, shared with the review-comments verdicts.
 * @param {{ code: number }} run @returns {boolean} */
export const isDegraded = (run) => run.code !== 0;

/** A DEGRADED run's prefix — without it the run reads as a clean review and becomes lane evidence
 * silently. Its last line is the reason from the run's Codex log (#233).
 * @param {{ code: number, stderr: string }} run @param {string} reason from failureReason
 * @returns {string} */
function degradedPrefix(run, reason) {
  if (!isDegraded(run)) return "";
  return (
    `DEGRADED — the Codex companion exited ${run.code}. This receipt is NOT lane evidence: do ` +
    "not map a verdict from it and do not post it as review evidence. Surface the exit to the " +
    "human, fix the cause, re-run.\n" +
    `stderr: ${run.stderr.trim().slice(-STDERR_TAIL)}\n` +
    reasonLine(reason)
  );
}

/** Why a DEGRADED run failed, from its Codex log: only the task-verb kinds (audit, design attack,
 * pr-review) leave one; the native and adversarial reviews run on a thread without a log, so
 * nothing is read for them (#233). @param {string} mode @param {{ code: number }} run
 * @param {CodexPayload} payload @returns {Promise<string>} */
async function runReason(mode, run, payload) {
  if (!isDegraded(run) || mode === "review" || mode === "adversarial-review") return "";
  return failureReason(payload.threadId);
}

/** Distil a NATIVE review, whose payload carries Codex's own prose (no schema upstream, unlike the
 * adversarial pass). Short reviews — most of them — come back WHOLE: there is nothing to distil and
 * the caller should read the real thing. A long one comes back as its skeleton plus the path, and
 * the receipt says out loud that it is partial and names the cheap way to get the rest, because a
 * silently-truncated review reads to the caller like a complete one.
 * `lead` is the receipt's first line when present (the native review's target label, or the
 * audit's `TOTAL:` headline); `stderr` annotates the no-text case only — nonzero exits carry
 * their stderr in the DEGRADED prefix instead.
 * @param {string} prose @param {string} lead @param {string} file @param {number} maxLines
 * @param {string} stderr @returns {string} */
function receiptFromProse(prose, lead, file, maxLines, stderr) {
  if (!prose) {
    return [lead, "Codex returned no review text.", stderr ? `stderr: ${stderr}` : ""]
      .filter(Boolean)
      .join("\n");
  }
  if (prose.length <= INLINE_CHARS)
    return [lead, prose, `full review: ${file}`].filter(Boolean).join("\n");
  return [
    lead,
    `PARTIAL — Codex wrote ${prose.length} chars; this is its structure only:`,
    ...skeleton(prose, maxLines),
    `full review: ${file}`,
    "If a finding above needs its detail, Read that file for the one section. If you need the " +
      "whole thing digested, dispatch `xenomoon:handoff-summarizer` on that path (haiku, ~5 " +
      "lines) — do NOT read the full review into your own context.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The task-verb prompt of an audit, a design attack or a pr-review (the native and adversarial
 * reviews have none): what Codex gets as its trailing positional and the Claude reviewer as its
 * prompt (#272). Parameters as companionArgs'.
 * @param {string} mode @param {Parameters<typeof companionArgs>[1]} input
 * @param {import("./design-attack.js").AttackPin | null} pin @param {PR.PrPin | null} [pr]
 * @param {import("./epic-neighbours.js").PromptContext} [ctx] @returns {string} */
function taskPrompt(mode, input, pin, pr, ctx) {
  if (pr) return PR.prReviewPrompt(pr, ctx);
  if (mode === "design")
    return designPrompt(
      { focus: input.focus, businessRules: input.businessRules, design: pin?.design },
      { slices: pin?.slices, context: ctx },
    );
  return auditPrompt(input, ctx);
}

/** The companion argv for one call. Reviews: `--json` last before the positional, because the
 * focus text is a trailing positional and only the adversarial pass reads it (the native review
 * validates it away). Audit maps to the templateless `task` verb — never `--write` (an audit is
 * read-only by contract) and never `--background` (blocking is the tool's contract). `--cwd` is
 * emitted ALWAYS so there is one code path and the reviewed tree is never ambiguous.
 * A design attack (`mode` "design") rides the same `task` verb as audit: no diff exists to review.
 * Its design text is the pin's, the approved Design on the board (#235).
 * @param {string} mode
 * @param {{ base?: string, scope?: string, focus?: string, effort?: string, only?: string, businessRules?: string }} input
 * @param {string} tree
 * @param {import("./design-attack.js").AttackPin | null} pin the design attack's pin (its text
 *   and slice count; 1 adds the one-slice note) @param {PR.PrPin | null} [pr] a pr-review's pin
 * @param {import("./epic-neighbours.js").PromptContext} [ctx] the neighbours block and the
 *   project size, carried by the task-verb prompts (#155)
 * @returns {string[]} */
function companionArgs(mode, input, tree, pin, pr, ctx) {
  if (mode === "audit" || mode === "design" || mode === "pr-review")
    return taskArgs(tree, input.effort ?? DEFAULT_EFFORT, taskPrompt(mode, input, pin, pr, ctx));
  const kind = mode;
  /** @type {string[]} */
  const args = [kind, "--cwd", tree];
  if (input.base) args.push("--base", input.base);
  if (input.scope) args.push("--scope", input.scope);
  args.push("--json");
  if (kind === "adversarial-review" && input.focus) args.push(input.focus);
  return args;
}

/** The companion's JSON payload, or null when it printed something else (a crash, an auth error, a
 * usage message). @param {string} stdout @returns {CodexPayload | null} */
function readPayload(stdout) {
  try {
    return /** @type {CodexPayload} */ (parseJSON(stdout));
  } catch {
    return null;
  }
}

/** Park the full review before distilling, so the receipt's "full review:" path is always real —
 * including when the companion returned structure but no prose (then the payload itself is the
 * record). The task verb ("audit") writes its prose to rawOutput.
 * @param {string} kind @param {CodexPayload} payload @returns {string} */
function parkFullReview(kind, payload) {
  const full =
    (payload.rawOutput ?? payload.codex?.stdout ?? "").trim() || JSON.stringify(payload, null, 2);
  return writeRunFile("codex", kind, full);
}

/** The mode-specific receipt body — a design attack comes back as task-verb prose, like audit.
 * @param {string} mode @param {CodexPayload} payload
 * @param {string} file @returns {string} */
function receiptBody(mode, payload, file) {
  if (mode === "adversarial-review") return receiptFromStructured(payload, file);
  if (mode === "audit" || mode === "design" || mode === "pr-review") {
    const prose = (payload.rawOutput ?? "").trim();
    return receiptFromProse(prose, auditHeadline(prose), file, AUDIT_SKELETON_LINES, "");
  }
  return receiptFromProse(
    (payload.codex?.stdout ?? "").trim(),
    payload.target?.label ? `target: ${payload.target.label}` : "",
    file,
    SKELETON_LINES,
    (payload.codex?.stderr ?? "").trim(),
  );
}

/** What this call runs as: a design attack (a call with an attack pin) is its own mode (task
 * verb, audit cap), every other call runs as its kind. @param {string} kind
 * @param {import("./design-attack.js").AttackPin | null} pin
 * @returns {{ mode: string, capMs: number, verb: string }} */
function runPlan(kind, pin) {
  const mode = pin ? "design" : kind;
  if (mode === "design") return { mode, capMs: AUDIT_WALLCLOCK_MS, verb: "attacking the design" };
  if (mode === "audit") return { mode, capMs: AUDIT_WALLCLOCK_MS, verb: "auditing" };
  if (mode === "pr-review")
    return { mode, capMs: AUDIT_WALLCLOCK_MS, verb: "reviewing the pull request" };
  return { mode, capMs: RUN_WALLCLOCK_MS, verb: "reviewing" };
}

/** What a task-verb prompt carries beside its issue (#155): the issue is the design attack's, the
 * pr-review's, or an audit's optional `issue`. The native and adversarial reviews have no prompt.
 * @param {string} mode @param {{ issue?: string | number }} input
 * @param {import("./design-attack.js").AttackPin | null} pin @param {PR.PrPin | null} pr */
function contextOf(mode, input, pin, pr) {
  if (mode === "review" || mode === "adversarial-review") return undefined;
  const r = resolveToolIssue(input.issue);
  return promptContext(pin?.key ?? pr?.issue ?? (r.ok ? r.key : undefined));
}

/** The tool input schema — module level so the factory stays under the function cap. */
const CODEX_SCHEMA = {
  kind: z
    .enum(["review", "adversarial-review", "audit", "pr-review"])
    .optional()
    .describe(
      "'review' (default) — Codex's native review of the target diff (mergeability headline). 'adversarial-review' — high-precision challenge to the approach; one strong objection by design; with `issue` it instead attacks that issue's approved Design, read from the board, before any code exists. 'audit' — exhaustive enumeration of every defect against a severity ladder; slowest; with `only` it re-checks just that scope. 'pr-review' — before a merge: reviews the pull request of the `cwd` tree's branch (base…head) with a fixed attack list, posts the receipt on the PR (head commit + verdict) and, on a P0/P1, sends `issue` back to Fix.",
    ),
  base: z
    .string()
    .optional()
    .describe(
      "Git ref to review against, e.g. 'main'. On 'audit' it is stated in the prompt rather than passed as a flag.",
    ),
  scope: z
    .enum(["auto", "working-tree", "branch"])
    .optional()
    .describe("What to review: 'auto' (default), the working tree, or the whole branch."),
  focus: z
    .string()
    .optional()
    .describe(
      "adversarial-review (with or without issue) and audit: what to weight, e.g. 'the save/load path'. Ignored by the native review.",
    ),
  cwd: z
    .string()
    .optional()
    .describe(
      "Directory to review — pass the worktree root when the lane runs in a git worktree. Defaults to the bound project.",
    ),
  effort: z
    .enum(["low", "medium", "high", "xhigh"])
    .optional()
    .describe(
      "audit and design attack: reasoning effort. Default 'high' — exhaustiveness costs time.",
    ),
  businessRules: z
    .string()
    .optional()
    .describe(
      "design attack only (adversarial-review with issue): the business rules the owner agreed, filled by the orchestrator from the issue's contract or the project's documentation. Codex does not reopen them or add new ones, asks when one seems missing, and marks each finding [business] or [tech]. Empty counts as absent.",
    ),
  only: z
    .string()
    .optional()
    .describe(
      "audit only: a RESTRICTIVE scope for a re-check after a fix, e.g. 'the fix for finding 2 and the callers of what it changed'. Codex reads and reports only that; findings outside it are not reported. Empty counts as absent.",
    ),
  issue: z
    .union([z.number(), z.string()])
    .optional()
    .describe(
      "adversarial-review: makes it the design attack: the tool reads the issue's approved Design from the board and attacks it (Codex verifies its facts against the repository and enumerates findings on the audit's P0–P3 ladder; base/scope are not used); the findings are saved on it for the owner's findings screen. pr-review: the issue the pull request carries; a P0/P1 sends it back to Fix. audit (optional): the issue the audited code is for. In all three, when the issue is a slice of an epic, the prompt lists the epic's other slices and their state",
    ),
};

/** An early stop: the text for the caller and, for a design attack, why nothing was saved;
 * `moved`: a pinned pr-review found another head (#163).
 * @typedef {{ text: string, reason: string, moved?: string }} EarlyStop */

/** @param {unknown} err @returns {string} */
const errText = (err) => (err instanceof Error ? err.message : String(err));

/** A throw from the pinned run (after the pin, e.g. parking or saving the attack fails) becomes
 * an early stop, so the receipt still says what broke and a design attack says NOT saved.
 * @param {unknown} err @returns {EarlyStop} */
function failedRun(err) {
  const msg = errText(err);
  return {
    text: `Codex review did not complete: ${msg} This is a BROKEN TOOL, not a clean review — surface it to the human.`,
    reason: `the run failed: ${msg}`,
  };
}

/** The early stop of a run that threw before it gave a result: Codex's text as before, or the
 * Claude reviewer's (#272), whose error names the model. @param {string} mode @param {string} msg
 * @returns {EarlyStop} */
function crashStop(mode, msg) {
  if (reviewerFor(mode) === "claude")
    return {
      text: `Claude review did not complete: ${msg} This is a BROKEN TOOL, not a clean review — surface it to the human.`,
      reason: "the Claude reviewer failed",
    };
  return {
    text:
      `Codex review did not complete: ${msg} This is a BROKEN TOOL, not a clean review — ` +
      "read it, surface it to the human with the likely fix (`codex login`, or " +
      "`npm run codex:check`), and do not re-dispatch until the cause is confirmed fixed.",
    reason: "Codex crashed",
  };
}

/** A finished run: the receipt's lines, and what a pr-review's receipt needs (pin, exit, prose,
 * a DEGRADED run's reason from its Codex log, "" when none, and the Claude reviewer's name, #272).
 * @typedef {{ lines: string[], pr: PR.PrPin | null, code: number, prose: string, reason: string, reviewer?: string }} RunDone */

/**
 * One run, after the refusals: the receipt lines, or an EarlyStop. Every early return here is an
 * EarlyStop, so the handler appends the design attack's "NOT saved" line to each. Posts and moves
 * nothing: the pr-review's receipt is its callers' step.
 * @param {string} kind
 * @param {{ base?: string, scope?: string, focus?: string, effort?: string, only?: string, businessRules?: string, cwd?: string, issue?: string | number, pr?: number, head?: string, headReadMs?: () => number, sentToFix?: import("../../lib/types.js").SentToFix }} input
 * @param {import("./design-attack.js").AttackPin | null} pin @param {Send} send
 * @param {PR.PrGh} gh the pr-review's gh runner (the head pin)
 * @param {import("./reviewer.js").ClaudeRunner} [claude] the Claude reviewer (tests inject a fake)
 * @param {AbortSignal} [signal] a publish's stop (#345): it ends the reviewer run
 * @returns {Promise<RunDone | EarlyStop>}
 */
async function runPinned(kind, input, pin, send, gh, claude, signal) {
  const { mode, capMs, verb } = runPlan(kind, pin);
  const blocked = reviewBlocked(mode);
  if (blocked) return { text: blocked, reason: "Codex is not available" };

  const tree = resolveTree(input);
  if ("error" in tree) return { text: tree.error, reason: "the folder to review is wrong" };
  const start = PR.prReviewBegin(kind, input, gh, tree.dir);
  if ("stop" in start) return start.stop;
  const pr = start.pin;
  const runId = `codex-${Date.now()}`;
  const ctx = contextOf(mode, input, pin, pr);
  const who = reviewerFor(mode);
  relay(send, "start", `${mode}${input.base ? ` vs ${input.base}` : ""}`, runId, who);

  /** @type {import("./reviewer.js").ReviewRun} */
  let run;
  try {
    const args = companionArgs(mode, input, tree.dir, pin, pr, ctx);
    const prompt = who === "claude" ? taskPrompt(mode, input, pin, pr, ctx) : "";
    run = await runReviewer(mode, { args, prompt, cwd: tree.dir, capMs, verb, send, runId, signal }, { claude }); // prettier-ignore
  } catch (err) {
    resetReadiness();
    const msg = err instanceof Error ? err.message : String(err);
    relay(send, "done", msg, runId, who);
    return crashStop(mode, msg);
  }

  const payload = readPayload(run.stdout);
  if (!payload) {
    resetReadiness();
    relay(send, "done", `exited ${run.code} with no JSON`, runId, who);
    const detail = (run.stderr || run.stdout).trim().slice(0, 800);
    return {
      text:
        `Codex exited ${run.code} without JSON output. This is a BROKEN TOOL, not a review — ` +
        `surface it to the human.\n${detail}`,
      reason: "Codex returned no result",
    };
  }
  if (run.code !== 0) resetReadiness();

  let file;
  try {
    file = parkFullReview(mode, payload);
  } catch (err) {
    relay(send, "done", errText(err), runId, who);
    throw err;
  }
  relay(send, "done", `${mode} finished (exit ${run.code})`, runId, who);
  const reason = await runReason(mode, run, payload);
  const lines = [
    degradedPrefix(run, reason),
    `tree: ${tree.label}`,
    run.reviewer ? `reviewer: ${run.reviewer} (Codex is off)` : "",
    receiptBody(mode, payload, file),
    ...traceLines(payload),
    designAttackNote(mode, pin, run.code, payload.rawOutput ?? "", file, run.reviewer),
  ];
  return { lines, pr, code: run.code, prose: payload.rawOutput ?? "", reason, reviewer: run.reviewer }; // prettier-ignore
}

/** The codex tool's run: the receipt (a string) with, for a pr-review, the receipt posted and on
 * P0/P1 the issue sent back to Fix; or an EarlyStop.
 * @param {string} kind @param {Parameters<typeof runPinned>[1]} input
 * @param {import("./design-attack.js").AttackPin | null} pin @param {Send} send
 * @param {PR.PrDeps & { claude?: import("./reviewer.js").ClaudeRunner }} deps the pr-review's gh
 *   and tasks-op runners, and the Claude reviewer
 * @returns {Promise<string | EarlyStop>} */
async function runReview(kind, input, pin, send, deps) {
  const r = await runPinned(kind, input, pin, send, deps.gh, deps.claude);
  if (!("lines" in r)) return r;
  const note = await PR.prReviewNote(r.pr, r.code, r.prose, deps, r.reason, r.reviewer);
  return [...r.lines, note].filter(Boolean).join("\n");
}

/** A pull-request review for a caller that is not the codex tool (the Publish chain): the same run
 * as kind "pr-review" (availability, tree, head pin, companion, parked review, feed), the receipt
 * posted on the PR, and the outcome returned. Moves nothing: the board move is the caller's.
 * `findings` is the run's complete review text (Codex's prose, never cut to a skeleton like the
 * receipt), for the owner's wait card (#164); "" when the run was not judged.
 * `head` pins the review (#163): another head at its start runs nothing and returns `moved`;
 * `headReadMs` gives the time left of the Publish call's wait, asked right before that head read;
 * out of time it reads nothing and runs nothing (`moved` ""). `sentToFix` (#162) makes it a
 * re-check of the fix: then `findings` is what is open now (earlier open + new) and `kept` its ids.
 * `pr` names the pull request to review (#189); without it gh reads the tree branch's.
 * @param {{ issue?: string | number, cwd?: string, pr?: number, head?: string, headReadMs?: () => number, sentToFix?: import("../../lib/types.js").SentToFix }} input @param {Send} send
 * With Codex off the Claude reviewer runs it (#272) and the receipt names it.
 * @param {{ gh?: PR.PrGh, claude?: import("./reviewer.js").ClaudeRunner, signal?: AbortSignal }} [deps] gh runner and
 *   the Claude reviewer (default: real); `signal`: the publish's stop (#345), it ends the reviewer
 *   (Codex: the companion's cancel, then its process tree)
 * @returns {Promise<PR.PrOutcome & { receipt: string, findings: string }>} */
export async function runPrReview(input, send, deps = {}) {
  const gh = deps.gh ?? PR.defaultGh;
  const pick = { issue: input.issue, cwd: input.cwd, pr: input.pr, head: input.head, headReadMs: input.headReadMs, sentToFix: input.sentToFix }; // prettier-ignore
  const refused = PR.prRefusal("pr-review", pick);
  const r = refused
    ? { text: refused }
    : await runPinned("pr-review", pick, null, send, gh, deps.claude, deps.signal).catch(failedRun); // prettier-ignore
  if (!("lines" in r) || !r.pr) {
    const text = "text" in r ? r.text : "";
    // #265: the issue as its key (`x#5`, `5`), the raw text only when it is no issue at all.
    const at = {
      head: "",
      pr: 0,
      issue: parseIssueRef(input.issue)?.key ?? String(input.issue ?? ""),
    }; // prettier-ignore // prettier-ignore
    const moved = "moved" in r ? { moved: r.moved } : {};
    return { posted: false, verdict: null, counts: null, ...at, text, receipt: text, findings: "", ...moved }; // prettier-ignore
  }
  const out = PR.prReviewReceipt(r.pr, r.code, r.prose, gh, r.reason, r.reviewer);
  const receipt = [...r.lines, out.text].filter(Boolean).join("\n");
  return { ...out, receipt, findings: out.verdict === null ? "" : (out.kept?.text ?? r.prose) };
}

/** Build the Codex review tool. @param {Send} send
 * @param {Partial<PR.PrDeps> & { claude?: import("./reviewer.js").ClaudeRunner }} [deps] the
 *   pr-review's gh and tasks-op runners and the Claude reviewer (default: real)
 * @param {import("../core/session-ref.js").SessionRef} [key] the session's SDK id or its reader (#156, #327), the origin of the real tasks op */
export function makeCodexTool(send, deps = {}, key) {
  const prDeps = { gh: deps.gh ?? PR.defaultGh, flow: deps.flow ?? PR.defaultFlow(send, key), claude: deps.claude }; // prettier-ignore
  return tool(
    "codex",
    "Run ONE code review through your external Codex coworker (OpenAI's model) and get " +
      "back a distilled receipt: verdict, findings as one-liners, next steps, plus the path to the full review on disk. BLOCKING — a review is " +
      "a quality gate, so this returns when the review is done (minutes, not seconds). " +
      'kind:"review" is Codex\'s native review of the diff; kind:"adversarial-review" challenges ' +
      'the approach itself and returns schema-checked findings; kind:"audit" enumerates EVERY ' +
      "defect against a severity ladder (slowest). To attack the approved DESIGN of " +
      'an issue (before any code), pass kind:"adversarial-review" + issue: the tool reads that ' +
      "Design from the board. To re-check a " +
      'fix without a full re-audit, pass kind:"audit" + only. Before a merge, pass ' +
      'kind:"pr-review" + issue + cwd: the receipt goes on the PR. Pass cwd to review a git ' +
      "worktree instead of the bound project. Read-only: Codex never edits, " +
      "stages, or commits. The call asks nothing. Review rounds follow the flow " +
      "(`plugin/docs/flow/fix.md`).",
    CODEX_SCHEMA,
    async (input) => {
      const kind = input.kind ?? "review";
      // A string is a refusal; a design attack's pin holds its issue as running until `finally`.
      const pin =
        fieldRefusal(kind, input) ??
        PR.prRefusal(kind, input) ??
        (kind === "pr-review" || kind === "audit" ? null : attackStart(kind, input));
      if (typeof pin === "string") return ok(pin);
      try {
        const out = await runReview(kind, input, pin, send, prDeps).catch(failedRun);
        if (typeof out === "string") return ok(out);
        // Every early stop comes through here, so a design attack's "NOT saved" line is never lost.
        return ok([out.text, notSavedLine(pin, out.reason)].filter(Boolean).join("\n"));
      } finally {
        attackEnd(pin);
      }
    },
  );
}
