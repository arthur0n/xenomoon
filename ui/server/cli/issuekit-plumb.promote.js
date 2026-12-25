// `issuekit promote` (#236): the commits `from` brings to `to`, read here from ONE fresh fetch of
// both branches, so the contract check reads exact commits, and the merge then names the source
// commit that was checked, never the branch (which may have moved since). The commits of the base
// repo are marked (base-repo.js), so their issue numbers are not read as ours.
import { commitLines, GIT_RUN } from "./issuekit-checkout.js";
import { markBase, runGitSteps, updateMergesSteps } from "./base-repo.js";
import { remoteRepo } from "./issuekit-plumb.resolve.js";

/** @typedef {import("./base-repo.js").LoggedCommit} LoggedCommit */
/** @typedef {import("./base-repo.js").UpdateMerge} UpdateMerge */

/** Refuse unless `remote` IS `repo`, the repo promote merges into (`--repo` may name another):
 * the range promote checks is read from `remote`, so it must be the merged repo's. THROWS.
 * @param {string} remote @param {string} repo @param {typeof GIT_RUN} [git_] */
export function assertRemoteIs(remote, repo, git_ = GIT_RUN) {
  const { url, own, same } = remoteRepo(git_, remote, repo);
  if (!same)
    throw new Error(`promote ✗ merges into ${repo}, but the commits it checks are read from ${remote}, which is ${own ?? `"${url}"`}; nothing merged. Run it from ${repo}'s own folder, or with --repo ${own ?? "<owner/name>"}.`); // prettier-ignore
}

/** @param {{ status: number, out: string, err: string }} r */
const reason = (r) => (r.err || r.out).split("\n").find((l) => l.trim())?.trim() ?? `exit ${r.status}`; // prettier-ignore

/**
 * Fetch `from` and `to` of `remote`, then the commits of `from` that `to` does not have, each
 * marked `base` when it is the base repo's. `from` and `to` are the full shas checked; `updates`
 * the update merges of the range (slice 4: with one, the promote must land as a real merge).
 * THROWS, naming what failed, when a fetch, a ref or the log cannot be read.
 * @param {string} remote @param {string} from @param {string} to @param {typeof GIT_RUN} [git_]
 * @returns {{ from: string, to: string, commits: LoggedCommit[], updates: UpdateMerge[] }} */
export function promoteCommits(remote, from, to, git_ = GIT_RUN) {
  const spec = (/** @type {string} */ b) => `+refs/heads/${b}:refs/remotes/${remote}/${b}`;
  const fetched = git_(["fetch", "--no-tags", remote, spec(from), spec(to)]);
  if (fetched.status !== 0)
    throw new Error(`could not fetch ${from} and ${to} from ${remote} (${reason(fetched)})`);
  const sha = (/** @type {string} */ b) => {
    const r = git_(["rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${b}^{commit}`]);
    if (r.status !== 0 || !r.out.trim()) throw new Error(`${remote}/${b} cannot be read`);
    return r.out.trim();
  };
  const checked = { from: sha(from), to: sha(to) };
  const revs = [`${checked.to}..${checked.from}`];
  const log = git_(["log", ...revs, "--format=%h\t%s"]);
  if (log.status !== 0) throw new Error(`git log ${to}..${from} failed (${reason(log)})`);
  const commits = markBase(git_, commitLines(log.out), revs);
  return { ...checked, commits, updates: runGitSteps(updateMergesSteps("", revs), git_) };
}
