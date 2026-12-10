// The words of the hub's read-error notice, pure: its title and each error's line. Shared by the
// hub page (ui/app/src/pages/hub/HubNotices.jsx) and `xenomoon hub` (ui/server/cli/hub-print.js).

/** The notice title for `count` unreadable files. @param {number} count @returns {string} */
export function errorsTitle(count) {
  return `The hub could not read ${count === 1 ? "one file" : `${count} files`}`;
}

/** One hub error in words; the hub sends { file, reason } (server rows.js:34), anything else as JSON.
 * @param {unknown} err @returns {string} */
export function errorText(err) {
  const e = /** @type {{ file?: unknown, reason?: unknown }} */ (err ?? {});
  if (typeof e.file === "string" && typeof e.reason === "string") return `${e.file}: ${e.reason}`;
  return typeof err === "string" ? err : JSON.stringify(err);
}
