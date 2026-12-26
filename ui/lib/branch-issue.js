// The one rule for a branch named for an issue: `<prefix>/<N>-<slug>` (issuekit's `issueBranchName`),
// and for a repo key `x#N` (#265, ui/lib/issue-ref.js) `<prefix>/x-N-<slug>`.
// Pure: issuekit (issuekit-plumb.js re-exports it) and the package gate of #179 share it. A keyed
// branch is read only while repo-prefixed keys are on (MULTI_REPO_KEYS): off, every branch reads as
// before slice 3, whatever repo names the caller passes.
import { MULTI_REPO_KEYS } from "./issue-ref.js";

let keysOn = MULTI_REPO_KEYS;
/** Tests only: read keyed branches as if MULTI_REPO_KEYS were `on` (undefined → the switch's value).
 * @param {boolean | undefined} on */
export function setBranchKeysForTests(on) {
  keysOn = on ?? MULTI_REPO_KEYS;
}

/** The issue a branch is named for by that convention: a prefix, then a last segment that starts
 * with `<N>-` (→ `"N"`) or, when keys are on and `repos` holds `x`, with `x-<N>-` (→ the key `"x#N"`);
 * null for any other name (a bare `12-x` has no prefix, so it names none). `repos`: the project's
 * repo names (lower-case, `projectRepos`); none, or keys off → only `<N>-`, as before.
 * @param {string} branch @param {string[]} [repos] @returns {string | null} */
export function issueOfBranch(branch, repos = []) {
  const m = /^[^/].*\/([^/]+)$/.exec(branch);
  const last = (m?.[1] ?? "").toLowerCase();
  for (const repo of keysOn ? [...repos].sort((a, b) => b.length - a.length) : []) {
    const keyed = last.startsWith(`${repo}-`) ? /^(\d+)-/.exec(last.slice(repo.length + 1)) : null;
    if (keyed) return `${repo}#${keyed[1]}`;
  }
  const n = /^(\d+)-/.exec(last);
  return m && n ? (n[1] ?? null) : null;
}

/** The last segment of an issue's branch or worktree name before its slug: `N` for a bare key,
 * `x-N` for a repo key `x#N`. @param {string | number} key @returns {string} */
export const issueNamePart = (key) => String(key).replace("#", "-");

/** Is `branch` named for issue `issue` (`issueOfBranch`)? A repo key `x#N` is read with its own
 * repo name, so `fix/x-N-…` is its branch and `fix/N-…` is not.
 * @param {string} branch @param {string | number | boolean | undefined} issue @returns {boolean} */
export function branchIsForIssue(branch, issue) {
  const repo = /^(.+)#\d+$/.exec(String(issue))?.[1];
  const n = issueOfBranch(branch, repo ? [repo] : []);
  return n !== null && n === String(issue);
}
