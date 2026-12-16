// The readers of the publish tool (#159): the issue's How far line. Where an issue is built is
// `locateIssueTree` of ui/server/cli/issue-tree.js (#180). It reuses the repos and the "How far"
// read of the push gate and the Publish check; the tool injects fakes in tests.
import { readHowFar } from "../cli/how-far.js";
import { codeFolder, run, verbRepos } from "../cli/issuekit-lib.js";
import { parseJson } from "./publish-parts.io.js";

/** @typedef {import("../cli/how-far.js").HowFar} HowFar */

/** Milliseconds one gh read may take. */
const READ_TIMEOUT_MS = 30_000;

/** The issue's "How far" line, read from its body on the project's issues repo (`verbRepos`, as
 * the push gate reads it). Throws when the issue cannot be read.
 * @param {string} issue @param {string} projectDir @returns {HowFar} */
export function readIssueHowFar(issue, projectDir) {
  const dir = codeFolder(projectDir);
  const repos = verbRepos({}, dir, "publish");
  const r = run("gh", ["issue", "view", issue, "-R", repos.issues, "--json", "body"], {
    cwd: dir,
    timeout: READ_TIMEOUT_MS,
  });
  const parsed = /** @type {{ body?: unknown } | null} */ (parseJson(r.out));
  if (!parsed) throw new Error(`gh issue view ${issue} printed no JSON`);
  return readHowFar(parsed.body);
}
