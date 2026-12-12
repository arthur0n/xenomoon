// Codex kind "pr-review" (#105): Codex reviews a pull request's diff (base…head) with a fixed
// attack list before the merge. codex-tool.js runs it through its one launcher (consent, cwd,
// DEGRADED, trace ids); this file holds what is new: the refusals, the head read, the prompt, and
// what happens after the run. After a clean run the receipt (formatReviewReceipt, the one home of
// its shape) is posted on the PR as one comment; P0/P1 → the issue goes back to Fix through the
// tasks op `flow`. A DEGRADED or unreadable run posts nothing and moves nothing, so the merge
// stays denied by decideMerge ("no-review"). This file must not import codex-tool.js.
import { spawnSync } from "node:child_process";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import { canonicalIssue } from "../features/tasks/flow-machine.js";
import { applyTaskOp } from "../features/tasks/tasks-store.js";
import { readFindingsTotal } from "../integrations/codex/design-findings.js";
import { auditPrompt } from "./codex-prompts.js";

/** @typedef {(obj: import("../../lib/types.js").OutMsg) => void} Send */
/** @typedef {{ code: number, stdout: string, stderr: string }} GhOut */
/** One `gh` call, without a shell. @typedef {(args: string[], opts: { cwd: string, input?: string }) => GhOut} PrGh */
/** The tasks op that sends the issue back to Fix; returns the tool's text.
 * @typedef {(op: { op: "flow", issue: string, to: "fix" }) => Promise<string>} PrFlow */
/** @typedef {{ gh: PrGh, flow: PrFlow }} PrDeps */
/** What one run reviews: the PR, its issue, the head and base commits read before the run, and
 * the tree gh runs in. @typedef {{ pr: number, issue: string, head: string, base: string, cwd: string }} PrPin */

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

/** The real `gh`: no shell, a time limit, the process env (the project's GitHub identity).
 * @type {PrGh} */
export function defaultGh(args, opts) {
  const r = spawnSync("gh", args, {
    cwd: opts.cwd,
    input: opts.input,
    encoding: "utf8",
    timeout: GH_TIMEOUT_MS,
    env: process.env,
  });
  return {
    code: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr || (r.error ? r.error.message : ""),
  };
}

/** The real tasks op, broadcasting the board like the tasks tool does. @param {Send} send
 * @param {string} [key] the session's key (#156): the op's origin @returns {PrFlow} */
export function defaultFlow(send, key) {
  return async (op) => {
    const { list, error, info } = applyTaskOp({ ...op, _by: "codex" }, new Date().toISOString(), {
      session: key,
    });
    send({ type: "tasks", tasks: list });
    return [error, info].filter(Boolean).join("\n");
  };
}

/** Why a pr-review cannot run, or null; any other kind → null. Checked before anything spawns.
 * The pull request is the one of the reviewed tree's branch, so only the issue is asked.
 * @param {string} kind @param {{ issue?: string | number }} input @returns {string | null} */
