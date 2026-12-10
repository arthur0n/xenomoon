// The stuck label of a project, shared by the hub list (hub-rows.js) and the project header
// (through ui/app/src/core/format.js). Pure, no DOM.

/** "stuck since HH:MM" (24-hour, local time of `since`, #130), the one text of the hub row and the
 * project header; plain "stuck" when `since` is missing or not a time. `timeZone` is for tests.
 * @param {string | undefined} since ISO time @param {string} [timeZone] @returns {string} */
export function stuckLabel(since, timeZone) {
  const t = since ? new Date(since) : null;
  if (!t || Number.isNaN(t.getTime())) return "stuck";
  const fmt = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  });
  return `stuck since ${fmt.format(t)}`;
}
