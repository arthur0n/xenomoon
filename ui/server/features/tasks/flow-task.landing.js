// What the board keeps of a landing (#155): the Publish → Waiting for the proof check's pass says
// what it saw land (publish-check.js landingOf) and the move records it as `landing` on the flow
// state; an outside landing (#191) also keeps its commit as `outside`. Both stay through Waiting for
// the proof, Proof, Proof failed and Done; a move back to a step before Proof (Fix, Design, or a
// held Ready state) clears them. Pure.
import { STEP_IDS } from "./flow-machine.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

/** The states a move back from the landing can reach: every step before Proof and the Ready holds. */
const BEFORE_LANDING = new Set([
  ...STEP_IDS.slice(0, STEP_IDS.indexOf("proof")),
  "ready-not-committed",
  "ready-not-published",
]);

/**
 * The result of a move with its `landing` (and `outside`, the commit of an outside landing): set to
 * what the check saw, else both dropped when the move goes back before Proof, else unchanged.
 * @template {{ state?: FlowState }} R @param {R} res @param {"merged" | undefined} landing
 * @param {import("./flow-task.outside.js").OutsideRecord} [outside] one commit, or one per repo (#198) @returns {R}
 */
export function withLanding(res, landing, outside) {
  const s = res.state;
  if (!s) return res;
  if (landing) return { ...res, state: { ...s, landing, ...(outside ? { outside } : {}) } };
  if ((!s.landing && !s.outside) || !BEFORE_LANDING.has(s.at)) return res;
  const state = { ...s };
  delete state.landing;
  delete state.outside;
  return { ...res, state };
}
