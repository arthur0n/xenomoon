// Where an issue is built, found the way `issuekit worktree <N>` decides it (#180): Publish and
// the issuekit verbs read the same tree. The way comes from `branchDoctrine` (a child repo with no
// settings reads its workspace parent's), the place from `buildPlace`. Imports no core/config.js,
// so it loads with no bound domain.
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { branchIsForIssue } from "../../lib/branch-issue.js";
import { linkedWorktreeRoots } from "../../lib/linked-worktrees.js";
import { realPathOr } from "../../lib/project-paths.js";
import { loadWorkspace } from "../../lib/workspace.js";
import { homeChild } from "../../lib/github-context.js";
import { issueLabel } from "../../lib/issue-ref.js";
import { codeFolder, issueKeyOf, run } from "./issuekit-lib.js";
import { buildPlace, mainCheckout, worktreePaths } from "./issuekit-worktree.js";
import { branchDoctrine } from "./issuekit-push.js";

/** Where the issue is built: its worktree, the branch checked out there, its head commit, and
 * the project's main code checkout (`main`; not the project folder when the code is a child repo).
 * @typedef {{ worktree: string, branch: string, head: string, main: string }} IssueTree */
/** @typedef {ReturnType<typeof branchDoctrine>} Doctrine */
/** @typedef {import("../../lib/workspace.js").Workspace} Workspace */

/** Milliseconds one git read may take. */
const READ_TIMEOUT_MS = 30_000;

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** One git read in `cwd`: its trimmed output, "" when it failed. @param {string[]} args
 * @param {string} cwd */
const gitOut = (args, cwd) => {
  const r = run("git", args, { cwd, allowFail: true, timeout: READ_TIMEOUT_MS });
  return r.status === 0 ? r.out : "";
};

/** `inHome` (#283): the repo read is the home of repo key `issue`, where its number's worktree
 * `<main>-N` and branch `fix/N-…` name it too.
 * @typedef {{ doctrine?: (dir: string) => Doctrine, mainOf?: (dir: string) => string,
 *   exists?: (p: string) => boolean, git?: typeof gitOut, inHome?: boolean }} LocateIo */

/** Two worktrees of one issue (#283: its key's and its number's, in its home) are refused, naming
 * both with their heads: which one holds the work is not guessed.
 * @param {string} label @param {string[]} trees @param {typeof gitOut} git @returns {string} */
const twoTrees = (label, trees, git) =>
  `two worktrees hold the work of ${label}: ${trees.map((t) => `${t} (head ${git(["rev-parse", "--short", "HEAD"], t) || "unreadable"})`).join(" and ")}; keep one`; // prettier-ignore

/** The folder the issue is built in: its sibling worktree when there is one (in its home, #283,
 * its number's too; both → refused); else the main checkout for a way with no built-in worktrees
 * (`buildPlace` "branch" or "main"); else why it cannot be found. @param {string} issue
 * @param {string} projectDir @param {LocateIo} io
 * @returns {{ worktree: string, main: string, inMain: boolean, ways: Doctrine } | NoTree} */
function folderOf(issue, projectDir, io) {
  const { exists = existsSync } = io;
  const doctrine = io.doctrine ?? ((/** @type {string} */ dir) => branchDoctrine(codeFolder(dir)));
  const mainOf = io.mainOf ?? ((/** @type {string} */ dir) => mainCheckout(codeFolder(dir)));
  let main, ways;
  try {
    main = mainOf(projectDir);
    ways = doctrine(projectDir);
  } catch (e) {
    return { error: why(e) };
  }
  const [sibling = "", ...more] = worktreePaths(main, issue, io.inHome);
  const found = [sibling, ...more].filter((p) => exists(p));
  if (found.length > 1) return { error: twoTrees(issueLabel(issueKeyOf(issue)), found, io.git ?? gitOut), main, stop: true }; // prettier-ignore
  if (found[0]) return { worktree: found[0], main, inMain: false, ways };
  if (ways && buildPlace(ways) !== "worktree") return { worktree: main, main, inMain: true, ways };
  return { error: `there is no worktree at ${sibling} (\`issuekit worktree ${issue}\` makes it)`, main }; // prettier-ignore
}

