// The issuekit row of `npm run doctor` (#280). doctor-checks.js gathers the facts (the shipped
// binary, what PATH resolves, the nearest .issuekit.json, the repo list); the row is pure.
import path from "node:path";
import { shq } from "../../lib/shell.js";
import { loadWorkspace } from "../../lib/workspace.js";

/** Whether `dir` is the top folder of a project with several repos: its own
 * `.xenomoon/workspace.json` loads (a child folder is not: nothing walks up). A broken list
 * counts as no, so the old row is printed there. @param {string} dir @returns {boolean} */
export function isWorkspaceTop(dir) {
  try {
    return loadWorkspace(dir) !== null;
  } catch {
    return false;
  }
}

/** @typedef {{ issuekit: string, shipped: boolean, resolved: string | null, stale: boolean,
 *   config: string | null, projectDir: string, workspaceTop: boolean }} IssuekitFacts */

/** The doctor row for issuekit. A missing or stale binary wins; then the top folder of a project
 * with several repos, which needs no init (an init there pins no repo and makes verbs run from it
 * throw); then the old bound / unbound row. @param {IssuekitFacts} f
 * @returns {{ ok: boolean, hard: boolean, label: string }} */
export function issuekitRow({
  issuekit,
  shipped,
  resolved,
  stale,
  config,
  projectDir,
  workspaceTop,
}) {
  const onPath = resolved ? "" : ", not on PATH — agents call it by absolute path";
  return {
    ok: shipped && !stale && (workspaceTop || Boolean(config)),
    hard: false,
    label: !shipped
      ? `issuekit MISSING at ${issuekit} — the orchestrator is told to use it for every issue operation; reinstall the framework`
      : stale
        ? // The fix is the shipped PATH, not the shared bin. `npm link` re-points a machine-wide
          // `issuekit` at THIS install, taking it from whichever install owns it now — the same
          // one-global-bin ambiguity the install registry exists to make visible, and it changes
          // what every other project on this machine runs. Naming the absolute path fixes only
          // the caller that needs fixing.
          `issuekit on PATH resolves to ${resolved}, NOT this framework's ${issuekit} — that copy may lack this version's verbs. Sessions are told the shipped path, so this is informational: anything running \`issuekit …\` by hand should use \`node ${shq(issuekit)}\`. (\`npm link\` would capture the machine-wide bin for this install and change what every other install runs — \`xenomoon list\` shows who owns it. Do that only if you mean to.)`
        : workspaceTop
          ? `issuekit shipped (top folder of a project with several repos: the top folder needs no init; each repo is set up on its own${onPath})`
          : config
            ? `issuekit ready (${path.relative(projectDir, config)} bound${onPath})`
            : // By the shipped path for the same reason: a bare `issuekit` here may be another copy,
              // and letting a DIFFERENT version write this project's .issuekit.json is how the
              // binding ends up in a shape this framework does not read.
              `issuekit shipped but the project has no .issuekit.json — run \`node ${shq(issuekit)} init\` in the project once, or issue verbs fall back to the cwd remote`,
  };
}
