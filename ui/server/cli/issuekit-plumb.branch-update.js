// issuekit branch update <N> (#180): merge the base into issue N's branch when it has no pull
// request yet, in the issue's tree, and commit the merge. The merge and its checks are #172's
// (`mergeBase` of issuekit-plumb.resolve.js). An open pull request goes to `pr update --resolve`;
// a How far of "no commit" is refused before the merge. It pushes nothing. With `--upstream`
// (#236) it takes the base repo update instead and stops before the commit
// (issuekit-plumb.branch-update.upstream.js).
import { issueKeyOf, verbRepos } from "./issuekit-lib.js";
import { gh } from "./issuekit-remote.js";
import { gitRunIn } from "./issuekit-checkout.js";
import { readOpenPr } from "./issuekit-push.js";
import { locateIssueTree } from "./issue-tree.js";
import { readCommitHowFar } from "./issuekit-commit.howfar.js";
import { mergeBase, remoteOf, remoteRepo, resolveCommand } from "./issuekit-plumb.resolve.js";
import { cwdInHome, renderIssueRef } from "../../lib/github-context.js";
import { branchIsForIssue, issueNamePart } from "../../lib/branch-issue.js";
import { baseRepoSettingsDir } from "./base-repo.js";
import { takeUpdate } from "./issuekit-plumb.branch-update.upstream.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-push.open-pr.js").OpenPr} OpenPr */
/** @typedef {import("./issuekit-plumb.resolve.js").Outcome} Outcome */
/**
 * Test seams: `cwd` the folder the verb runs in; `locate` finds the issue's tree; `repos` the code
 * repo, issues repo and cite form; `readPr` the branch's open pull request; `howFar` the How far
 * refusal ("" allows); `gh` the gh runner the How far read uses; `env` the environment git commits
 * with; `guarded` the configured dev and prod branches, never merged into; `pushToMain` the main
 * branch when the way is push-to-main (the `--upstream` update then runs on it, in the main checkout).
 * @typedef {{ cwd?: string, locate?: typeof locateIssueTree,
 *   repos?: () => { code: string, issues: string, form: import("../../lib/github-context.js").IssueRefForm },
 *   readPr?: (branch: string) => OpenPr, howFar?: () => string, gh?: typeof gh,
 *   env?: Record<string, string | undefined>, guarded?: string[],
 *   pushToMain?: string | null }} BranchUpdateDeps */

/** The command, as every message names it. @param {string} num */
export const branchUpdateCommand = (num) => `issuekit branch update ${num}`;

/** The How far refusal of issue `num` ("" allows); an issue that cannot be read is refused here,
 * since this merge is committed without the commit gate. @param {string} repo the issues repo
 * @param {string} num @param {typeof gh} ghFn */
function howFarOrRefuse(repo, num, ghFn) {
  const r = readCommitHowFar(repo, num, ghFn);
  if ("unreadable" in r)
    throw new Error(`issue #${num} could not be read from ${repo} (${r.unreadable}), so its How far line is unknown; nothing done.`); // prettier-ignore
  return r.refusal;
}

/** Refuse unless the branch has no open pull request. @param {OpenPr} open @param {string} branch */
function assertNoPr(open, branch) {
  if (open.state === "open")
    throw new Error(`${branch} has an open pull request (#${open.pr}); nothing done. Run \`${resolveCommand(String(open.pr))}\` instead.`); // prettier-ignore
  if (open.state === "unreadable")
    throw new Error(`the open pull request of ${branch} could not be read (${open.reason}); nothing done.`); // prettier-ignore
}

/** Refuse a branch that is a base (the merge base, the configured dev or prod branch) or is not
 * issue `num`'s own (`branchIsForIssue`). @param {string} tree @param {string} head
 * @param {string[]} bases @param {string} num @param {boolean} inHome (#283) */
function assertIssueBranch(tree, head, bases, num, inHome) {
  if (bases.includes(head))
    throw new Error(`${tree} is on ${head}, a base branch; branch update merges only into issue #${num}'s own branch. Nothing done.`); // prettier-ignore
  if (!branchIsForIssue(head, issueKeyOf(num), { inHome }))
    throw new Error(`${tree} is on ${head}, which is not issue #${num}'s branch (<prefix>/${issueNamePart(issueKeyOf(num))}-<slug>); nothing done.`); // prettier-ignore
}

