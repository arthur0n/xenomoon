// A sub-agent's file edit inside the MAIN checkout of a project built in worktrees (#125): the
// main checkout belongs to the owner, every change is built in the worktree `issuekit worktree <N>`
// makes beside it. One predicate for the in-process approver (session-permissions.js) and the
// PreToolUse hook (plugin/hooks/consequential-gate.mjs). Node builtins + ui/lib pure modules only:
// the hook imports this file, so never `ui/server/core/config.js`. It spawns git once (for a path
// inside the main checkout), as ui/lib/framework-remote.js, which the same hook imports, does.
// Stated limit: only the edit tools are judged; a Bash command that writes a file is not seen.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { readBranchModel } from "./branch-doctrine.js";
import { EDIT_TOOLS, realPathOr } from "./project-paths.js";
import { loadWorkspace } from "./workspace.js";

/** The refusal an edit of the main checkout gets. */
export const MAIN_CHECKOUT_EDIT_DENY =
  "This project builds each change in its own git worktree, and the main checkout belongs to the " +
  "owner: a sub-agent does not edit files in it. Build the issue in its worktree, made by " +
  "`issuekit worktree <N>` (it prints the folder), and edit the file there. Nothing was written.";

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

/** Is `target` at or below `root`? Both resolved. @param {string} target @param {string} root */
const within = (target, root) => target === root || target.startsWith(root + path.sep);

/** The real roots of the repo's LINKED worktrees: `git worktree list --porcelain -z` entries after
 * the first (the main worktree), skipping `bare` and `prunable` ones (git-worktree(1), git 2.51,
 * "Porcelain Format": one attribute per NUL-terminated line, an empty line ends an entry). GIT_*
 * variables are dropped so an inherited GIT_DIR cannot redirect the call. A git error gives none.
 * @param {string} dir @returns {string[]} */
function linkedWorktreeRoots(dir) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  const r = spawnSync("git", ["-C", dir, "worktree", "list", "--porcelain", "-z"], { encoding: "utf8", env }); // prettier-ignore
  if (r.status !== 0 || typeof r.stdout !== "string") return [];
  /** @type {string[]} */ const roots = [];
  const blocks = r.stdout.split("\0\0").map((b) => b.split("\0").filter(Boolean));
  for (const lines of blocks.slice(1)) {
    const wt = lines.find((l) => l.startsWith("worktree "));
    if (!wt || lines.some((l) => l === "bare" || l === "prunable" || l.startsWith("prunable ")))
      continue;
    const real = realPathOr(wt.slice("worktree ".length), () => "", realpathSync.native);
    if (real) roots.push(real);
  }
  return roots;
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
