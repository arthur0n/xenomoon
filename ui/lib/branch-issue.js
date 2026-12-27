// The one rule for a branch named for an issue: `<prefix>/<N>-<slug>` (issuekit's `issueBranchName`),
// and for a repo key `x#N` (#265, ui/lib/issue-ref.js) `<prefix>/x-N-<slug>` (the repo as `repoNamePart`).
// Pure: issuekit (issuekit-plumb.js re-exports it) and the package gate of #179 share it. A keyed
// branch is read only while repo-prefixed keys are on (MULTI_REPO_KEYS): off, every branch reads as
// before slice 3, whatever repo names the caller passes.
import { MULTI_REPO_KEYS } from "./issue-ref.js";

/** The issue a branch is named for by that convention: a prefix, then a last segment that starts
 * with `<N>-` (→ `"N"`) or, when keys are on and `repos` holds `x`, with `x-<N>-` (→ the key `"x#N"`);
 * null for any other name (a bare `12-x` has no prefix, so it names none). `repos`: the repos that
 * keep their own issue lists (lower-case, github-context.js `ownListRepoNames`: none in a workspace
 * that shares one list or a one-repo project); none, or keys off → only `<N>-`, as before.
 * @param {string} branch @param {string[]} [repos] @returns {string | null} */
export function issueOfBranch(branch, repos = []) {
  const m = /^[^/].*\/([^/]+)$/.exec(branch);
  const last = (m?.[1] ?? "").toLowerCase();
  const named = MULTI_REPO_KEYS ? repos.map((repo) => ({ repo, part: repoNamePart(repo) })) : [];
  for (const { repo, part } of named.sort((a, b) => b.part.length - a.part.length)) {
    const keyed = last.startsWith(`${part}-`) ? /^(\d+)-/.exec(last.slice(part.length + 1)) : null;
    if (keyed) return `${repo}#${keyed[1]}`;
  }
  const n = /^(\d+)-/.exec(last);
  return m && n ? (n[1] ?? null) : null;
}

/** A repo name as a branch, worktree folder or record name holds it: lower-case, every character
 * outside `a-z0-9` a hyphen (`api_v2` → `api-v2`), so a library record name stays kebab.
 * @param {string} repo @returns {string} */
export const repoNamePart = (repo) => repo.toLowerCase().replace(/[^a-z0-9]/g, "-");

/** The last segment of an issue's branch, worktree folder or kept-decision name before its slug:
 * `N` for a bare key, `<repoNamePart>-N` for a repo key `x#N` (`api_v2#12` → `api-v2-12`).
 * @param {string | number} key @returns {string} */
export const issueNamePart = (key) => {
  const s = String(key);
  const at = s.indexOf("#");
  return at < 0 ? s : `${repoNamePart(s.slice(0, at))}-${s.slice(at + 1)}`;
};

/** Is `branch` named for issue `issue` (`issueOfBranch`)? A repo key `x#N` is read with its own
 * repo name, so `fix/x-N-…` is its branch; `fix/N-…` is too only in its home repo (`inHome`, #283:
 * there the number names that issue), never in another repo.
 * @param {string} branch @param {string | number | boolean | undefined} issue
 * @param {{ inHome?: boolean }} [opts] @returns {boolean} */
export function branchIsForIssue(branch, issue, { inHome = false } = {}) {
  const keyed = /^(.+)#(\d+)$/.exec(String(issue));
  const n = issueOfBranch(branch, keyed?.[1] ? [keyed[1]] : []);
  if (n === null) return false;
  return n === String(issue) || (inHome && !!keyed && n === keyed[2]);
}
