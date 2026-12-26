// The sync hold on a flow (#151 row 13). The install leaves `<project>/.xenomoon/sync-hold.json`
// when a branch could not be brought level with its remote (ui/lib/repo-sync.js); while it is
// there no flow starts past Screening and no open flow moves. The owner's go removes the file
// (clearSyncHold). The owner's pause (pause.js, #159) holds harder: no start at all, no move.
// Pure: the caller passes the hold file's path and the pause's `since`; this module reads no disk.
import { pauseRefusal } from "./pause.js";
import { issueLabel } from "../../../lib/issue-ref.js";

/** The refusal of every start and move while the owner's pause is there (rules.paused = its
 * `since`), or undefined. Checked before the sync hold: the owner's pause is the wider hold, and
 * the owner's go on the sync hold does not end it. @param {{ paused?: string | null }} rules
 * @returns {string | undefined} */
export const pauseHoldRefusal = (rules) =>
  rules.paused ? pauseRefusal('op "flow"', rules.paused) : undefined;

/** The refusal of a start or move under the sync hold, or undefined when it may go on: no hold,
 * or a new flow started at Screening.
 * @param {string} issue @param {boolean} open the issue has an open flow (this is a move)
 * @param {string | undefined} to @param {{ syncHold?: string | null }} rules
 * @returns {string | undefined} */
export function syncHoldRefusal(issue, open, to, rules) {
  if (!rules.syncHold) return undefined;
  if (!open && (to == null || to === "screening")) return undefined;
  return (
    `op "flow" refused: the sync hold ${rules.syncHold} is present — a branch of the project is ` +
    `not level with its remote. ${issueLabel(issue)} cannot start or move past Screening until the owner ` +
    `has seen the list and said go; the owner's go clears the hold.`
  );
}

/** The hold that refuses a start or move, or undefined: the owner's pause first, then the sync
 * hold. @param {string} issue @param {boolean} open @param {string | undefined} to
 * @param {{ syncHold?: string | null, paused?: string | null }} rules @returns {string | undefined} */
export const flowHoldRefusal = (issue, open, to, rules) =>
  pauseHoldRefusal(rules) ?? syncHoldRefusal(issue, open, to, rules);