/** Where the issue is built, as `issuekit worktree <N>` decides it (issuekit-worktree.js
 * `cmdWorktree`): its sibling worktree (`worktreePath` beside the main checkout) when there is
 * one; else, for a way with no built-in worktrees (push-to-main, or `worktree: false`), the main
 * checkout and what is checked out there, which must not be the base under a way on branches.
 * With its branch and head, or why it cannot be found. `io` replaces the reads in tests. When the
 * issue's tree is gone, the error carries the main checkout (`main`) for the parts that need no tree.
 * @param {string} issue @param {string} projectDir @param {LocateIo} [io]
 * @returns {IssueTree | NoTree} */
export function locateIssueTree(issue, projectDir, io = {}) {
  const git = io.git ?? gitOut;
  const at = folderOf(issue, projectDir, io);
  if ("error" in at) return at;
  const { worktree, main, inMain, ways } = at;
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"], worktree);
  if (!branch || branch === "HEAD") return { error: `the worktree ${worktree} is on no branch` };
  const onBase = branch === ways?.prod || branch === ways?.dev;
  if (inMain && onBase && ways && buildPlace(ways) === "branch")
    return { error: `the main checkout ${worktree} is on ${branch}, not on the branch of #${issue}`, main }; // prettier-ignore
  return headed(worktree, branch, main, git);
}

/** The tree at `worktree` on `branch`, with its head commit, or why the head cannot be read.
 * @param {string} worktree @param {string} branch @param {string} main @param {typeof gitOut} git
 * @returns {IssueTree | { error: string }} */
function headed(worktree, branch, main, git) {
  const head = git(["rev-parse", "HEAD"], worktree).toLowerCase();
  if (!head) return { error: `the head commit of ${worktree} cannot be read` };
  return { worktree, branch, head, main };
}

/** One repo's tree of the issue (#198): `repo` names the workspace child, absent in a one-repo project.
 * @typedef {IssueTree & { repo?: string }} RepoTree */
/** Why there is no tree. `stop` (#283): a refusal, not a tree that is gone: the home repo is not
 * known, or two worktrees hold the work; Publish stops on it and runs nothing.
 * @typedef {{ error: string, main?: string, stop?: true }} NoTree */
/** @typedef {LocateIo & { workspace?: (dir: string) => Workspace | null,
 *   linked?: (main: string) => string[],
 *   home?: (issue: string, dir: string) => { name: string } | null }} TreesIo */

/** The real path of `p` where it exists, else `p` made absolute. @param {string} p */
const real = (p) => realPathOr(p, (x) => path.resolve(x), realpathSync.native);

/** The issue's tree in the workspace child `child` (#198), null when the child has none, or why a
 * registered tree cannot be used: its REGISTERED linked worktree for the issue (a folder of that name
 * alone is not one), which must be on the issue's branch (`branchIsForIssue`: another branch there is
 * an error naming the repo, never a silent skip); else the main checkout when it is on the issue's
 * branch, whatever the way's build place. A child whose checkout cannot be read has none. In the
 * issue's home (`io.inHome`, #283) its number's worktree and branch count too; two registered
 * worktrees of the issue are refused, naming both with their heads.
 * @param {string} issue @param {Workspace["repos"][number]} child @param {TreesIo} io
 * @returns {IssueTree | NoTree | null} */
