// The hub row's `weekly` link (#203, #258): the GitHub page of a webapp project's open issues
// labelled weekly-health, where its weekly-health workflow keeps its one report. Shown only when
// the check is on the project's main branch: both files are in `origin/<default branch>` as git
// last fetched it (`git ls-tree`, no network; the default branch from ui/lib/git-branches.js).
// Built from the project's git origin with no token; read once per project (a changed origin, a
// merge or a fetch shows after a hub restart). null when the project is not a webapp project,
// its origin is no GitHub repo, or the check is not on its main branch.
import { repoFromUrl, runGit } from "../../../lib/framework-remote.js";
import { projectDefaultBranch } from "../../../lib/git-branches.js";
import { LABEL, WEEKLY_FILES } from "../../cli/weekly-health.js";

/** @typedef {import("../../../lib/framework-remote.js").GitRunner} GitRunner */

/** The open weekly-health issues of the GitHub repo an origin URL names, or null for another host.
 * @param {string} origin @returns {string | null} */
export function weeklyUrl(origin) {
  if (!/(?:^|[@/])github\.com[:/]/i.test(origin.trim())) return null;
  const repo = repoFromUrl(origin);
  if (repo === null) return null;
  const query = encodeURIComponent(`is:issue is:open label:${LABEL}`);
  return `https://github.com/${repo}/issues?q=${query}`;
}

/** True when both weekly files are on `origin/<branch>`. `git ls-tree --name-only <tree> -- <paths>`
 * prints each given path that exists in the tree, from the top, and skips the missing ones.
 * @param {GitRunner} run @param {string} dir @param {string | null} branch @returns {boolean} */
function onMainBranch(run, dir, branch) {
  if (!branch) return false;
  const r = run(dir, ["ls-tree", "--name-only", `origin/${branch}`, "--", ...WEEKLY_FILES]);
  const found = r.stdout.split("\n").map((l) => l.trim());
  return r.status === 0 && WEEKLY_FILES.every((f) => found.includes(f));
}

/** A `weeklyOf(dir, domain)` that reads each project once and keeps the answer.
 * @param {{ run?: GitRunner, defaultBranch?: (dir: string) => string | null }} [deps]
 * @returns {(dir: string, domain: string | null) => string | null} */
export function makeWeeklyLink({ run = runGit, defaultBranch = projectDefaultBranch } = {}) {
  /** @type {Map<string, string | null>} */
  const byDir = new Map();
  return (dir, domain) => {
    if (domain !== "webapp") return null;
    const known = byDir.get(dir);
    if (known !== undefined) return known;
    const r = run(dir, ["remote", "get-url", "origin"]);
    const url = r.status === 0 ? weeklyUrl(r.stdout) : null;
    const link = url && onMainBranch(run, dir, defaultBranch(dir)) ? url : null;
    byDir.set(dir, link);
    return link;
  };
}
