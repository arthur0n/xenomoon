// push-check's read of a branch's open pull request (#180), pure: the gh call itself stays in
// issuekit-push.js (`GH_PR_LIST`, the gated runner). What the read means for the range: the base
// an issue branch with no open PR leaves out, and no range at all when the read failed.

/** @typedef {ReturnType<typeof import("../../lib/branch-doctrine.js").readBranchModel>} Doctrine */
import { issueOfBranch } from "../../lib/branch-issue.js";

/** The branch's open pull request as `gh pr list --head <branch> --state open` gives it:
 * `open` with its number, `none`, or `unreadable` (gh failed, or its output is not a JSON list of
 * `{ number }`). An unreadable read is never taken for `none`.
 * @typedef {{ state: "open", pr: number } | { state: "none" }
 *   | { state: "unreadable", reason: string }} OpenPr */

/** The `gh pr list … --json number` result read as an OpenPr.
 * @param {{ status: number, out: string, err: string }} r @returns {OpenPr} */
export function parseOpenPr(r) {
  if (r.status !== 0) return { state: "unreadable", reason: `gh pr list failed: ${r.err || `exit ${r.status}`}` }; // prettier-ignore
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(r.out);
  } catch {
    parsed = null;
  }
  if (!Array.isArray(parsed)) return { state: "unreadable", reason: "gh pr list gave no JSON list" }; // prettier-ignore
  if (!parsed.length) return { state: "none" };
  const pr = /** @type {({ number?: unknown } | null)[]} */ (parsed)[0]?.number;
  if (typeof pr !== "number" || !Number.isInteger(pr) || pr < 1)
    return { state: "unreadable", reason: "gh pr list gave a pull request with no number" };
  return { state: "open", pr };
}

/** The base a branch's range leaves out when it has NO open pull request: for an issue's own branch
 * (`<prefix>/<N>-…`, or `<prefix>/x-N-…` when `repos` holds `x`: issueOfBranch) that is neither the
 * dev nor the prod branch, the bare dev name, so a merged-in base is not judged as this push's; else
 * none (today's range). `repos`: the repos that keep their own issue lists (#265, `ownListRepoNames`).
 * @param {OpenPr} open @param {string} branch @param {Doctrine} doctrine @param {string[]} [repos]
 * @returns {string | undefined} */
export function issueBranchBase(open, branch, doctrine, repos = []) {
  if (open.state !== "none" || !doctrine || issueOfBranch(branch, repos) === null) return undefined;
  return branch === doctrine.dev || branch === doctrine.prod ? undefined : doctrine.dev;
}

/** The base the range leaves out: the pull request's (`prBase`), else an issue branch's own
 * (`issueBranchBase`, also returned as `own`).
 * @param {string | undefined} prBase @param {OpenPr} open @param {string} branch @param {Doctrine} doctrine
 * @param {string[]} [repos] the project's repo names (issueBranchBase) */
export function rangeBase(prBase, open, branch, doctrine, repos = []) {
  if (prBase) return { base: prBase, own: undefined };
  const own = issueBranchBase(open, branch, doctrine, repos);
  return { base: own, own };
}

/** The range facts push-check reads from the checkout state; an unreadable PR read, or an issue
 * branch's own base whose fetch failed (a stale copy never leaves commits out), lists no range
 * (no commits, no counts) and is the range error: STOP.
 * @param {OpenPr} open @param {string} branch
 * @param {{ dirty: string[], ahead: number | null, behind: number | null,
 *   commits: { sha: string, subject: string }[], fetchError: string | null }} state
 * @param {{ own?: string, fetched: boolean, remote: string }} [base] */
export function rangeOf(open, branch, state, base) {
  const { dirty, ahead, behind, commits, fetchError } = state;
  const unfetched = base?.own && !base.fetched ? `${base.remote}/${base.own}` : "";
  const rangeError =
    open.state === "unreadable"
      ? `the open pull request of ${branch} could not be read: ${open.reason}`
      : unfetched
        ? `the base ${unfetched} of ${branch} could not be fetched, so the commits already on it cannot be left out`
        : null;
  if (!rangeError) return { dirty, ahead, behind, commits, rangeError: fetchError };
  return { dirty, ahead: null, behind: null, commits: [], rangeError };
}
