// Codex kind "pr-review" (#105): Codex reviews a pull request's diff (base…head) with a fixed
// attack list before the merge. codex-tool.js runs it through its one launcher (consent, cwd,
// DEGRADED, trace ids); this file holds what is new: the refusals, the head read, the prompt, and
// what happens after the run. After a clean run the receipt (formatReviewReceipt, the one home of
// its shape) is posted on the PR as one comment; P0/P1 → the issue goes back to Fix through the
// tasks op `flow`. A DEGRADED or unreadable run posts nothing and moves nothing, so the merge
// stays denied by decideMerge ("no-review"). This file must not import codex-tool.js.
import { spawnSync } from "node:child_process";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import { issueLabel } from "../../lib/issue-ref.js";
import { resolveToolIssue } from "./issue-ctx.js";
import { applyTaskOp, readTasks } from "../features/tasks/tasks-store.js";
import { writeReview } from "../features/tasks/tasks-store.review.js";
import { findOpenFlow } from "../../lib/flow-key.js";
import { readFindingsTotal } from "../integrations/codex/design-findings.js";
import { reasonLine } from "../integrations/codex/codex-rollout.js";
import { auditPrompt } from "./codex-prompts.js";
import * as RC from "./codex-tool.pr-recheck.js";
import { runGitSteps, updateMergesSteps } from "../cli/base-repo.js";
import { gitRunIn } from "../cli/issuekit-checkout.js";
import { sessionNow } from "../core/session-ref.js";

/** @typedef {(obj: import("../../lib/types.js").OutMsg) => void} Send */
/** @typedef {{ code: number, stdout: string, stderr: string }} GhOut */
/** One `gh` call, without a shell. @typedef {(args: string[], opts: { cwd: string, input?: string, timeoutMs?: number }) => GhOut} PrGh */
/** The tasks op that sends the issue back to Fix; returns the tool's text.
 * @typedef {(op: { op: "flow", issue: string, to: "fix" }) => Promise<string>} PrFlow */
/** Keeps the review on the issue's flow task when it is at Publish (#217 F5); `{ error }` when it
 * could not, `{ away }` (the state it is at) when it is not at Publish: then nothing may move.
 * @typedef {(issue: string, review: import("../../lib/types.js").ReviewRecord) => { error?: string, away?: string }} KeepReview */
/** @typedef {{ gh: PrGh, flow: PrFlow, keep?: KeepReview }} PrDeps */
/** @typedef {import("../cli/base-repo.js").UpdateMerge} UpdateMerge */
/** What one run reviews: the PR, its issue, the head and base commits read before the run, and
 * the tree gh runs in; `recheck` after a Publish fix round (#162); `update`, the base repo update
 * merges it brings (#236): then only our side is reviewed.
 * @typedef {{ pr: number, issue: string, head: string, base: string, cwd: string, recheck?: RC.Recheck, update?: UpdateMerge[] }} PrPin */

/** The fixed attack list: the code attacks of the Review's list (plugin/docs/flow/review.md,
 * attacks 5-9). The contract attacks stay with the Review, which reads the contract. */
export const PR_ATTACKS = [
  "Try to make one user's request return another user's data.",
  "Try to get past the login check, or find login logic outside its one place.",
  "Try to make an error vanish, or raw input reach the database or a page.",
  "Try to make the new test pass on the code from before the change.",
  "Try to find a migration that loses data, lands out of order, or arrives without its code, " +
    "or code that reaches production before its migration is applied.",
];

const NOTHING_RUN = "Nothing was run.";
const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const GH_TIMEOUT_MS = 60_000;

/** The real `gh`: no shell, a time limit (GH_TIMEOUT_MS, or the caller's shorter `timeoutMs`),
 * the process env (the project's GitHub identity).
 * @type {PrGh} */
export function defaultGh(args, opts) {
  const r = spawnSync("gh", args, {
    cwd: opts.cwd,
    input: opts.input,
    encoding: "utf8",
    timeout: Math.min(opts.timeoutMs ?? GH_TIMEOUT_MS, GH_TIMEOUT_MS),
    env: process.env,
  });
  return {
    code: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr || (r.error ? r.error.message : ""),
  };
}

