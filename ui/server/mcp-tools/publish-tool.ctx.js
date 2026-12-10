// The readers of the publish tool (#159): where an issue is built, and its How far line.
// Each reuses the existing issuekit helpers (the worktree path of `issuekit worktree`, the repos
// and the "How far" read of the push gate and the Publish check); the tool injects fakes in tests.
import { existsSync } from "node:fs";
import { readHowFar } from "../cli/how-far.js";
import { codeFolder, run, verbRepos } from "../cli/issuekit-lib.js";
import { mainCheckout, worktreePath } from "../cli/issuekit-worktree.js";
import { parseJson } from "./publish-parts.io.js";
import { builtInWorktrees, readWaysOfWorking, waysUseBranches } from "../../lib/ways-of-working.js";

/** @typedef {import("../cli/how-far.js").HowFar} HowFar */
/** Where the issue is built: its worktree, the branch checked out there, its head commit, and
 * the project's main code checkout (`main`; not the project folder when the code is a child repo).
 * @typedef {{ worktree: string, branch: string, head: string, main: string }} IssueTree */

/** Milliseconds one git or gh read may take. */
const READ_TIMEOUT_MS = 30_000;

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** One git read in `cwd`: its trimmed output, "" when it failed. @param {string[]} args
 * @param {string} cwd */
const gitOut = (args, cwd) => {
  const r = run("git", args, { cwd, allowFail: true, timeout: READ_TIMEOUT_MS });
  return r.status === 0 ? r.out : "";
};

/** @typedef {{ readWays?: typeof readWaysOfWorking, mainOf?: (dir: string) => string,
 *   exists?: (p: string) => boolean, git?: typeof gitOut }} LocateIo */
/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */

/** The folder the issue is built in: its sibling worktree when there is one; else the main
 * checkout for a way with no built-in worktrees; else why it cannot be found.
 * @param {string} issue @param {string} projectDir @param {LocateIo} io
 * @returns {{ worktree: string, main: string, inMain: boolean, ways: WaysOfWorking | null } | { error: string, main?: string }} */
function folderOf(issue, projectDir, io) {
  const { readWays = readWaysOfWorking, exists = existsSync } = io;
  const mainOf = io.mainOf ?? ((/** @type {string} */ dir) => mainCheckout(codeFolder(dir)));
  let main, ways;
  try {
    main = mainOf(projectDir);
    ways = readWays(projectDir);
  } catch (e) {
    return { error: why(e) };
  }
  const sibling = worktreePath(main, issue);
  if (exists(sibling)) return { worktree: sibling, main, inMain: false, ways };
  if (ways && !builtInWorktrees(ways)) return { worktree: main, main, inMain: true, ways };
  return { error: `there is no worktree at ${sibling} (\`issuekit worktree ${issue}\` makes it)`, main }; // prettier-ignore
}

/** Where the issue is built, as `issuekit worktree <N>` decides it (issuekit-worktree.js
 * `cmdWorktree`): its sibling worktree (`worktreePath` beside the main checkout) when there is
 * one; else, for a way with no built-in worktrees (`builtInWorktrees`: push-to-main, or
 * `worktree: false`), the main checkout and what is checked out there, which must not be the
 * base under a way on branches. With its branch and head, or why it cannot be found. `io`
 * replaces the reads in tests. When the issue's tree is gone (no sibling, or the main checkout is
 * back on its base), the error carries the main checkout (`main`) for the parts that need no tree.
 * @param {string} issue @param {string} projectDir @param {LocateIo} [io]
 * @returns {IssueTree | { error: string, main?: string }} */
export function locateIssueTree(issue, projectDir, io = {}) {
  const git = io.git ?? gitOut;
  const at = folderOf(issue, projectDir, io);
  if ("error" in at) return at;
  const { worktree, main, inMain, ways } = at;
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"], worktree);
  if (!branch || branch === "HEAD") return { error: `the worktree ${worktree} is on no branch` };
  const onBase = branch === ways?.main || branch === ways?.develop;
  if (inMain && onBase && waysUseBranches(ways))
    return { error: `the main checkout ${worktree} is on ${branch}, not on the branch of #${issue}`, main }; // prettier-ignore
  const head = git(["rev-parse", "HEAD"], worktree).toLowerCase();
  if (!head) return { error: `the head commit of ${worktree} cannot be read` };
  return { worktree, branch, head, main };
}

/** The issue's "How far" line, read from its body on the project's issues repo (`verbRepos`, as
 * the push gate reads it). Throws when the issue cannot be read.
 * @param {string} issue @param {string} projectDir @returns {HowFar} */
export function readIssueHowFar(issue, projectDir) {
  const dir = codeFolder(projectDir);
  const repos = verbRepos({}, dir, "publish");
  const r = run("gh", ["issue", "view", issue, "-R", repos.issues, "--json", "body"], {
    cwd: dir,
    timeout: READ_TIMEOUT_MS,
  });
  const parsed = /** @type {{ body?: unknown } | null} */ (parseJson(r.out));
  if (!parsed) throw new Error(`gh issue view ${issue} printed no JSON`);
  return readHowFar(parsed.body);
}
