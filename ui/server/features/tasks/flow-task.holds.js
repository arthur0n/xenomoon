// The sync hold on a flow (#151 row 13). The install leaves `<project>/.xenomoon/sync-hold.json`
// when a branch could not be brought level with its remote (ui/lib/repo-sync.js); while it is
// there no flow starts past Screening and no open flow moves. The owner's go removes the file
// (clearSyncHold). Pure: the caller passes the hold file's path, this module reads no disk.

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
    `not level with its remote. #${issue} cannot start or move past Screening until the owner ` +
    `has seen the list and said go; the owner's go clears the hold.`
  );
}
