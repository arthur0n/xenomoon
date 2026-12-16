// issuekit pr update <PR#> --resolve (#172): merge the pull request's base into its head branch
// LOCALLY, in the worktree that has the head branch checked out, when the server-side update
// (`pr update`, `gh pr update-branch`) refuses on a conflict. A conflicted library kind index
// (`<library root>/<kind>/index.md`) is generated again from the records of both sides; any other
// conflicted file is left for the developer. With nothing unmerged left the verb commits the merge
// itself (git as a subprocess, so the typed-commit hook is not involved). It pushes nothing.
import path from "node:path";
import { findConfig, projectGithub, resolveCodeRepo, maybeSwitchUser, plumbMark } from "./issuekit-lib.js"; // prettier-ignore
import { ghNode, run } from "./issuekit-remote.js";
import { gitRunIn } from "./issuekit-checkout.js";
import { worktreeOfBranch } from "./issuekit-worktree.js";
import { assertCommitIdentity, commitArgs } from "./issuekit-commit.js";
import { readGitFacts } from "../../lib/git-identity.facts.js";
import { repoFromUrl } from "../../lib/framework-remote.js";
import { defaultRoots, readLibrary, syncIndex } from "../features/library/library-io.js";
import { clientLibraryRoot } from "../features/library/project-library.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {ReturnType<typeof gitRunIn>} GitRun */
/** @typedef {{ headRefName?: unknown, baseRefName?: unknown, state?: unknown }} PrFacts */
/**
 * `readPr` reads the pull request (default: gh on the project's code repo); `cwd` is where the
 * verb was called (default the process's); `env` is the environment git commits with; `repo` is
 * the `owner/name` the pull request is read from (default the project's code repo).
 * @typedef {{ readPr?: (num: string) => PrFacts, cwd?: string, repo?: string,
 *   env?: Record<string, string | undefined> }} ResolveDeps */
/** One merge of `target` (`<remote>/<base>`) into `head` in `tree`. `again` is the command that
 * finishes it, `tag` names what it is for in its lines (" (PR #7)"), `subject` is the commit's
 * subject, `mark` the plumb mark. Built by `resolvePr` and by `issuekit branch update` (#180).
 * @typedef {{ tree: string, head: string, base: string, remote: string, target: string,
 *   again: string, tag: string, subject: string, mark: string, g: GitRun,
 *   env: Record<string, string | undefined> }} Ctx */
/** @typedef {{ code: 0 | 1, lines: string[] }} Outcome */

/** @param {string} sha */
const short = (sha) => sha.slice(0, 7);
/** The NUL-separated paths of a git `-z` listing. @param {{ out: string }} r */
const paths = (r) => r.out.split("\0").filter(Boolean);
/** The command that finishes the job, as every message names it. @param {string} num */
export const resolveCommand = (num) => `issuekit pr update ${num} --resolve`;

/** Run git in the worktree; throw with git's text when it fails. @param {Ctx} c
 * @param {string[]} args @param {string} what */
function must(c, args, what) {
  const r = c.g(args);
  if (r.status !== 0) throw new Error(`${what} failed in ${c.tree}: ${r.err || r.out || `exit ${r.status}`}`); // prettier-ignore
  return r.out.trim();
}

/** The pull request's facts from gh. @param {string} num @param {string} repo @returns {PrFacts} */
const ghPr = (num, repo) =>
  ghNode(["pr", "view", num, "-R", repo, "--json", "headRefName,baseRefName,state"]);

/** The repository remote `remote` pushes to, from its configured URL (`remote.<name>.url`, before
 * any `insteadOf` rewrite); `same` when it is `repo`.
 * @param {GitRun} g @param {string} remote @param {string} repo */
export function remoteRepo(g, remote, repo) {
  const url = g(["config", "--get", `remote.${remote}.url`]).out.trim();
  const own = repoFromUrl(url);
  return { url, own, same: own?.toLowerCase() === repo.toLowerCase() };
}

/** Refuse when the worktree's remote is not the repository the pull request was read from: a
 * worktree found by branch name may belong to another repository of a two-repo project.
 * @param {GitRun} g @param {string} remote @param {string} repo @param {string} tree
 * @param {string} num */
function assertSameRepo(g, remote, repo, tree, num) {
  const { url, own, same } = remoteRepo(g, remote, repo);
  if (!same)
    throw new Error(`PR #${num} was read from ${repo}, but the worktree ${tree} pushes to ${own ?? `"${url}"`} (remote ${remote}); nothing done. Run it with --repo ${own ?? "<owner/name>"} or from that repository's own folder.`); // prettier-ignore
}

/**
 * Regenerate the library kind indexes this merge touches and stage them; returns the paths done.
 * A file is a library index when it is `index.md` in a kind folder of a library root of this
 * worktree: the client part (`docs/library`) or a framework root (`plugin/library`,
 * `domains/<pack>/plugin/library`). The internal part never sits in a worktree. An index is
 * touched when it is unmerged or differs between HEAD and MERGE_HEAD. It is regenerated only when
 * no other file of its kind folder is unmerged: a conflicted record cannot be read, so its index
 * waits for the run after the developer resolved it. Runs right before every commit, so a record
 * resolved by hand is listed.
 * @param {Ctx} c @param {string[]} unmerged @returns {string[]} */
