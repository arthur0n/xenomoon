// Where an issue is built, found the way `issuekit worktree <N>` decides it (#180): Publish and
// the issuekit verbs read the same tree. The way comes from `branchDoctrine` (a child repo with no
// settings reads its workspace parent's), the place from `buildPlace`. Imports no core/config.js,
// so it loads with no bound domain.
import { existsSync } from "node:fs";
import { codeFolder, run } from "./issuekit-lib.js";
import { buildPlace, mainCheckout, worktreePath } from "./issuekit-worktree.js";
import { branchDoctrine } from "./issuekit-push.js";

/** Where the issue is built: its worktree, the branch checked out there, its head commit, and
 * the project's main code checkout (`main`; not the project folder when the code is a child repo).
 * @typedef {{ worktree: string, branch: string, head: string, main: string }} IssueTree */
/** @typedef {ReturnType<typeof branchDoctrine>} Doctrine */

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

/** @typedef {{ doctrine?: (dir: string) => Doctrine, mainOf?: (dir: string) => string,
 *   exists?: (p: string) => boolean, git?: typeof gitOut }} LocateIo */

/** The folder the issue is built in: its sibling worktree when there is one; else the main
 * checkout for a way with no built-in worktrees (`buildPlace` "branch" or "main"); else why it
 * cannot be found. @param {string} issue @param {string} projectDir @param {LocateIo} io
 * @returns {{ worktree: string, main: string, inMain: boolean, ways: Doctrine } | { error: string, main?: string }} */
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
  const sibling = worktreePath(main, issue);
  if (exists(sibling)) return { worktree: sibling, main, inMain: false, ways };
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
 * @returns {IssueTree | { error: string, main?: string }} */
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
  const head = git(["rev-parse", "HEAD"], worktree).toLowerCase();
  if (!head) return { error: `the head commit of ${worktree} cannot be read` };
  return { worktree, branch, head, main };
}