export function prRefusal(kind, input) {
  if (kind !== "pr-review" || canonicalIssue(input.issue)) return null;
  return (
    "a pr-review needs issue: the issue the pull request carries, e.g. issue:84; a serious " +
    `finding sends it back to Fix. ${NOTHING_RUN}`
  );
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

/** A pr-review reads the pull request of the tree's branch (`gh pr view` with no number, in
 * the tree) and its head and base commits now, before the run: the receipt holds this head.
 * Any other kind has no pin. @param {string} kind
 * @param {{ issue?: string | number }} input @param {PrGh} gh @param {string} cwd
 * @returns {PrPin | string | null} the pin, why the run cannot start, or null (not a pr-review) */
export function prReviewStart(kind, input, gh, cwd) {
  if (kind !== "pr-review") return null;
  const issue = /** @type {string} */ (canonicalIssue(input.issue));
  const r = gh(["pr", "view", "--json", "number,headRefOid,baseRefOid"], { cwd });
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
  return { pr, issue, head, base, cwd };
}

/** The pr-review prompt: the audit rubric (ladder, output blocks, TOTAL line) restricted to the
 * PR's diff, with the context (codex-prompts.js contextLines), then the fixed attack list.
 * @param {PrPin} pin @param {Parameters<typeof auditPrompt>[1]} [ctx] @returns {string} */
export function prReviewPrompt(pin, ctx) {
  const scope =
    `the pull request's diff, \`git diff ${pin.base}...${pin.head}\`, judged at the head ` +
    `commit ${pin.head}`;
  return [
    auditPrompt({ only: scope }, ctx),
    "",
    'Attack list. Answer every attack: a finding, or "tried, nothing".',
    ...PR_ATTACKS.map((a, i) => `${i + 1}. ${a}`),
  ].join("\n");
}

/** What one pr-review judged and posted. `verdict` and `counts` are null when the review could not
 * be judged (DEGRADED run, unreadable TOTAL); a judged review whose comment failed keeps them with
 * `posted` false, and a caller moves the board only on `posted`. `text` is the sentence about the
 * receipt, or why none was posted.
 * @typedef {{ posted: boolean, verdict: "pass" | "fix" | null, counts: { p0: number, p1: number, p2: number, p3: number } | null, head: string, pr: number, issue: string, text: string }} PrOutcome */

/** After the run: judge the review and post the receipt. Moves nothing: the move to Fix is
 * prReviewMove's, owned by the caller. A DEGRADED run or a review whose TOTAL line cannot be read
 * posts nothing. @param {PrPin} pin @param {number} code the companion's exit
 * @param {string} prose @param {PrGh} gh @returns {PrOutcome} */
export function prReviewReceipt(pin, code, prose, gh) {
  const at = { head: pin.head, pr: pin.pr, issue: pin.issue };
  /** @param {string} text @returns {PrOutcome} */
  const unjudged = (text) => ({ posted: false, verdict: null, counts: null, ...at, text });
  const none = `No receipt was posted on PR #${pin.pr} and #${pin.issue} did not move`;
  if (code !== 0)
    return unjudged(`${none}: the run is DEGRADED (exit ${code}). The merge stays denied.`);
  const total = readFindingsTotal(prose.trim());
  if ("error" in total)
    return unjudged(
      `${none}: the TOTAL line is missing or wrong (${total.error}). Re-run the pr-review.`,
    );
  const { P0: p0, P1: p1, P2: p2, P3: p3 } = total.counts;
  const counts = { p0, p1, p2, p3 };
  const verdict = /** @type {"pass" | "fix"} */ (p0 + p1 > 0 ? "fix" : "pass");
  const body = formatReviewReceipt({ sha: pin.head, verdict, counts });
  const r = gh(["pr", "comment", String(pin.pr), "--body-file", "-"], {
    cwd: pin.cwd,
    input: body,
  });
  const judged = { verdict, counts, ...at };
  if (r.code !== 0)
    return {
      posted: false,
      ...judged,
      text: `${none}: gh pr comment exited ${r.code} (${r.stderr.trim().slice(0, 300)}).`,
    };
  const said = `Receipt posted on PR #${pin.pr} for head ${pin.head}: verdict ${verdict}`;
  const text = verdict === "pass" ? `${said}.` : `${said} (P0 ${p0} · P1 ${p1}).`;
  return { posted: true, ...judged, text };
}

/** The codex tool's own step after the receipt: a posted fix verdict sends the issue back to Fix;
 * a pass says it stays at Publish. Anything not posted is returned as is.
 * @param {PrOutcome} out @param {PrFlow} flow @returns {Promise<string>} */
export async function prReviewMove(out, flow) {
  if (!out.posted) return out.text;
  if (out.verdict === "pass") return `${out.text} #${out.issue} stays at Publish.`;
  const moved = await flow({ op: "flow", issue: out.issue, to: "fix" });
  return `${out.text} #${out.issue} goes back to Fix:\n${moved}`;
}

/** After the run: post the receipt and, on P0/P1, send the issue back to Fix (the codex tool's
 * path). Not a pr-review (no pin) → "". @param {PrPin | null} pin @param {number} code the
 * companion's exit @param {string} prose @param {PrDeps} deps @returns {Promise<string>} */
export async function prReviewNote(pin, code, prose, deps) {
  if (!pin) return "";
  return prReviewMove(prReviewReceipt(pin, code, prose, deps.gh), deps.flow);
}
