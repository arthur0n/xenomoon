// A checkout's state against `<remote>/<branch>` after ONE fetch: dirty tree, ahead/behind, the
// commits a push would publish, and whether the remote lacks the branch. Shared by push-check
// and, later, by the verbs that read the MAIN checkout from a worktree (run git there via gitRunIn).
import { run } from "./issuekit-lib.js";
import { markBase } from "./base-repo.js";

/** @typedef {import("./base-repo.js").LoggedCommit} LoggedCommit */

/** Git runner for `publishRange`, injectable so the range is testable without a repo.
 * @param {string[]} args @returns {{ status: number, out: string, err: string }} */
export const GIT_RUN = (args) => run("git", args, { allowFail: true });

/** `git log <revs> --format=%h\t%s` lines → commits. @param {string} out
 * @returns {LoggedCommit[]} */
export const commitLines = (out) =>
  out
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha, ...rest] = l.split("\t");
      return { sha: sha ?? "", subject: rest.join("\t") };
    });

/** The commits of `revs` (`git log <revs> --format=%h\t%s`), the base repo's marked (#236: no
 * reader takes their issue numbers), or why they cannot be read.
 * @param {typeof GIT_RUN} git_ @param {string[]} revs
 * @returns {{ commits: LoggedCommit[] } | { error: string }} */
