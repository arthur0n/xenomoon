// The folder a change for issue N is written in (#76): the registered linked worktree that
// `issuekit worktree N` makes beside a repo (`worktreePath`, issuekit-worktree.js). In a workspace
// project the repos are its child repos, else the project folder itself.
import { realpathSync } from "node:fs";
import { linkedWorktreeRoots } from "../../../lib/linked-worktrees.js";
import { realPathOr } from "../../../lib/project-paths.js";
import { loadWorkspace } from "../../../lib/workspace.js";
import { worktreePath } from "../../cli/issuekit-worktree.js";

/** Real path of `p`, or "" when it does not exist. @param {string} p */
const realOrEmpty = (p) => realPathOr(p, () => "", realpathSync.native);

/**
 * The real path of issue `issue`'s worktree: `<repo>-<issue>` beside a repo of the project, and
 * registered by git as a linked worktree of that repo. Null when there is none, and when two
 * repos of a workspace each have one (which repo the change is in is not known; nothing guesses).
 * THROWS on a broken workspace manifest (`loadWorkspace`).
 * @param {string} projectDir @param {number} issue @returns {string | null}
 */
export function changeDirFor(projectDir, issue) {
  const ws = loadWorkspace(projectDir);
  const repos = ws ? ws.repos.map((r) => r.dir) : [projectDir];
  /** @type {string[]} */
  const found = [];
  for (const dir of repos) {
    const main = realOrEmpty(dir);
    const want = main && realOrEmpty(worktreePath(main, issue));
    if (want && linkedWorktreeRoots(main).includes(want)) found.push(want);
  }
  return found.length === 1 ? (found[0] ?? null) : null;
}
