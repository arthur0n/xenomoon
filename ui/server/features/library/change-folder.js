// The folder a change for issue N is written in (#76): where `issuekit worktree N` builds it
// (`buildPlace`, issuekit-worktree.js) — the registered linked worktree `<repo>-<N>`, or, under a
// way without worktrees, the repo's own folder when it is on the issue's work. In a workspace
// project the repos are its child repos, else the project folder itself.
import { realpathSync } from "node:fs";
import { linkedWorktreeRoots } from "../../../lib/linked-worktrees.js";
import { realPathOr } from "../../../lib/project-paths.js";
import { loadWorkspace } from "../../../lib/workspace.js";
import { gitRunIn } from "../../cli/issuekit-checkout.js";
import { prTarget } from "../../cli/issuekit-plumb.js";
import { branchDoctrine } from "../../cli/issuekit-push.js";
import { buildPlace, issueBranchStart, worktreePath } from "../../cli/issuekit-worktree.js";

/** `dir`: the change folder, or null; `why`: when null, what is missing and what to do.
 * @typedef {{ dir: string | null, why: string }} ChangeFolder */

/** Real path of `p`, or "" when it does not exist. @param {string} p */
const realOrEmpty = (p) => realPathOr(p, () => "", realpathSync.native);

/** @param {string | number} issue */
const makeWorktree = (issue) =>
  `issue ${issue} has no worktree: make it with \`issuekit worktree ${issue}\`, then land again`;

/**
 * Issue `issue`'s change folder in the repo whose main checkout is `main` (a real path). A repo
 * key `x#12` (#265) has the folder `<main>-x-12`, named as its branch is (`issueNamePart`).
 * @param {string} main @param {string | number} issue @returns {ChangeFolder}
 */
function repoChangeFolder(main, issue) {
  const wt = realOrEmpty(worktreePath(main, issue));
  if (wt && linkedWorktreeRoots(main).includes(wt)) return { dir: wt, why: "" };
  const ways = branchDoctrine(main);
  const place = ways ? buildPlace(ways) : "worktree";
  if (!ways || place === "worktree") return { dir: null, why: makeWorktree(issue) };
  const sym = gitRunIn(main)(["symbolic-ref", "-q", "--short", "HEAD"]);
  const on = sym.status === 0 ? sym.out.trim() : "";
  const want = place === "branch" ? issueBranchStart(issue, main) : prTarget({}, ways);
  if (on && (place === "branch" ? on.startsWith(want) : on === want)) return { dir: main, why: "" };
  const now = on ? `is on ${on}` : "has a detached HEAD";
  const goal = place === "branch" ? `issue ${issue}'s branch (${want}…)` : want;
  const how = place === "branch" ? ` (\`issuekit worktree ${issue}\` makes it there when it does not exist)` : ""; // prettier-ignore
  return {
    dir: null,
    why: `this project builds without worktrees, in the repo's own folder ${main}, and that folder ${now}, not ${goal}: switch the repo's folder to ${goal}${how}, then land again`,
  };
}

/** One repo's change folder: `name` is the workspace child's name, null in a project without a
 * workspace (one repo, the project folder). @typedef {ChangeFolder & { name: string | null }} RepoFolder */

/**
 * Issue `issue`'s change folder in each repo of the project (a workspace's children, else the
 * project folder); a repo whose folder does not exist is left out. THROWS on a broken manifest.
 * @param {string} projectDir @param {string | number} issue @returns {RepoFolder[]}
 */
export function repoChangeFolders(projectDir, issue) {
  const ws = loadWorkspace(projectDir);
  const repos = ws ? ws.repos : [{ name: null, dir: projectDir }];
  return repos.flatMap((r) => {
    const main = realOrEmpty(r.dir);
    return main ? [{ name: r.name, ...repoChangeFolder(main, issue) }] : [];
  });
}

/**
 * Issue `issue`'s change folder and, without one, why. Null when there is none, and when two repos
 * of a workspace each have one (which repo the change is in is not known; nothing guesses).
 * THROWS on a broken workspace manifest (`loadWorkspace`).
 * @param {string} projectDir @param {string | number} issue @returns {ChangeFolder}
 */
export function changeFolder(projectDir, issue) {
  const each = repoChangeFolders(projectDir, issue).map(({ dir, why }) => ({ dir, why }));
  const found = each.filter((f) => f.dir);
  if (found.length === 1) return found[0] ?? { dir: null, why: "" };
  if (found.length > 1)
    return { dir: null, why: `issue ${issue} has a change folder in more than one repo (${found.map((f) => f.dir).join(", ")}); which one the change is in is not known` }; // prettier-ignore
  return { dir: null, why: [...new Set(each.map((f) => f.why))].join("; ") || makeWorktree(issue) };
}

/** The real path of issue `issue`'s change folder, or null (`changeFolder`).
 * @param {string} projectDir @param {string | number} issue @returns {string | null} */
export const changeDirFor = (projectDir, issue) => changeFolder(projectDir, issue).dir;
