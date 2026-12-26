// The one place a tool reads an issue it is given (#265): resolveIssue against the board AND the
// project's repo names (ownListRepos), so in a multi-repo project whose repos keep their own issue
// lists a repo key `x#12` is taken, and is never refused as "not a multi-repo project".
import { PROJECT_DIR } from "../core/config.js";
import { ownListRepoNames } from "../../lib/github-context.js";
import { resolveIssue } from "../../lib/issue-ref.js";
import { readTasks } from "../features/tasks/tasks-store.js";

/** @typedef {import("../../lib/types.js").Task} Task */
/** Tests only: the repo names the tools resolve with (the project folder is fixed at import).
 * @typedef {{ repos?: string[] }} ToolIssueOverride */

/** @type {ToolIssueOverride | null} */
let override = null;

/** Tests only: set (or clear, with null) the repos the tools resolve with.
 * @param {ToolIssueOverride | null} o */
export function setToolIssueForTests(o) {
  override = o;
}

/** Where a tool reads an issue beside the board: `repos`, the project's repo names with their own
 * issue lists (none: a one-repo project, or a manifest or settings that cannot be read).
 * @returns {{ repos: string[] }} */
export const toolIssueScope = () => ({
  repos: override?.repos ?? ownListRepoNames(PROJECT_DIR),
});

/** The issue `raw` read by a tool: resolveIssue with `board` (default: the board on disk) and
 * toolIssueScope. @param {string | number | null | undefined} raw @param {Task[]} [board]
 * @returns {import("../../lib/issue-ref.js").IssueResolution} */
export function resolveToolIssue(raw, board) {
  return resolveIssue(raw, { board: board ?? readTasks(), ...toolIssueScope() });
}
