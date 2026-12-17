// The readers of the publish tool (#159): the issue's How far line. Where an issue is built is
// `locateIssueTree` of ui/server/cli/issue-tree.js (#180). It reuses the issues repo and the "How
// far" read of the push gate and the Publish check; the tool injects fakes in tests.
import { readHowFar } from "../cli/how-far.js";
import { codeFolder, resolveRepo, run } from "../cli/issuekit-lib.js";
import { parseJson } from "./publish-parts.io.js";

/** @typedef {import("../cli/how-far.js").HowFar} HowFar */

/** Milliseconds one gh read may take. */
const READ_TIMEOUT_MS = 30_000;

/** The issue's "How far" line, read from its body on the project's issues repo (`resolveRepo`:
 * `github.issuesRepo` first; no code repo is resolved, so a workspace parent of 2+ repos reads it,
 * #198). Throws when the issue cannot be read. `run`: the process runner (tests inject one).
 * @param {string} issue @param {string} projectDir @param {{ run?: typeof run }} [opts]
 * @returns {HowFar} */
export function readIssueHowFar(issue, projectDir, { run: exec = run } = {}) {
  const dir = codeFolder(projectDir);
  const issues = resolveRepo({}, dir);
  const r = exec("gh", ["issue", "view", issue, "-R", issues, "--json", "body"], {
    cwd: dir,
    timeout: READ_TIMEOUT_MS,
  });
  const parsed = /** @type {{ body?: unknown } | null} */ (parseJson(r.out));
  if (!parsed) throw new Error(`gh issue view ${issue} printed no JSON`);
  return readHowFar(parsed.body);
}
