// The registered LINKED git worktrees of a repo, and which workspace child a path's linked worktree
// belongs to. One home for main-checkout-edit.js (the edit guard, #125) and issuekit's
// `codeFolder` (a sibling worktree `parent/acme-api-12` of a one-child workspace is its own code
// folder, not the main checkout). Node builtins + ui/lib pure modules only: the PreToolUse hook
// imports this through main-checkout-edit.js, so never `ui/server/core/config.js`.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { realPathOr } from "./project-paths.js";

/** Is `target` at or below `root`? Both resolved. @param {string} target @param {string} root */
export const within = (target, root) => target === root || target.startsWith(root + path.sep);

/** The real roots of the repo's LINKED worktrees: `git worktree list --porcelain -z` entries after
 * the first (the main worktree), skipping `bare` and `prunable` ones (git-worktree(1), git 2.51,
 * "Porcelain Format": one attribute per NUL-terminated line, an empty line ends an entry). GIT_*
 * variables are dropped so an inherited GIT_DIR cannot redirect the call. A git error gives none.
 * @param {string} dir @returns {string[]} */
export function linkedWorktreeRoots(dir) {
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

/** The child repo of the workspace whose registered linked worktree holds `p`, or null. Runs git
 * once per child whose folder exists. Real paths are compared (macOS /var → /private/var).
 * @template {{ dir: string }} R @param {{ repos: R[] }} ws @param {string} p @returns {R | null} */
export function worktreeChild(ws, p) {
  const target = realPathOr(p, (x) => path.resolve(x), realpathSync.native);
  for (const r of ws.repos) {
    const main = realPathOr(r.dir, () => "", realpathSync.native);
    if (!main) continue;
    if (linkedWorktreeRoots(main).some((w) => w !== main && within(target, w))) return r;
  }
  return null;
}
