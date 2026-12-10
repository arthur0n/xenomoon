// A sub-agent's file edit inside the MAIN checkout of a project built in worktrees (#125): the
// main checkout belongs to the owner, every change is built in the worktree `issuekit worktree <N>`
// makes beside it. One predicate for the in-process approver (session-permissions.js) and the
// PreToolUse hook (plugin/hooks/consequential-gate.mjs). Node builtins + ui/lib pure modules only:
// the hook imports this file, so never `ui/server/core/config.js`. It spawns git once (for a path
// inside the main checkout), as ui/lib/framework-remote.js, which the same hook imports, does.
// Stated limit: only the edit tools are judged; a Bash command that writes a file is not seen.
import { realpathSync } from "node:fs";
import path from "node:path";
import { readBranchModel } from "./branch-doctrine.js";
import { linkedWorktreeRoots, within } from "./linked-worktrees.js";
import { EDIT_TOOLS, realPathOr } from "./project-paths.js";
import { loadWorkspace } from "./workspace.js";

/** The refusal an edit of the main checkout gets. */
export const MAIN_CHECKOUT_EDIT_DENY =
  "This project builds each change in its own folder (a git worktree), and the repo's own folder " +
  "belongs to the owner, whatever branch it is on: a sub-agent does not edit files in it. Build the " +
  "issue in its folder, made by `issuekit worktree <N>` (it prints the path; `--branch <name>` for a " +
  "branch that exists), and edit the file there. Nothing was written.";

/** `p` (absolute) with symlinks resolved as far as the disk allows: the real path of its nearest
 * existing ancestor plus the part that does not exist yet. The native resolver also returns the
 * on-disk case on a case-insensitive disk. @param {string} p @returns {string} */
function realAsFarAsExists(p) {
  let head = p;
  let tail = "";
  for (;;) {
    const got = realPathOr(head, () => "", realpathSync.native);
    if (got) return path.join(got, tail);
    const up = path.dirname(head);
    if (up === head) return p;
    tail = path.join(path.basename(head), tail);
    head = up;
  }
}

/** The main checkouts of the project: each child repo of a workspace parent (the parent itself is
 * no git repo, #140), else projectDir. A manifest that cannot be read keeps projectDir, so the
 * guard never fails open. @param {string} projectDir @returns {string[]} */
function mainCheckouts(projectDir) {
  try {
    const ws = loadWorkspace(projectDir);
    if (ws) return ws.repos.map((r) => r.dir);
  } catch {
    /* broken manifest: judge projectDir as one checkout */
  }
  return [projectDir];
}

/** Is the resolved `target` inside one of the project's main checkouts, and not inside a registered
 * linked worktree nested under it? @param {string} projectDir @param {string} target */
function inMainCheckout(projectDir, target) {
  for (const dir of mainCheckouts(projectDir)) {
    const root = realAsFarAsExists(path.normalize(dir));
    if (!within(target, root)) continue;
    return !linkedWorktreeRoots(root).some((w) => w !== root && within(target, w));
  }
  return false;
}

/**
 * The deny message for a sub-agent's edit of a file in the main checkout of a project built in
 * worktrees, or null when the edit may go on. The main checkout is `projectDir` (the session's
 * cwd is the main checkout). Null for: the main loop, a tool outside EDIT_TOOLS, no recorded way
 * of working or one not built in worktrees, a path outside the project (a sibling worktree, the
 * plugin), anything under `<projectDir>/.xenomoon/`, and a file inside a registered linked worktree
 * nested under the main checkout. A symlink is judged by its real target.
 * A relative path resolves against `cwd` (default: projectDir).
 * @param {{ toolName: string, filePath: unknown, projectDir: string, isSubagent: boolean, cwd?: string }} call
 * @returns {string | null}
 */
export function mainCheckoutEditDeny({ toolName, filePath, projectDir, isSubagent, cwd }) {
  if (!isSubagent || !EDIT_TOOLS.has(toolName)) return null;
  if (typeof filePath !== "string" || !filePath || filePath.includes("\0")) return null;
  if (typeof projectDir !== "string" || !path.isAbsolute(projectDir)) return null;
  if (readBranchModel(projectDir)?.worktrees !== true) return null;
  const project = realAsFarAsExists(path.normalize(projectDir));
  const base = typeof cwd === "string" && path.isAbsolute(cwd) ? cwd : projectDir;
  const target = realAsFarAsExists(path.resolve(base, filePath));
  if (!within(target, project)) return null;
  if (within(target, path.join(project, ".xenomoon"))) return null;
  return inMainCheckout(projectDir, target) ? MAIN_CHECKOUT_EDIT_DENY : null;
}