function regenerateIndexes(c, unmerged) {
  const roots = [clientLibraryRoot(c.tree), ...defaultRoots(c.tree)];
  const touched = new Set([...unmerged, ...paths(c.g(["diff", "--name-only", "-z", "HEAD", "MERGE_HEAD"]))]); // prettier-ignore
  /** @type {string[]} */ const done = [];
  for (const rel of touched) {
    const abs = path.join(c.tree, rel);
    const root = path.dirname(path.dirname(abs));
    if (path.basename(abs) !== "index.md" || !roots.includes(root)) continue;
    const folder = path.dirname(rel);
    if (unmerged.some((u) => u !== rel && path.dirname(u) === folder)) continue;
    // The starting text of a conflicted index is the BASE side's: in a merge of the base into the
    // branch, git's "theirs" is the base. Its header is the one already on the base branch; the
    // list under it is built again from the record files of both sides, all in the tree now.
    if (unmerged.includes(rel) && c.g(["checkout", "--theirs", "--", rel]).status !== 0) continue; // the base deleted it: left for the developer
    const kd = readLibrary(root, { strict: false }).find((k) => k.dir === path.dirname(abs));
    if (!kd) continue;
    syncIndex(kd, true);
    must(c, ["add", "--", rel], `git add ${rel}`);
    done.push(rel);
  }
  return done;
}

/** The reasons the index is not only this merge: unstaged changes to tracked files (a commit would
 * leave them out silently), and staged paths the merge does not change (they would ride in the
 * merge commit). The merge's own paths are those that differ between HEAD and MERGE_HEAD.
 * @param {Ctx} c @returns {string[]} */
function foreignChanges(c) {
  const ours = new Set(paths(c.g(["diff", "--name-only", "-z", "HEAD", "MERGE_HEAD"])));
  const unstaged = paths(c.g(["diff", "--name-only", "-z"]));
  const staged = paths(c.g(["diff", "--cached", "--name-only", "-z", "HEAD"])).filter((p) => !ours.has(p)); // prettier-ignore
  return [
    ...unstaged.map((p) => `  ${p} (changed, not staged: \`git add\` it or restore it)`),
    ...staged.map((p) => `  ${p} (staged, but the merge does not change it: unstage it)`),
  ];
}

/** Commit the merge in progress, after the identity check `issuekit commit` makes.
 * @param {Ctx} c @param {string[]} pre lines printed before @returns {Outcome} */
function commitMerge(c, pre) {
  const github = projectGithub(c.tree, findConfig(c.tree));
  assertCommitIdentity(c.tree, github, c.env, readGitFacts, "The merge stays in progress; nothing committed."); // prettier-ignore
  const r = run("git", commitArgs(c.subject), { allowFail: true, cwd: c.tree, env: c.env });
  if (r.status !== 0)
    throw new Error(`git commit of the merge failed in ${c.tree}; the merge stays in progress:\n${r.err || r.out}`); // prettier-ignore
  const sha = must(c, ["rev-parse", "HEAD"], "git rev-parse HEAD");
  plumbMark(c.mark);
  return {
    code: 0,
    lines: [
      ...pre,
      `merged ✓ ${c.target} into ${c.head}${c.tag}: new head ${short(sha)} in ${c.tree}. Nothing pushed.`, // prettier-ignore
      "next: call publish for the issue (it pushes and reviews the new head).",
    ],
  };
}

/** The merge is in progress: regenerate its library indexes, then list what is left, or commit.
 * @param {Ctx} c @returns {Outcome} */
function settle(c) {
  const again = `resolve them in ${c.tree}, \`git add\` each, then run \`${c.again}\` again`;
  const unmergedNow = () => paths(c.g(["diff", "--name-only", "--diff-filter=U", "-z"]));
  const pre = regenerateIndexes(c, unmergedNow()).map((f) => `regenerated ${f} from its records`);
  const unmerged = unmergedNow();
  if (unmerged.length)
    return { code: 1, lines: [...pre, `conflicts left in the merge of ${c.target} into ${c.head}:`, ...unmerged.map((f) => `  ${f}`), again] }; // prettier-ignore
  // `git diff --check` names leftover conflict markers (and whitespace errors, not read here) in
  // the working tree against the index, `--cached` in the index against HEAD.
  const markers = [c.g(["diff", "--check"]), c.g(["diff", "--cached", "--check"])]
    .flatMap((r) => r.out.split("\n"))
    .filter((l) => /: leftover conflict marker$/.test(l));
  if (markers.length)
    return { code: 1, lines: [...pre, `conflict markers are left; nothing committed:`, ...markers.map((m) => `  ${m}`), again] }; // prettier-ignore
  const foreign = foreignChanges(c);
  if (foreign.length)
    return { code: 1, lines: [...pre, `changes that are not this merge's; nothing committed:`, ...foreign, `then run \`${c.again}\` again`] }; // prettier-ignore
  return commitMerge(c, pre);
}

