// The store write of an issue's proof run (#241), for server code only: no tasks-tool op reaches
// it. It goes through writeFlowRecord, so only an OPEN flow task is written, and only at a proof
// state (an issue that moved on meanwhile keeps its board as it is).
import { writeFlowRecord } from "./tasks-store.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { PROOF_STATES, startOn } from "./proof-run.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").ProofRun} ProofRun */
/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {{ state: FlowState, list: Task[] } | { error: string }} RunWrite */

/** Set the run of the issue's open flow task to what `fn` makes of the current one, at a proof
 * state only. @param {string | number} issue @param {(run: ProofRun | undefined) => ProofRun}
 * fn @returns {RunWrite} */
export function writeProofRun(issue, fn) {
  return writeFlowRecord(issue, (flow) =>
    PROOF_STATES.includes(flow.at)
      ? { state: { ...flow, proofRun: fn(flow.proofRun) } }
      : {
          error: `${issueLabel(issue)} is no longer at a proof state; its proof run was not written.`,
        },
  );
}

/** One start of the proof of `issue`, to session `session` at ISO time `now`, checked and counted
 * in one write on the current board (startOn): refused past PROOF_TRIES starts or while another
 * session in `works` holds the run, or (with `isLive`) while another live session holds the issue
 * (#271). Every start goes through it before its words are sent: the Publish answer, the reminder,
 * the hub. @param {string | number} issue
 * @param {string | undefined} session @param {string} now
 * @param {(key: string) => boolean} [works] @param {(key: string) => boolean} [isLive]
 * @returns {RunWrite} */
export const recordProofStart = (issue, session, now, works, isLive) =>
  writeFlowRecord(issue, (flow) => startOn(flow, session, now, works, isLive));