/** The real tasks op, broadcasting the board like the tasks tool does. @param {Send} send
 * @param {import("../core/session-ref.js").SessionRef} [key] the session's SDK id (#156, #327):
 *   the op's origin @returns {PrFlow} */
export function defaultFlow(send, key) {
  return async (op) => {
    const { list, error, info } = applyTaskOp({ ...op, _by: "codex" }, new Date().toISOString(), {
      session: sessionNow(key),
    });
    send({ type: "tasks", tasks: list });
    return [error, info].filter(Boolean).join("\n");
  };
}

/** Why a pr-review cannot run, or an audit with an issue the board cannot name (#265), or null;
 * any other kind → null. Checked before anything spawns. The pull request is the one of the
 * reviewed tree's branch, so only the issue is asked.
 * @param {string} kind @param {{ issue?: string | number }} input @returns {string | null} */
export function prRefusal(kind, input) {
  if (kind !== "pr-review" && kind !== "audit") return null;
  const r = resolveToolIssue(input.issue);
  if (r.ok) return null;
  if (r.reason !== "not-an-issue") return `${kind} refused: ${r.error} ${NOTHING_RUN}`;
  if (kind === "audit") return null;
  return (
    "a pr-review needs issue: the issue the pull request carries, e.g. issue:84; a serious " +
    `finding sends it back to Fix. ${NOTHING_RUN}`
  );
}

/** The board's key of a pr-review's issue (#265); prRefusal, checked first, refuses one the board
 * cannot name. @param {{ issue?: string | number }} input @returns {string} */
function issueKeyOf(input) {
  const r = resolveToolIssue(input.issue);
  return r.ok ? r.key : String(input.issue ?? "");
}

/** The JSON object gh printed, or {} when it printed something else. @param {GhOut} r
 * @returns {{ number?: unknown, headRefOid?: unknown, baseRefOid?: unknown }} */
