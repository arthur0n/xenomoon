// The proof run across a move (#241, proof-run.js), with no imports so the flow machine can read it.

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

/** The states a proof run lives in. */
export const PROOF_STATES = Object.freeze(["proof", "waiting-proof"]);
/** The states that keep only the notice of a run (the way to Fix). */
const NOTICE_KEEPS = new Set(["fix", "proof-failed"]);

/** The states whose move to Proof failed is an agent's failed proof (Done: one recorded on the
 * closed issue, #232); the owner's own pick on a wait card and a wait's return raise nothing. */
const FAILS_FROM = new Set(["proof", "done"]);

/** The laptop notice of a failed proof (#241): a message, nothing to answer. A repo key `x#12`
 * (#265) is shown as it is (issueLabel's rule, kept here without the import). @param {string} issue */
export const failedNotice = (issue) => `${String(issue).includes("#") ? issue : `#${issue}`}: the proof failed, it goes to Fix. No answer needed.`; // prettier-ignore

/** `next` with the notice of a failed proof when the move from `before` (none: a task that starts at
 * Proof failed) is a failed proof (FAILS_FROM), raised at ISO time `now`: one per failure, a new
 * `at` each, kept during Fix by proofRunCarry. Else `next` unchanged.
 * @param {FlowState | undefined} before @param {FlowState} next @param {string} now @returns {FlowState} */
export function withFailNotice(before, next, now) {
  if (next.at !== "proof-failed" || (before && !FAILS_FROM.has(before.at))) return next;
  return { ...next, proofRun: { tries: 0, notice: { at: now, text: failedNotice(next.issue) } } };
}

/** The run across a move from `state` to `to`, set on `next`: kept whole inside the proof states,
 * only its notice into Fix or Proof failed (also Fix → Fix), dropped by every other move.
 * @param {FlowState} state @param {string} to @param {FlowState} next */
export function proofRunCarry(state, to, next) {
  const run = state.proofRun;
  delete next.proofRun;
  if (!run) return;
  if (PROOF_STATES.includes(state.at) && PROOF_STATES.includes(to)) next.proofRun = run;
  else if (NOTICE_KEEPS.has(to) && run.notice) next.proofRun = { tries: 0, notice: run.notice };
}
