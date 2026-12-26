// The How far stop of an issue (#278): the stop its flow saved when it entered Contract
// (FlowState.howFar), and its open How far card. Pure, board lists only, so the contract check
// (ui/server/cli/issuekit-record.js) and the task store (tasks-store.howfar.js) read the same.
import { findOpenFlow, flowIssueOf } from "./flow-key.js";
import { presetFields, samePreset } from "./question-preset.js";
import { STOP_LABELS } from "./stop-points.js";

/** @typedef {import("./types.js").Task} Task */
/** @typedef {import("./stop-points.js").StopId} StopId */

/** The stop the flow of issue `key` saved at Contract: its open flow's, else the last flow task's
 * of that issue (a Done one); null when none saved one, or it is no stop id.
 * @param {Task[]} list @param {string | undefined} key the issue's board key (`12`, `x#12`)
 * @returns {StopId | null} */
export function savedStop(list, key) {
  if (!key) return null;
  let flow = findOpenFlow(list, key);
  for (let i = list.length - 1; !flow && i >= 0; i -= 1) {
    const t = list[i];
    if (t?.kind === "flow" && flowIssueOf(t) === key) flow = t;
  }
  const stop = flow?.flow?.howFar;
  return typeof stop === "string" && Object.hasOwn(STOP_LABELS, stop) ? stop : null;
}

/** The open, unanswered How far card of this repo and issue, or undefined.
 * @param {Task[]} list @param {{ repo: string, issue: number | string }} want
 * @returns {Task | undefined} */
export function openHowFarCard(list, want) {
  const key = presetFields({ preset: "how-far", ...want });
  if (!key.repo || key.issue === undefined) return undefined;
  return list.find(
    (t) => t.kind === "question" && t.status !== "done" && t.answer == null && samePreset(t, key),
  );
}