function ghJson(r) {
  if (r.code !== 0) return {};
  try {
    const v = /** @type {unknown} */ (JSON.parse(r.stdout));
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/** The pull request's head read at a pinned review's start is not the pinned one (#163): nothing
 * runs. `moved` is the head read; "" when the caller's wait ran out before the read (nothing read).
 * @typedef {{ moved: string, text: string }} PrMoved */

/** The head read's time limit from the caller's wait, asked now: none of its own ({}), the time
 * left, or null (under 1 ms left: out of time). @param {{ headReadMs?: () => number }} input
 * @returns {{ timeoutMs?: number } | null} */
function headReadLimit(input) {
  const left = input.headReadMs?.();
  if (left === undefined) return {};
  return left < 1 ? null : { timeoutMs: left };
}

/** A pr-review reads the pull request of the tree's branch (`gh pr view` with no number, in
 * the tree; with `input.pr`, that pull request, so gh never guesses by branch, #189) and its head
 * and base commits now, before the run: the receipt holds this head.
 * With `input.head` (the caller's pin, #163) another head is PrMoved; `input.headReadMs` gives the
 * whole milliseconds left of the caller's wait (#163), asked right before the read (after Codex's
 * readiness checks): that read's time limit, and under 1 PrMoved with `moved` "" (out of time,
 * nothing read). With `input.sentToFix` (#162) the pin is a re-check (RC.recheckPin). Any other kind
 * has no pin.
 * @param {string} kind
 * @param {{ issue?: string | number, pr?: number, head?: string, headReadMs?: () => number, sentToFix?: RC.SentToFix }} input
 * @param {PrGh} gh @param {string} cwd
 * @returns {PrPin | PrMoved | string | null} the pin, a head not the pinned one, why the run
 *   cannot start, or null (not a pr-review) */
export function prReviewStart(kind, input, gh, cwd) {
  if (kind !== "pr-review") return null;
  const issue = issueKeyOf(input);
  const limit = headReadLimit(input);
  if (!limit)
    return { moved: "", text: `The wait for the pinned commit ran out before the pull request's head was read. ${NOTHING_RUN}` }; // prettier-ignore
  const which = input.pr ? [String(input.pr)] : [];
  const r = gh(["pr", "view", ...which, "--json", "number,headRefOid,baseRefOid"], { cwd, ...limit }); // prettier-ignore
  const v = ghJson(r);
  const pr = Number.isSafeInteger(v.number) ? /** @type {number} */ (v.number) : 0;
  const head = typeof v.headRefOid === "string" ? v.headRefOid.toLowerCase() : "";
  const base = typeof v.baseRefOid === "string" ? v.baseRefOid.toLowerCase() : "";
  if (pr <= 0 || !SHA_RE.test(head) || !SHA_RE.test(base))
    return (
      `could not read the pull request of the branch in ${cwd}, with its head and base ` +
      `commits (gh exit ${r.code}` +
      `${r.stderr.trim() ? `: ${r.stderr.trim().slice(0, 300)}` : ""}). ${NOTHING_RUN}`
    );
  const pinned = input.head?.toLowerCase();
  if (pinned && head !== pinned)
    return {
      moved: head,
      text: `The head of pull request #${pr} is ${head}, not the pinned commit ${pinned}. ${NOTHING_RUN}`, // prettier-ignore
    };
  const update = prUpdateOf(cwd, base, head);
  return { pr, issue, head, base, cwd, ...(update.length ? { update } : {}), ...RC.recheckPin(input.sentToFix, head) }; // prettier-ignore
}

/** The base repo update merges (base-repo.js, #236) the pull request brings: those of
 * `base..head` in the reviewed tree's own history; none when there are none or when the local
 * history cannot be read (then the pull request is reviewed whole, as any other: more, never less).
 * @param {string} cwd @param {string} base @param {string} head @returns {UpdateMerge[]} */
function prUpdateOf(cwd, base, head) {
  try {
    return runGitSteps(updateMergesSteps(cwd, [`${base}..${head}`]), gitRunIn(cwd));
  } catch {
    return [];
  }
}

/** The scope of a pull request that brings a base repo update (#236): our side only, like
 * `issuekit branch update --upstream` prints it. @param {PrPin & { update: UpdateMerge[] }} pin */
function updateScope(pin) {
  const bases = pin.update.map((m) => `^${m.base}`).join(" ");
  const merges = pin.update.map(
    (m) =>
      `merge ${m.sha}: what we changed in git's own merge, \`git show --remerge-diff ${m.sha}\`; ` +
      `the files both sides changed, those listed by both \`git diff --name-only $(git merge-base ${m.first} ${m.base}) ${m.first}\` ` + // prettier-ignore
      `and \`git diff --name-only $(git merge-base ${m.first} ${m.base}) ${m.base}\`, read where our changes meet theirs`, // prettier-ignore
  );
  return (
    `our side of the base repo update this pull request brings, judged at the head commit ` +
    `${pin.head}; the base repo's own commits (reachable from ${pin.update.map((m) => m.base).join(", ")}) ` + // prettier-ignore
    `are not reviewed. Review only: ${merges.join("; ")}; our commits, ` +
    `\`git log -p --no-merges ${pin.head} ^${pin.base} ${bases}\`; and every other merge of ours ` +
    `(an edit a merge makes of its own), \`git log --merges --remerge-diff -p ${pin.head} ^${pin.base} ${bases}\`` // prettier-ignore
  );
}

/** prReviewStart as the run reads it: the pin (null: not a pr-review), or the early stop with
 * its reason (`moved` kept, #163).
 * @param {string} kind @param {Parameters<typeof prReviewStart>[1]} input
 * @param {PrGh} gh @param {string} cwd
 * @returns {{ pin: PrPin | null } | { stop: { text: string, reason: string, moved?: string } }} */
export function prReviewBegin(kind, input, gh, cwd) {
  const pr = prReviewStart(kind, input, gh, cwd);
  if (typeof pr === "string") return { stop: { text: pr, reason: "the pull request cannot be read" } }; // prettier-ignore
  if (pr && "moved" in pr) return { stop: { ...pr, reason: "the pull request's head is not the pinned one" } }; // prettier-ignore
  return { pin: pr };
}

/** The pr-review prompt: the audit rubric (ladder, output blocks, TOTAL line) restricted to the
 * PR's diff, with the context (codex-prompts.js contextLines), then the fixed attack list. A
 * re-check (#162) is restricted to the fix and its callers and ends with the earlier findings.
 * @param {PrPin} pin @param {Parameters<typeof auditPrompt>[1]} [ctx] @returns {string} */
export function prReviewPrompt(pin, ctx) {
  const scope = pin.recheck
    ? RC.recheckScope(pin.head, pin.recheck)
    : pin.update
      ? updateScope({ ...pin, update: pin.update })
      : `the pull request's diff, \`git diff ${pin.base}...${pin.head}\`, judged at the head ` +
        `commit ${pin.head}`;
  return [
    auditPrompt({ only: scope }, ctx),
    "",
    'Attack list. Answer every attack: a finding, or "tried, nothing".',
    ...PR_ATTACKS.map((a, i) => `${i + 1}. ${a}`),
    ...(pin.recheck ? ["", ...RC.recheckLines(pin.recheck)] : []),
  ].join("\n");
}

/** What one pr-review judged and posted. `verdict` and `counts` are null when the review could not
 * be judged (DEGRADED run, unreadable TOTAL); a judged review whose comment failed keeps them with
 * `posted` false, and a caller moves the board only on `posted`. `text` is the sentence about the
 * receipt, or why none was posted. `moved`: the head read at the start of a pinned review that
 * was not the pinned one (#163); nothing ran. `kept`, on a judged re-check (#162): what is open now
 * with its ids, and its text (RC.mergeRecheck), the review the flow task keeps.
 * @typedef {{ posted: boolean, verdict: "pass" | "fix" | null, counts: { p0: number, p1: number, p2: number, p3: number } | null, head: string, pr: number, issue: string, text: string, moved?: string, kept?: RC.RecheckSet }} PrOutcome */

/** After the run: judge the review and post the receipt. Moves nothing: the move to Fix is
 * prReviewMove's, owned by the caller. A DEGRADED run or a review whose TOTAL line cannot be read
 * posts nothing, nor does a re-check answer that cannot be read (#162); a readable re-check is
 * judged on what is open now (earlier open + new). @param {PrPin} pin @param {number} code the companion's exit
 * @param {string} prose @param {PrGh} gh @param {string} [reason] a DEGRADED run's reason from
 * its Codex log (#233), "" when none @param {string} [reviewer] the Claude reviewer's name when
 * Claude reviewed (#272): the receipt's "- reviewer:" line; none for Codex @returns {PrOutcome} */
export function prReviewReceipt(pin, code, prose, gh, reason = "", reviewer) {
  const at = { head: pin.head, pr: pin.pr, issue: pin.issue };
  /** @param {string} text @returns {PrOutcome} */
  const unjudged = (text) => ({ posted: false, verdict: null, counts: null, ...at, text });
  const none = `No receipt was posted on PR #${pin.pr} and ${issueLabel(pin.issue)} did not move`;
  if (code !== 0)
    return unjudged(`${none}: the run is DEGRADED (exit ${code}), ${reasonLine(reason)}. The merge stays denied.`); // prettier-ignore
  const kept = pin.recheck ? RC.mergeRecheck(prose.trim(), pin.recheck) : undefined;
  if (kept && "error" in kept)
    return unjudged(`${none}: the re-check answer cannot be read (${kept.error}). Re-run the pr-review.`); // prettier-ignore
  const total = readFindingsTotal(kept ? kept.text : prose.trim());
  if ("error" in total)
    return unjudged(
      `${none}: the TOTAL line is missing or wrong (${total.error}). Re-run the pr-review.`,
    );
  // #214: the blocks are the count; a TOTAL line that disagrees is named, never a refusal.
  const warning = kept ? kept.warning : total.warning;
  const warned = warning ? ` Warning: ${warning}.` : "";
  const { P0: p0, P1: p1, P2: p2, P3: p3 } = total.counts;
  const counts = { p0, p1, p2, p3 };
  const verdict = /** @type {"pass" | "fix"} */ (p0 + p1 > 0 ? "fix" : "pass");
  const body = formatReviewReceipt({ sha: pin.head, verdict, counts, reviewer });
  const r = gh(["pr", "comment", String(pin.pr), "--body-file", "-"], {
    cwd: pin.cwd,
    input: body,
  });
  const judged = { verdict, counts, ...at, ...(kept ? { kept } : {}) };
  if (r.code !== 0)
    return {
      posted: false,
      ...judged,
      text: `${none}: gh pr comment exited ${r.code} (${r.stderr.trim().slice(0, 300)}).${warned}`,
    };
  const said = `Receipt posted on PR #${pin.pr} for head ${pin.head}: verdict ${verdict}`;
  const text = verdict === "pass" ? `${said}.` : `${said} (P0 ${p0} · P1 ${p1}).`;
  return { posted: true, ...judged, text: `${text}${warned}` };
}

/** The codex tool's own step after the receipt: a posted fix verdict keeps the review on the flow
 * task BEFORE the move (#217 F5), so the move back to Fix spends the PR review count and, when it is
 * used, today's wait card shows the findings; a pass says it stays at Publish. Only an issue at
 * Publish (read at the move) moves: elsewhere the move to Fix would be free and no count would stop
 * a pr-review ↔ fix loop. Anything not posted is returned as is.
 * @param {PrOutcome} out @param {PrFlow} flow
 * @param {string} findings the review's complete text (on a re-check: what is open now)
 * @param {KeepReview} [keep] @returns {Promise<string>} */
export async function prReviewMove(out, flow, findings, keep = keepPrReview) {
  if (!out.posted) return out.text;
  if (out.verdict === "pass") return `${out.text} ${issueLabel(out.issue)} stays at Publish.`;
  const w = out.counts ? keep(out.issue, { head: out.head, counts: out.counts, text: findings }) : {}; // prettier-ignore
  if (w.away)
    return `${out.text} ${issueLabel(out.issue)} is at ${w.away}, not at Publish, so it was not moved.`;
  const lost = w.error ? ` (the review's findings could not be kept: ${w.error})` : "";
  const moved = await flow({ op: "flow", issue: out.issue, to: "fix" });
  return `${out.text}${lost} ${issueLabel(out.issue)} goes back to Fix:\n${moved}`;
}

/** Keep a direct pr-review's review on the issue's flow task when it is at Publish (#217 F5), like
 * the publish tool does before its move to Fix; at any other step nothing is kept and `away` names
 * the step ("no open flow" when there is none).
 * @type {KeepReview} */
export function keepPrReview(issue, review) {
  const at = findOpenFlow(readTasks(), issue)?.flow?.at;
  if (at !== "publish") return { away: at ?? "no open flow" };
  const w = writeReview(issue, review);
  return "error" in w ? { error: w.error } : {};
}

/** After the run: post the receipt and, on P0/P1, keep the review and send the issue back to Fix
 * (the codex tool's path). Not a pr-review (no pin) → "". @param {PrPin | null} pin @param {number} code the
 * companion's exit @param {string} prose @param {PrDeps} deps @param {string} [reason] a DEGRADED
 * run's reason from its Codex log (#233), "" when none @param {string} [reviewer] the Claude
 * reviewer's name (#272), none for Codex @returns {Promise<string>} */
export async function prReviewNote(pin, code, prose, deps, reason = "", reviewer) {
  if (!pin) return "";
  const out = prReviewReceipt(pin, code, prose, deps.gh, reason, reviewer);
  return prReviewMove(out, deps.flow, out.kept?.text ?? prose, deps.keep);
}
