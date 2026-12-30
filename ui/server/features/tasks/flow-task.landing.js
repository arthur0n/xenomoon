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

/** Opens the line of a flow task's note that says what a merged change left behind (#320). */
export const LEFT_NOTE = "Cleanup left: ";

/** The note a move leaves on its task, undefined when it does not change. A move out of Publish
 * writes the leftovers line anew: the publish tool's own (`said`), else what the Publish check let
 * pass (`dropped`), else none; the words of others in the note stay.
 * @param {string | undefined} from the step left @param {string | undefined} was @param {string | undefined} said the move's own note
 * @param {string | undefined} dropped @returns {string | undefined} */
export function moveNote(from, was = "", said, dropped) {
  if (from !== "publish") return said?.slice(0, 500);
  const tools = said?.startsWith(LEFT_NOTE);
  const words = tools ? undefined : said;
  const others = was.split("\n").filter((l) => !l.startsWith(LEFT_NOTE)).join("\n"); // prettier-ignore
  const left = tools ? said : dropped && LEFT_NOTE + dropped;
  const note = [words ?? others, left].flatMap((t) => (t ? [t.slice(0, 500)] : [])).join("\n");
  return said === undefined && note === was ? undefined : note;
}

/**
 * The result of a move with its `landing` (and `outside`, the commit of an outside landing): set to
 * what the check saw, else both dropped when the move goes back before Proof, else unchanged. The
 * steps the landing skipped (#340, `skippedSteps`) are set with it when there are some, and never
 * cleared here: they stay through Proof → Fix → Proof.
 * @template {{ state?: FlowState }} R @param {R} res @param {"merged" | undefined} landing
 * @param {import("./flow-task.outside.js").OutsideRecord} [outside] one commit, or one per repo (#198)
 * @param {string[]} [skippedSteps] @returns {R}
 */
export function withLanding(res, landing, outside, skippedSteps) {
  const s = res.state;
  if (!s) return res;
  const skipped = skippedSteps?.length ? { skippedSteps } : {};
  if (landing) return { ...res, state: { ...s, landing, ...(outside ? { outside } : {}), ...skipped } }; // prettier-ignore
  if ((!s.landing && !s.outside) || !BEFORE_LANDING.has(s.at)) return res;
  const state = { ...s };
  delete state.landing;
  delete state.outside;
  return { ...res, state };
}
