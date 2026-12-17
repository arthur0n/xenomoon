// The library tool's `land` (#76): the issue's stored client "decisions to keep" into its change
// folder, through features/library/land.js; a land that changed a file refreshes that folder's graph.
import { canonicalIssue } from "../features/tasks/flow-machine.js";
import { landClient } from "../features/library/land.js";
import { changeFolder } from "../features/library/change-folder.js";

/** Why issue `n` has no change folder (changeFolder), "" when that cannot be read.
 * @param {string} projectDir @param {number} n */
function whyNoChangeDir(projectDir, n) {
  try {
    return changeFolder(projectDir, n).why;
  } catch {
    return "";
  }
}

/**
 * @param {{ issue?: number }} input
 * @param {import("./library-tool.js").LibraryDeps} deps
 * @param {(dir: string) => string[]} graphLine  the tool's graph refresh lines
 * @returns {{ text: string } | { refused: string }}
 */
export function landAction(input, deps, graphLine) {
  const issue = canonicalIssue(input.issue);
  if (!issue) return { refused: "`land` needs `issue`: the number of the issue whose decisions to keep are stored" }; // prettier-ignore
  if (!deps.readTasks) return { refused: "`land` has no task board to read in this session" };
  const res = landClient(issue, {
    readTasks: deps.readTasks,
    changeDirFor: deps.changeDirFor,
    repoFolders: deps.repoFolders, // each record into its repo (#198)
    whyNoChangeDir: (n) => whyNoChangeDir(deps.projectDir, n),
    check: deps.checkRoot,
    writeFlow: deps.writeFlow,
  });
  if ("refused" in res) return res;
  return { text: [res.text, ...(res.wrote ? graphLine(res.wrote) : [])].join("\n") };
}
