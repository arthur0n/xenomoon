// Where a project's library is (#76): the one place that knows its two parts. The client part sits
// in the change folder (`docs/library`, delivered with the change); the internal part sits in the
// project folder (`.claude/library`, never in a worktree) and must be a folder git does not deliver.
// Pure over its arguments: no process.env, no config.
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { runGit } from "../../../lib/git-identity.facts.js";
import { CLIENT_LIBRARY_DIR, INTERNAL_LIBRARY_DIR } from "../../../lib/library-paths.js";
import { realAsFarAsExists } from "../../../lib/project-paths.js";
import { AUDIENCES } from "../../../lib/records.js";

/** The two parts' folders: one home in ui/lib (the edit guard reads them too), re-exported here. */
export { CLIENT_LIBRARY_DIR, INTERNAL_LIBRARY_DIR };
/** The kinds of a project library: one folder each, one record per file. */
export const PROJECT_LIBRARY_KINDS = /** @type {const} */ ([
  "business-rules",
  "decisions",
  "findings",
]);
/** The one plain (non-record) file of a project library. */
export const PROJECT_FILE = "project.md";
/** The line `.gitignore` needs so the internal part is not delivered. */
export const INTERNAL_IGNORE_LINE = `${INTERNAL_LIBRARY_DIR}/`;

/** The client part's root. @param {string} changeDir @returns {string} */
export function clientLibraryRoot(changeDir) {
  return path.join(changeDir, CLIENT_LIBRARY_DIR);
}

/** The internal part's root, always from the project folder. @param {string} projectDir @returns {string} */
export function internalLibraryRoot(projectDir) {
  return path.join(projectDir, INTERNAL_LIBRARY_DIR);
}

/**
 * The root a record of `audience` goes to: `client` → the change folder's part, `internal` → the
 * project folder's part. Any other audience throws.
 * @param {string} audience
 * @param {{ projectDir: string, changeDir: string }} dirs
 * @returns {string}
 */
export function libraryRootFor(audience, { projectDir, changeDir }) {
  if (audience === "client") return clientLibraryRoot(changeDir);
  if (audience === "internal") return internalLibraryRoot(projectDir);
  throw new Error(`audience \`${String(audience)}\` is not one of ${AUDIENCES.join("|")}`);
}

/** The deepest existing folder on the way to the internal part: the part itself, `.claude`, else
 * the project folder; git is asked from there so a repo nested at `.claude` or `.claude/library`
 * is the one that answers. @param {string} projectDir @returns {string} */
function askFrom(projectDir) {
  const dirs = [internalLibraryRoot(projectDir), path.join(projectDir, ".claude"), projectDir];
  return dirs.find((d) => existsSync(d) && statSync(d).isDirectory()) ?? projectDir;
}

/**
 * Why an internal record written under the project folder's `.claude/library` could reach a client,
 * or null when it cannot: the folder is ignored by the repo that holds it and holds no tracked
 * file, or it is in no git repo. Git is asked from the deepest existing folder on the way
 * (`askFrom`), with the path relative to that repo's top level. `git check-ignore -q` exits 0
 * ignored, 1 not ignored, 128 outside a repo; the trailing slash asks about the folder even before
 * it exists (git 2.51.2). `--no-index` asks the rules alone (a tracked path would answer 1,
 * git-check-ignore(1)); a tracked file is delivered even when a rule ignores it, so `git ls-files`
 * is asked too. A repo whose top level is the part itself cannot ignore it: refused.
 * @param {string} projectDir
 * @param {import("../../../lib/git-identity.facts.js").GitRun} [run]
 * @returns {string | null}
 */
export function internalLibraryRefusal(projectDir, run = runGit) {
  const from = askFrom(projectDir);
  const top = run("git", ["rev-parse", "--show-toplevel"], { cwd: from });
  if (top.status === 128 && /not a git repository/i.test(top.stderr)) return null;
  if (top.status !== 0) throw new Error(`git rev-parse failed in ${from}: ${top.stderr.trim()}`);
  const repo = top.stdout.trim();
  const rel = path
    .relative(repo, realAsFarAsExists(internalLibraryRoot(projectDir)))
    .split(path.sep)
    .join("/");
  const ignored = rel
    ? run("git", ["check-ignore", "-q", "--no-index", `${rel}/`], { cwd: repo })
    : { status: 1, stdout: "", stderr: "" };
  if (ignored.status !== 0 && ignored.status !== 1)
    throw new Error(`git check-ignore failed in ${repo}: ${ignored.stderr.trim()}`);
  const listed = run("git", ["ls-files", "--", rel || "."], { cwd: repo });
  if (listed.status !== 0)
    throw new Error(`git ls-files failed in ${repo}: ${listed.stderr.trim()}`);
  const tracked = listed.stdout.split("\n").filter(Boolean).length;
  return ignored.status === 0 && tracked === 0
    ? null
    : refusalText({ projectDir, repo, rel, ignored: ignored.status === 0, tracked });
}

/** The refusal's text: what would be delivered, then each step that stops it, in the repo named.
 * @param {{ projectDir: string, repo: string, rel: string, ignored: boolean, tracked: number }} f
 * @returns {string} */
function refusalText({ projectDir, repo, rel, ignored, tracked }) {
  const why = [
    `internal records are not written: git would deliver \`${INTERNAL_LIBRARY_DIR}\` of ${projectDir} to the client.`,
  ];
  if (!ignored)
    why.push(
      rel
        ? `Add the line \`${rel}/\` to its .gitignore. That repository is ${repo}.`
        : `${repo} is a git repository of its own: move it out of the project folder.`,
    );
  if (tracked > 0)
    why.push(
      `${tracked} file(s) already tracked there must leave git's tracking first: \`git rm -r --cached ${rel || "."}\` in ${repo}.`,
    );
  return why.join(" ");
}