function childTree(issue, child, io) {
  const git = io.git ?? gitOut;
  let main;
  try {
    main = (io.mainOf ?? mainCheckout)(child.dir);
  } catch {
    return null;
  }
  // The child must be its own checkout: git climbing to a repo above it (the parent) is not its tree.
  if (real(main) !== real(child.dir)) return null;
  const linked = (io.linked ?? linkedWorktreeRoots)(main);
  const trees = worktreePaths(main, issue, io.inHome).filter((p) => linked.includes(real(p)));
  const key = issueKeyOf(issue);
  if (trees.length > 1) return { error: `${child.name}: ${twoTrees(issueLabel(key), trees, git)}`, stop: true }; // prettier-ignore
  const sibling = trees[0];
  if (sibling) {
    const branch = git(["rev-parse", "--abbrev-ref", "HEAD"], sibling);
    if (!branch || branch === "HEAD") return { error: `${child.name}: the worktree ${sibling} is on no branch` }; // prettier-ignore
    if (!branchIsForIssue(branch, key, io))
      return { error: `${child.name}: the worktree ${sibling} is on ${branch}, not on the branch of #${issue}` }; // prettier-ignore
    return headed(sibling, branch, main, git);
  }
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"], main);
  return branchIsForIssue(branch, key, io) ? headed(main, branch, main, git) : null;
}

/** The issue's trees, one per repo (#198). A project that is not a workspace of 2+ repos: today's
 * one tree (`locateIssueTree`) as a list of one, or its error. A 2+-repo workspace: in manifest
 * order, each child that has the issue's tree (`childTree`) with `repo` its name; none → an error
 * naming the repos looked at (no `main`: nothing runs without a tree there). Where the repos keep
 * their own lists (#283, `io.home`: github-context homeChild) only the issue's home child is read,
 * as its home; a bare number there is refused (homeNotKnown).
 * @param {string} issue @param {string} projectDir @param {TreesIo} [io]
 * @returns {RepoTree[] | NoTree} */
export function locateIssueTrees(issue, projectDir, io = {}) {
  let ws;
  try {
    ws = (io.workspace ?? loadWorkspace)(projectDir);
  } catch (e) {
    return { error: why(e) };
  }
  if (!ws || ws.repos.length < 2) {
    const one = locateIssueTree(issue, projectDir, io);
    return "error" in one ? one : [one];
  }
  const read = childrenRead(issue, projectDir, ws, io);
  if ("error" in read) return read;
  const { children, at } = read;
  /** @type {RepoTree[]} */ const trees = [];
  for (const child of children) {
    const t = childTree(issue, child, at);
    if (t && "error" in t) return t;
    if (t) trees.push({ repo: child.name, ...t });
  }
  if (trees.length) return trees;
  return { error: `no repo of the workspace has the work of #${issue} (looked at ${children.map((r) => r.name).join(", ")})` }; // prettier-ignore
}

/** The children of `ws` the issue is looked for in, and the reads to use (#283): where the repos keep
 * their own lists, its home child alone, read as its home; else every child; or why not (a bare
 * number with no home). @param {string} issue @param {string} projectDir @param {Workspace} ws
 * @param {TreesIo} io @returns {{ children: Workspace["repos"], at: TreesIo } | NoTree} */
function childrenRead(issue, projectDir, ws, io) {
  let home;
  try {
    home = (io.home ?? homeChild)(issue, projectDir);
  } catch (e) {
    return { error: why(e), stop: true };
  }
  if (!home) return { children: ws.repos, at: io };
  const name = home.name.toLowerCase();
  return { children: ws.repos.filter((r) => r.name.toLowerCase() === name), at: { ...io, inHome: true } }; // prettier-ignore
}

/** A locate result as a list of trees: a list stays, an error stays, one tree becomes a list of one.
 * @param {RepoTree[] | RepoTree | NoTree} located @returns {RepoTree[] | NoTree} */
export const treesOf = (located) =>
  Array.isArray(located) ? located : "error" in located ? located : [located];

/** The tree of `repo` (#198; absent: the project's one repo) among the located ones, or why there is
 * none, naming the repo. @param {RepoTree[] | RepoTree | NoTree} located
 * @param {string | undefined} repo @param {string} issue @returns {RepoTree | NoTree} */
export function treeFor(located, repo, issue) {
  const trees = treesOf(located);
  if ("error" in trees) return trees;
  const hit = trees.find((t) => t.repo === repo);
  if (hit) return hit;
  const have = trees.map((t) => t.repo ?? "the project").join(", ");
  return { error: repo ? `${repo} has no tree of #${issue} (trees in: ${have})` : `the review names no repo, and #${issue} has trees in ${have}` }; // prettier-ignore
}