/** No merge in progress: a clean tree, fetch the base, merge it without committing. @param {Ctx} c
 * @returns {Outcome} */
function startMerge(c) {
  const dirty = paths(c.g(["status", "--porcelain", "-z", "--untracked-files=no"]));
  if (dirty.length)
    throw new Error(`${c.tree} has uncommitted changes; nothing merged. Commit or remove them first:\n${dirty.map((d) => `  ${d}`).join("\n")}`); // prettier-ignore
  must(c, ["fetch", c.remote, `+refs/heads/${c.base}:refs/remotes/${c.target}`], `git fetch ${c.remote} ${c.base}`); // prettier-ignore
  if (c.g(["merge-base", "--is-ancestor", c.target, "HEAD"]).status === 0)
    return { code: 0, lines: [`up to date: ${c.head} already contains ${c.target}; nothing merged, nothing committed.`] }; // prettier-ignore
  const m = c.g(["merge", "--no-commit", "--no-ff", c.target]);
  if (c.g(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).status !== 0)
    throw new Error(`git merge ${c.target} failed in ${c.tree}: ${m.err || m.out}`);
  return settle(c);
}

/** The head and base branches of an open pull request; anything else is refused.
 * @param {string} num @param {PrFacts} pr @returns {{ head: string, base: string }} */
function openBranches(num, pr) {
  const head = typeof pr.headRefName === "string" ? pr.headRefName : "";
  const base = typeof pr.baseRefName === "string" ? pr.baseRefName : "";
  if (pr.state !== "OPEN" || !head || !base)
    throw new Error(`PR #${num} is not an open pull request with a head and a base branch (state ${String(pr.state)}); nothing done.`); // prettier-ignore
  return { head, base };
}

/**
 * The verb's work: read the pull request, find the worktree of its head branch, then start the
 * merge or finish the one in progress. Throws a refusal; returns what to print and the exit code.
 * @param {string} num @param {Flags} flags @param {ResolveDeps} [deps] @returns {Outcome} */
export function resolvePr(num, flags, deps = {}) {
  const cwd = deps.cwd ?? process.cwd();
  if (!/^\d+$/.test(num)) throw new Error(`pr update --resolve needs a PR number: \`${resolveCommand("<PR#>")}\``); // prettier-ignore
  const repo = deps.repo ?? resolveCodeRepo(flags, cwd);
  const { head, base } = openBranches(num, (deps.readPr ?? ((n) => ghPr(n, repo)))(num));
  const tree = worktreeOfBranch(cwd, head);
  if (!tree)
    throw new Error(`no local worktree has ${head} (the head branch of PR #${num}) checked out; nothing done. Check it out in a worktree of this repo, then run \`${resolveCommand(num)}\` again.`); // prettier-ignore
  const g = gitRunIn(tree);
  const remote = remoteOf(g, head);
  assertSameRepo(g, remote, repo, tree, num);
  const tag = ` (PR #${num})`;
  const subject = `merge: ${base} into ${head}${tag}`;
  const env = deps.env ?? process.env;
  /** @type {Ctx} */
  const c = { tree, head, base, remote, target: `${remote}/${base}`, again: resolveCommand(num), tag, subject, mark: "pr-resolve", g, env }; // prettier-ignore
  return mergeBase(c);
}

/** The remote a branch tracks, else origin. @param {GitRun} g @param {string} branch */
export function remoteOf(g, branch) {
  const tracked = g(["config", `branch.${branch}.remote`]);
  return (tracked.status === 0 && tracked.out.trim()) || "origin";
}

/** Start the merge of the base, or finish the one in progress. Shared by `pr update --resolve`
 * and `branch update` (#180). @param {Ctx} c @returns {Outcome} */
export function mergeBase(c) {
  const merging = c.g(["rev-parse", "-q", "--verify", "MERGE_HEAD"]);
  if (merging.status !== 0) return startMerge(c);
  // A merge in progress is finished only when it is the merge this verb makes: the base's remote
  // head as this clone last fetched it (no fetch here, so a newer base cannot make it "foreign").
  const want = must(c, ["rev-parse", c.target], `git rev-parse ${c.target}`);
  if (merging.out.trim() !== want)
    throw new Error(`a merge is in progress in ${c.tree}, but it merges ${short(merging.out.trim())}, not ${c.target} (${short(want)}): it is not this verb's merge; nothing committed. Finish it or abort it (git merge --abort) first.`); // prettier-ignore
  return settle(c);
}

/** `issuekit pr update <PR#> --resolve`: print the outcome; exit 1 when the merge is left open.
 * @param {string | number} num @param {Flags} flags */
export function cmdPrResolve(num, flags) {
  maybeSwitchUser(flags);
  const r = resolvePr(String(num), flags);
  for (const l of r.lines) console.log(l);
  if (r.code) process.exit(1);
}