/** The branch check: under push-to-main the base repo update (#236) runs on the main branch
 * `toMain`, in the main checkout; else the tree must be on issue `num`'s own branch.
 * @param {string} tree @param {string} head @param {string | null} toMain @param {string[]} bases
 * @param {string} num @param {boolean} inHome */
function assertUpdateBranch(tree, head, toMain, bases, num, inHome) {
  if (!toMain) assertIssueBranch(tree, head, bases, num, inHome);
  else if (head !== toMain)
    throw new Error(`${tree} is on ${head}; under push-to-main the base repo update runs in the main checkout on ${toMain}. Nothing done.`); // prettier-ignore
}

/** Refuse when the worktree's remote is not the code repo the pull request is read from (as
 * `pr update --resolve` does). @param {ReturnType<typeof gitRunIn>} g
 * @param {string} remote @param {string} code @param {string} head @param {string} tree */
function assertCodeRepo(g, remote, code, head, tree) {
  const { url, own, same } = remoteRepo(g, remote, code);
  if (!same)
    throw new Error(`the pull request of ${head} is read from ${code}, but the worktree ${tree} pushes to ${own ?? `"${url}"`} (remote ${remote}); nothing done. Run it with --repo ${own ?? "<owner/name>"} or from that repository's own folder.`); // prettier-ignore
}

/**
 * The verb's work: find issue N's tree, check it has no open pull request and that How far allows
 * a commit, then start the merge of `base` or finish the one in progress. Throws a refusal; returns
 * what to print and the exit code.
 * @param {string} num @param {string} base the pull-request target (`prTarget`) @param {Flags} flags
 * @param {BranchUpdateDeps} [deps] @returns {Outcome} */
export function branchUpdate(num, base, flags, deps = {}) {
  if (!/^\d+$/.test(num)) throw new Error(`branch update needs an issue number: \`${branchUpdateCommand("<N>")}\``); // prettier-ignore
  const cwd = deps.cwd ?? process.cwd();
  // #283: in the home of a repo key its number's worktree and branch are its own too.
  const inHome = cwdInHome(issueKeyOf(num), cwd);
  const at = (deps.locate ?? locateIssueTree)(num, cwd, { inHome });
  if ("error" in at) throw new Error(`issue #${num}: ${at.error}; nothing done.`);
  const { worktree: tree, branch: head } = at;
  const toMain = flags.upstream === true ? (deps.pushToMain ?? null) : null;
  assertUpdateBranch(tree, head, toMain, [base, ...(deps.guarded ?? [])], num, inHome);
  const repos = (deps.repos ?? (() => verbRepos(flags, cwd)))();
  const g = gitRunIn(tree);
  const remote = remoteOf(g, head);
  assertCodeRepo(g, remote, repos.code, head, tree);
  assertNoPr((deps.readPr ?? ((b) => readOpenPr(repos.code, b)))(head), head);
  // The base repo update (#236) stops before its commit, so How far is judged by `issuekit commit`.
  if (flags.upstream === true)
    return takeUpdate({ tree, head, num, codeRepo: repos.code, settingsDir: baseRepoSettingsDir(cwd), g }); // prettier-ignore
  const stop = (deps.howFar ?? (() => howFarOrRefuse(repos.issues, num, deps.gh ?? gh)))();
  if (stop) throw new Error(`the issue's How far line refuses this commit:\n  ${stop}`);
  const tag = ` ${renderIssueRef(issueKeyOf(num), repos.form)}`;
  const env = deps.env ?? process.env;
  return mergeBase({ tree, head, base, remote, target: `${remote}/${base}`, again: branchUpdateCommand(num), tag, subject: `merge: ${base} into ${head}${tag}`, mark: "branch-update", g, env }); // prettier-ignore
}

/** `issuekit branch update <N>`: print the outcome; exit 1 when the merge is left open.
 * @param {string} num @param {string} base @param {Flags} flags
 * @param {string[]} guarded the configured dev and prod branches
 * @param {string | null} [pushToMain] the main branch when the way is push-to-main */
export function cmdBranchUpdate(num, base, flags, guarded, pushToMain = null) {
  const r = branchUpdate(num, base, flags, { guarded, pushToMain });
  for (const l of r.lines) console.log(l);
  if (r.code) process.exit(1);
}
