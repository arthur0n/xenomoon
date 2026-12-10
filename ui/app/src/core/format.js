// Pure display formatters shared by the reducer, the activity log, and the
// approval cards. No DOM and no browser globals — safe to import anywhere,
// including the node-run reducer.check.js. (Lives apart from activity-log.js,
// which pulls in browser-only modules, so the reducer can stay node-runnable.)

/** The error line every Save shows when its request fails (no answer from the project server). */
export const SAVE_FAILED = "Save failed. Stop and start this project in the hub, then try again.";

/** Tool name -> log "kind" (drives the verb-pill color and the filter chips).
 * @type {Record<string, string>} */
export const VERB_KIND = {
  Read: "read",
  Glob: "read",
  Grep: "read",
  Write: "write",
  Edit: "edit",
  MultiEdit: "edit",
  NotebookEdit: "edit",
  Bash: "bash",
  Task: "task",
  Agent: "task",
  Skill: "task",
};

// Display-only: drop leading VAR=value && assignments from commands — the
// meaning starts after them (logs keep the full command).
/** @param {string} t @returns {string} */
export const stripEnvPrefix = (t) => t.replace(/^(?:\w+=\S+\s*&&\s*)+/, "");

/** The single most informative field of a tool call, for the activity log.
 * @param {import("../../../lib/types.js").ToolInput} [input] @returns {string} */
export const toolDetail = (input) =>
  input?.file_path ??
  (input?.command ? stripEnvPrefix(input.command) : null) ??
  input?.pattern ??
  input?.skill ??
  input?.title ??
  (input ? JSON.stringify(input).slice(0, 120) : "");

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