function rangeCommits(git_, revs) {
  const args = ["log", ...revs, "--format=%h\t%s"];
  const log = git_(args);
  if (log.status !== 0)
    return { error: `git ${args.slice(0, -1).join(" ")}: ${log.err || `exit ${log.status}`}` };
  try {
    return { commits: markBase(git_, commitLines(log.out), revs) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** Is the destination ref there? `absent` (the remote has no such branch) answers "no" without
 * reading the local ref, and names it for `--exclude` so a stale copy hides no commit.
 * @param {string} ref @param {typeof GIT_RUN} git_ @param {boolean} absent
 * @returns {{ status: number, err: string, exclude: string[] }} */
function probeDest(ref, git_, absent) {
  if (absent) return { status: 1, err: "", exclude: [`--exclude=${ref.slice("refs/remotes/".length)}`] }; // prettier-ignore
  return { ...git_(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]), exclude: [] };
}

/** `^refs/remotes/<remote>/<base>` when `base` is given and this clone has that ref, else nothing.
 * @param {string} remote @param {string | undefined} base @param {typeof GIT_RUN} git_
 * @returns {string[]} */
function excludeBase(remote, base, git_) {
  if (!base) return [];
  const ref = `refs/remotes/${remote}/${base}`;
  return git_(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).status === 0 ? [`^${ref}`] : []; // prettier-ignore
}

/**
 * The commits this push would publish: exactly the ones not yet on the destination
 * `<remote>/<branch>` (the ref the printed `git push` updates). Destination present → its
 * `..HEAD` range, with ahead/behind counted against it. Absent (first push of the branch) →
 * every commit of HEAD on no branch of that remote. No count cut. A git failure other than
 * "the ref does not exist" is returned as `error` — the verdict STOPs on it, never guesses.
 * `absent` (the remote said it has no such branch) skips the local ref, which is then stale, and
 * keeps it out of the `--remotes` exclusion so its commits are listed.
 * `base` (the pull request's base branch, #172): the commits already on `<remote>/<base>` are not
 * this push's, so they leave the list (after a merge of the base they would name other issues).
 * Without it, or when this clone has no such ref, the list is as above.
 * @param {string} remote @param {string} branch @param {typeof GIT_RUN} [git_]
 * @param {{ absent?: boolean, base?: string }} [opts]
 * @returns {{ dest: string | null, commits: { sha: string, subject: string }[],
 *   ahead: number | null, behind: number | null, error: string | null }} */
export function publishRange(remote, branch, git_ = GIT_RUN, opts = {}) {
  const ref = `refs/remotes/${remote}/${branch}`;
  const none = { dest: null, commits: [], ahead: null, behind: null };
  const probe = probeDest(ref, git_, opts.absent === true);
  if (probe.status !== 0 && probe.status !== 1)
    return { ...none, error: `git rev-parse ${ref}: ${probe.err || `exit ${probe.status}`}` };
  const dest = probe.status === 0 ? `${remote}/${branch}` : null;
  const notBase = excludeBase(remote, opts.base, git_);
  const revs = dest
    ? [`${ref}..HEAD`, ...notBase]
    : ["HEAD", "--not", ...probe.exclude, `--remotes=${remote}`];
  const marked = rangeCommits(git_, revs);
  if ("error" in marked) return { ...none, dest, error: marked.error };
  const { commits } = marked;
  if (!dest) return { ...none, commits, error: null };
  const counts = git_(["rev-list", "--left-right", "--count", `${ref}...HEAD`]);
  if (counts.status !== 0)
    return { ...none, dest, error: `git rev-list ${ref}...HEAD: ${counts.err || `exit ${counts.status}`}` }; // prettier-ignore
  const [b, a] = counts.out.split(/\s+/);
  return { dest, commits, ahead: Number(a ?? 0), behind: Number(b ?? 0), error: null };
}

/**
 * Fetch `<remote> <branch>`, then list the range. A failed fetch is a STOP (a stale remote ref
 * would hide commits), except when the remote answers that it has no such branch (first push):
 * `git ls-remote --exit-code --heads` exits 2 for that, 0 when the branch exists, 128 when the
 * remote cannot be reached — measured, so no localized stderr is parsed.
 * `opts.pin` fetches with the explicit refspec `+refs/heads/<branch>:refs/remotes/<remote>/<branch>`,
 * so the remote-tracking ref is updated even when the configured `remote.<name>.fetch` is narrowed
 * (git-fetch(1), "CONFIGURED REMOTE-TRACKING BRANCHES": a refspec on the command line is used
 * as given), and the range is then read against that fresh ref.
 * @param {string} remote @param {string} branch @param {typeof GIT_RUN} [git_]
 * `opts.base`: see publishRange.
 * @param {{ pin?: boolean, base?: string }} [opts]
 * @returns {ReturnType<typeof publishRange>} */
export function fetchedRange(remote, branch, git_ = GIT_RUN, opts = {}) {
  const spec = opts.pin ? `+refs/heads/${branch}:refs/remotes/${remote}/${branch}` : branch;
  const fetch = git_(["fetch", remote, spec]);
  if (fetch.status === 0) return publishRange(remote, branch, git_, { base: opts.base });
  const ls = git_(["ls-remote", "--exit-code", "--heads", remote, branch]);
  if (ls.status === 2) return publishRange(remote, branch, git_, { absent: true, base: opts.base }); // prettier-ignore
  const reason = fetch.err.split("\n").find((l) => l.trim()) ?? `exit ${fetch.status}`;
  return {
    dest: null,
    commits: [],
    ahead: null,
    behind: null,
    error: `could not fetch ${remote}/${branch} (${reason.trim()}), so the commits this push would publish cannot be listed`, // prettier-ignore
  };
}

/** A git runner bound to `dir`, for a checkout other than process.cwd().
 * @param {string} dir @returns {typeof GIT_RUN} */
export const gitRunIn = (dir) => (args) => run("git", args, { allowFail: true, cwd: dir });

/**
 * The checkout's state, built on ONE fetch (fetchedRange). `dirty` = `git status --porcelain`
 * lines (a failed status reads as clean, as push-check always did). `absent` = the remote has no
 * such branch (ls-remote exit 2 → no destination, no error). `fetchError` = why the range could
 * not be listed (a failed fetch of an existing or unreachable remote branch, or a git failure
 * while listing) — never set together with `absent`. Run in another dir with `gitRunIn(dir)`.
 * `opts.pin` (see fetchedRange) also returns `sha`: the full sha the same fetch wrote to
 * `refs/remotes/<remote>/<branch>`, null when absent, on an error, or without `pin`.
 * `opts.base`: see publishRange.
 * @param {string} remote @param {string} branch @param {typeof GIT_RUN} [git_]
 * @param {{ pin?: boolean, base?: string }} [opts]
 * @returns {{ dirty: string[], ahead: number | null, behind: number | null,
 *   commits: { sha: string, subject: string }[], absent: boolean, fetchError: string | null,
 *   sha: string | null }} */
export function checkoutState(remote, branch, git_ = GIT_RUN, opts = {}) {
  const status = git_(["status", "--porcelain"]);
  const dirty = (status.status === 0 ? status.out : "").split("\n").filter(Boolean);
  const range = fetchedRange(remote, branch, git_, opts);
  let sha = null;
  let fetchError = range.error;
  if (opts.pin && range.dest && !fetchError) {
    const ref = `refs/remotes/${remote}/${branch}^{commit}`;
    const r = git_(["rev-parse", "--verify", "--quiet", ref]);
    if (r.status === 0) sha = r.out.trim();
    else fetchError = `git rev-parse ${ref}: ${r.err || `exit ${r.status}`}`;
  }
  return {
    dirty,
    ahead: range.ahead,
    behind: range.behind,
    commits: range.commits,
    absent: range.dest === null && range.error === null,
    fetchError,
    sha,
  };
}
