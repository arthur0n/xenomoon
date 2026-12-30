// The issuekit row of `npm run doctor` (#280, #343). doctor-checks.js gathers the facts (the
// shipped binary, what PATH resolves, the nearest .issuekit.json, the repo list); the row is pure.
// The install's own copies are the shipped CLI and the plugin's `bin/issuekit` wrapper, which a
// session puts first on PATH: PATH finding either is no "other copy".
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { shq } from "../../lib/shell.js";
import { parseJSON } from "../../lib/json.js";
import { loadWorkspace } from "../../lib/workspace.js";

/** Whether `dir` is the top folder of a project with several repos: its own
 * `.xenomoon/workspace.json` loads (a child folder is not: nothing walks up). A broken list
 * counts as no. @param {string} dir @returns {boolean} */
export function isWorkspaceTop(dir) {
  try {
    return loadWorkspace(dir) !== null;
  } catch {
    return false;
  }
}

/** Why a settings file cannot be read, or null when it reads. @param {string} file */
export function configError(file) {
  try {
    parseJSON(readFileSync(file, "utf8"));
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** @typedef {{ path: string, bound: boolean, error?: string }} RepoFact */

/** The repo list of `dir` with each repo's own .issuekit.json: found, missing or broken. Null
 * when `dir` has no list. @param {string} dir
 * @returns {{ repos: RepoFact[] } | { listError: string } | null} */
export function workspaceRepos(dir) {
  try {
    const ws = loadWorkspace(dir);
    if (!ws) return null;
    return {
      repos: ws.repos.map((r) => {
        const file = path.join(r.dir, ".issuekit.json");
        if (!existsSync(file)) return { path: r.path, bound: false };
        const error = configError(file);
        return error ? { path: r.path, bound: false, error } : { path: r.path, bound: true };
      }),
    };
  } catch (e) {
    return { listError: e instanceof Error ? e.message : String(e) };
  }
}

/** Whether PATH finds a copy that is not one of the install's own. @param {string | null} resolved
 * @param {string[]} ownCopies real paths @returns {boolean} */
export const isOtherCopy = (resolved, ownCopies) =>
  Boolean(resolved && ownCopies.length && !ownCopies.includes(resolved));

/** @typedef {{ issuekit: string, shipped: boolean, resolved: string | null, stale: boolean,
 *   config: string | null, projectDir: string, workspaceTop: boolean, configError?: string | null,
 *   repos?: RepoFact[], listError?: string, issuesRepo?: string | null }} IssuekitFacts
 * issuesRepo: the project's separate issue tracker (settings `github.issuesRepo`); issue verbs
 * go there from the settings alone, so no `.issuekit.json` is needed in a code repo. */

/** The repos part of a top folder's line; no init advice when the issues live in a separate
 * tracker. @param {RepoFact[]} repos @param {string} issuekit @param {string | null} issuesRepo */
function reposText(repos, issuekit, issuesRepo) {
  const parts = repos.map(
    (r) =>
    r.error ? `${r.path}: .issuekit.json is broken (${r.error})` : r.bound ? `${r.path} bound` : `${r.path} has no .issuekit.json`, // prettier-ignore
  );
  const unbound = issuesRepo ? [] : repos.filter((r) => !r.bound && !r.error);
  return `: ${parts.join(", ")}${unbound.length ? ` — run \`node ${shq(issuekit)} init\` in ${unbound.map((r) => r.path).join(", ")}` : ""}`; // prettier-ignore
}

/** The part of the line that names the separate tracker. @param {string | null} issuesRepo */
const trackerText = (issuesRepo) =>
  issuesRepo ? `; issues live in ${issuesRepo} (github.issuesRepo), where issue verbs go` : "";

/** The doctor row for issuekit. A missing or other binary wins; then a broken repo list; then the
 * top folder of a project with several repos, which needs no init (an init there pins no repo and
 * makes verbs run from it throw) and names each repo; then the bound / broken / unbound row.
 * @param {IssuekitFacts} f @returns {{ ok: boolean, hard: boolean, label: string }} */
export function issuekitRow(f) {
  const { issuekit, shipped, resolved, stale, config, projectDir, workspaceTop } = f;
  const onPath = resolved ? "" : ", not on PATH — agents get it from the plugin";
  if (!shipped)
    return { ok: false, hard: false, label: `issuekit MISSING at ${issuekit} — the orchestrator is told to use it for every issue operation; reinstall the framework` }; // prettier-ignore
  if (stale)
    // The fix is the shipped PATH, not the shared bin: `npm link` would take the machine-wide
    // `issuekit` from whichever install owns it now and change what every other project runs.
    return { ok: false, hard: false, label: `issuekit on PATH resolves to ${resolved}, NOT this framework's ${issuekit} — that copy may lack this version's verbs. Agents run the shipped copy by name, so this is informational: anything running \`issuekit …\` by hand should use \`node ${shq(issuekit)}\`. (\`npm link\` would capture the machine-wide bin for this install and change what every other install runs — \`xenomoon list\` shows who owns it. Do that only if you mean to.)` }; // prettier-ignore
  if (f.listError)
    return { ok: false, hard: false, label: `issuekit: the repo list .xenomoon/workspace.json is broken (${f.listError})` }; // prettier-ignore
  const issuesRepo = f.issuesRepo ?? null;
  const tracker = trackerText(issuesRepo);
  if (workspaceTop) {
    const repos = f.repos ?? [];
    // The repos counted are those of the repo list: a git worktree beside a repo is not one.
    const shape = repos.length === 1 ? "one repo: the top folder needs no init; the repo is set up on its own" : "several repos: the top folder needs no init; each repo is set up on its own"; // prettier-ignore
    return {
      ok: repos.every((r) => r.bound || (Boolean(issuesRepo) && !r.error)),
      hard: false,
      label: `issuekit shipped (top folder of a project with ${shape}${onPath}${tracker})${repos.length ? reposText(repos, issuekit, issuesRepo) : ""}`, // prettier-ignore
    };
  }
  if (config && f.configError)
    return { ok: false, hard: false, label: `issuekit: ${path.relative(projectDir, config)} is broken (${f.configError})` }; // prettier-ignore
  if (config)
    return { ok: true, hard: false, label: `issuekit ready (${path.relative(projectDir, config)} bound${onPath}${tracker})` }; // prettier-ignore
  if (issuesRepo)
    return { ok: true, hard: false, label: `issuekit ready (no .issuekit.json needed${onPath}${tracker}; code verbs use this checkout's remote)` }; // prettier-ignore
  // By the shipped path: a bare `issuekit` here may be another copy, and a DIFFERENT version
  // writing this project's .issuekit.json is how the binding ends up in a shape this framework
  // does not read.
  return { ok: false, hard: false, label: `issuekit shipped but the project has no .issuekit.json — run \`node ${shq(issuekit)} init\` in the project once, or issue verbs fall back to the cwd remote` }; // prettier-ignore
}
