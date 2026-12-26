// `issuekit record <N> --kind proof` with result failed (#232): a failed proof stays on the same
// issue, so a closed one is reopened BEFORE the comment is written (issue-reopen.js), and the
// printed line names the board's move to Proof failed only when the flow machine allows it from
// where the issue stands; else it says where that is.
import { reopenIfClosed } from "./issue-reopen.js";
import { budgetOf } from "../features/tasks/publish-check.js";
import { DISPLAY_NAMES, DONE, allowedMoves, fromLegacyTitle, where } from "../features/tasks/flow-machine.js"; // prettier-ignore
import { clean } from "../../lib/issue-texts.js";
import { flowIssueOf } from "../../lib/flow-key.js";
import { issueArg, issueLabel } from "../../lib/issue-ref.js";
import { issueKeyOf } from "./issuekit-lib.js";

/** @typedef {import("./issuekit-record.js").GhFn} GhFn */
/** @typedef {import("../../lib/types.js").Task} Task */

const FAILED = "proof-failed";

/** Whether the record is a proof with result failed. @param {string} kind @param {Record<string, unknown>} fields */
const isFailedProof = (kind, fields) =>
  kind === "proof" && fields.result != null && clean(fields.result) === "failed";

/** The record's gh as issue-reopen.js takes it: stdout, a throw on failure, every call of this
 * command under one budget (publish-check.js budgetOf: 30 s for all, a call past it not started).
 * @param {GhFn} gh @param {() => number} now @returns {(args: string[]) => string} */
function budgeted(gh, now) {
  const { wrap } = budgetOf(now);
  return wrap((/** @type {string[]} */ args, slice) => {
    const r = gh(args, { allowFail: true, timeout: slice() });
    if (r.status !== 0) throw new Error((r.err || r.out || `gh exited ${r.status}`).trim());
    return r.out;
  });
}

/** A proof with result failed: reopen `repo#issue` when it is closed, before the proof is written on
 * it; null for any other record (nothing read). Throws (nothing written) when GitHub cannot be read
 * or the reopen fails. @param {string} kind @param {Record<string, unknown>} fields
 * @param {string} repo @param {string} issue @param {GhFn} gh @param {() => number} [now]
 * @returns {{ reopened: boolean } | null} */
export function reopenForProof(kind, fields, repo, issue, gh, now = Date.now) {
  if (!isFailedProof(kind, fields)) return null;
  try {
    return reopenIfClosed(repo, issue, budgeted(gh, now));
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(
      `record proof #${issue}: ${repo}#${issue} could not be read or reopened (${why}). Nothing was written; try again.`,
      { cause: e },
    );
  }
}

/** The write's answer after the reopen: a comment that failed on an issue this run reopened says
 * so, and to run it again (`wrote`: the reopen is done; a rerun finds the issue open).
 * @param {{ reopened: boolean } | null} failed @param {string} repo @param {string} issue
 * @param {{ line: string } | { error: string, wrote?: boolean }} r @returns {{ line: string } | { error: string, wrote?: boolean }} */
export function afterReopen(failed, repo, issue, r) {
  if (!failed?.reopened || !("error" in r)) return r;
  return {
    error: `${repo}#${issue} was reopened, but the proof was not written: ${r.error} Run the same command again.`,
    wrote: true,
  };
}

/** The text after a written failed proof: the move to Proof failed when the board's flow task of
 * the issue (its state read as the tasks tool reads it, a title-only one by its title) allows it (an open flow whose moves include it, its Done task, or none on the board: a
 * new task starts there), else where the issue stands; "" for any other record (`failed` null).
 * @param {{ reopened: boolean } | null} failed @param {() => Task[]} board the board's tasks
 * @param {string} issue @returns {string} */
export function failedProofNext(failed, board, issue) {
  if (!failed) return "";
  const key = issueKeyOf(issue); // the board key: `x#12` for this run's repo key (#265)
  // A title-only task is read from its title (flow-machine.js fromLegacyTitle), as the tasks tool reads it.
  const states = board().flatMap((t) => {
    const s = t.kind === "flow" && flowIssueOf(t) === key ? (t.flow ?? fromLegacyTitle(t.title)) : null; // prettier-ignore
    return s ? [{ s, open: t.status !== "done" }] : [];
  });
  const open = states.find((x) => x.open)?.s;
  const opened = failed.reopened ? `; the issue was closed and is reopened on GitHub` : "";
  const call = `{op:"flow", issue:${issueArg(key)}, to:"${FAILED}"}`;
  if (open && !allowedMoves(open).includes(FAILED))
    return `${opened}; ${issueLabel(key)} is at ${where(open)} on the board, and ${DISPLAY_NAMES[FAILED]} is no move from there.`;
  const from = open ? where(open) : states.some((x) => x.s.at === DONE) ? DISPLAY_NAMES[DONE] : "no flow on the board"; // prettier-ignore
  return `${opened}; next: move ${issueLabel(key)} from ${from} to ${DISPLAY_NAMES[FAILED]} with ${call}`;
}
