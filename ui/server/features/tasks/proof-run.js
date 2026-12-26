// The proof run (#241): one record on the flow task of an issue whose proof an agent started (the
// Publish answer, the end-of-turn reminder or the hub): the session it went to, how many starts,
// the last start, and the notice once one was raised. It lives between Proof and Waiting for the
// proof; an exit to Fix (or Proof failed, on the way to Fix) keeps only the notice; every other move
// clears it (proof-run.carry.js, from flow-machine.js enter). The reminder and the hub read it first.
import { PROOF_STATES } from "./proof-run.carry.js";
import { outsideList } from "./flow-task.outside.js";
import { heldByOther, isOpenFlow } from "../../../lib/flow-key.js";
import { issueArg, issueLabel } from "../../../lib/issue-ref.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").ProofRun} ProofRun */

export { PROOF_STATES };
/** Starts in total, then nothing starts the proof again and one notice is raised. */
export const PROOF_TRIES = 3;
/** How long a hub-built proof sits with no move before the hub starts it. */
export const PROOF_QUIET_MS = 5 * 60_000;

/** The tries of a run (0 with none). @param {ProofRun | undefined} run */
export const triesOf = (run) => (typeof run?.tries === "number" ? run.tries : 0);

/** A proof built in the hub: an open flow at Waiting for the proof, or at Proof with no outside
 * landing (an outside one is the landing loop's own, #191). @param {Task} t */
export function hubProofDue(t) {
  const f = t.flow;
  if (!isOpenFlow(t) || !f) return false;
  return f.at === "waiting-proof" || (f.at === "proof" && !outsideList(f).length);
}

/**
 * Whether an agent may start the proof of board task `t` now (the reminder and the hub read it
 * first): undefined when `t` is not at a proof state; false after PROOF_TRIES starts, or while the
 * session holding the run still works (`works`, given its key; a session that is gone does not
 * hold it); true otherwise.
 * @param {Task} t @param {(key: string) => boolean} [works] @returns {boolean | undefined}
 */
export function proofStartable(t, works) {
  const f = t.flow;
  if (!f || !PROOF_STATES.includes(f.at)) return undefined;
  const run = f.proofRun;
  if (triesOf(run) >= PROOF_TRIES) return false;
  return !(run?.session && works?.(run.session));
}

/** The run after one more start, to `session` at ISO time `now`. @param {ProofRun | undefined} run
 * @param {string | undefined} session @param {string} now @returns {ProofRun} */
export const withStart = (run, session, now) => ({
  ...(run?.notice ? { notice: run.notice } : {}),
  tries: triesOf(run) + 1,
  at: now,
  ...(session ? { session } : {}),
});

/** The words of a start refused because another live session holds the issue (#271): the delivery
 * reads them to skip the issue this round. */
export const HELD_START = "is held by another live session";

/** One start checked and counted on `flow` (the one check-and-write, recordProofStart): refused off
 * a proof state, after PROOF_TRIES starts, while another session holding the run works, or (with
 * `isLive`) when another live session than `session` holds the issue (#271, heldByOther).
 * @param {FlowState} flow @param {string | undefined} session @param {string} now
 * @param {(key: string) => boolean} [works] @param {(key: string) => boolean} [isLive]
 * @returns {{ state: FlowState } | { error: string }} */
export function startOn(flow, session, now, works, isLive) {
  const task = /** @type {Task} */ (/** @type {unknown} */ ({ kind: "flow", status: "in_progress", flow })); // prettier-ignore
  if (isLive && heldByOther([task], flow.issue, session, isLive))
    return { error: `${issueLabel(flow.issue)} ${HELD_START}; the proof was not started.` };
  const ok = proofStartable(/** @type {Task} */ ({ flow }), works);
  if (ok === undefined) return { error: `${issueLabel(flow.issue)} is no longer at a proof state; the proof was not started.` }; // prettier-ignore
  if (!ok) return { error: `${issueLabel(flow.issue)}: the proof may not start now (${PROOF_TRIES} starts made, or the session that holds it still works); nothing was sent.` }; // prettier-ignore
  return { state: { ...flow, proofRun: withStart(flow.proofRun, session, now) } };
}

/** The notice of a proof that did not end after PROOF_TRIES starts. @param {string} issue */
export const stoppedNotice = (issue) =>
  `${issueLabel(issue)}: the proof did not end after ${PROOF_TRIES} starts; nothing starts it again. No answer needed.`; // prettier-ignore

/** The end-of-turn reminder's start of a hub-built proof (#241): its words, or undefined for any
 * other task (an outside landing keeps the reminder's plain words). @param {Task} t */
export const proofNudge = (t) =>
  hubProofDue(t) ? `[System] ${proofStartText(/** @type {FlowState} */ (t.flow))}` : undefined;

/** The words that start a hub-built proof, for the Publish answer, the reminder and the hub's turn:
 * from Waiting for the proof, the move to Proof first. @param {FlowState} flow @returns {string} */
export function proofStartText(flow) {
  const n = flow.issue;
  const waiting = flow.at === "waiting-proof";
  const run = `run Proof for ${issueLabel(n)} as plugin/docs/flow/proof.md says, on the merged work, with no question to the owner except the go-live card of proof.md.`; // prettier-ignore
  return [
    `Start the proof now: ${issueLabel(n)} is merged and at ${waiting ? "Waiting for the proof" : "Proof"}; the proof does not wait for the owner.`, // prettier-ignore
    waiting
      ? `Move ${issueLabel(n)} to Proof ({op:"flow", issue:${issueArg(n)}, to:"proof"}), then ${run}`
      : `Now ${run}`,
    `Works: write the result, close the GitHub issue and move ${issueLabel(n)} to Done; say it in the report. Does not work, or only part of it: move it to Proof failed with what is missing.`, // prettier-ignore
  ].join("\n");
}
