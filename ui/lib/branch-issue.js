// The one rule for a branch named for an issue: `<prefix>/<N>-<slug>` (issuekit's `issueBranchName`).
// Pure, no imports: issuekit (issuekit-plumb.js re-exports it) and the package gate of #179 share it.

/** The issue a branch is named for by that convention: a prefix, then a last segment that starts
 * with `<N>-`; null for any other name (a bare `12-x` has no prefix, so it names none).
 * @param {string} branch @returns {string | null} */
export function issueOfBranch(branch) {
  const m = /^[^/].*\/(\d+)-[^/]*$/.exec(branch);
  return m ? (m[1] ?? null) : null;
}

/** Is `branch` named for issue `issue` (`issueOfBranch`)?
 * @param {string} branch @param {string | number | boolean | undefined} issue @returns {boolean} */
export function branchIsForIssue(branch, issue) {
  const n = issueOfBranch(branch);
  return n !== null && n === String(issue);
}
