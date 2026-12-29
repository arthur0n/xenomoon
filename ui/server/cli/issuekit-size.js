// `issuekit size <N> [--base B]` (#324): the changed lines of issue N, added plus removed, code
// included, in every repo of the project: the issue's own commits (those whose message cites the
// issue in the project's form, github-context.js citesIssue: `(#N)` or `(issue N)`), everything
// uncommitted (staged or not) and the new files. The commits are those on HEAD and not on the
// base branch; when HEAD has none of its own (the change is already pushed), those in HEAD's
// history. A review record of an issue on the small route writes this count (issuekit-record.js,
// recordCount): there the base is the project's recorded target branch, never a flag, and a git
// read that fails refuses the record. Over SMALL_LIMIT the review needs the reviewer's line on the
// size (ui/lib/issue-kinds.gate.js reviewRule).
import { readFileSync } from "node:fs";
import path from "node:path";
import { run, str, verbRepos } from "./issuekit-lib.js";
import { findWorkspace } from "../../lib/workspace.js";
import { citesIssue } from "../../lib/github-context.js";
import { SMALL_LIMIT } from "../../lib/issue-kinds.gate.js";
import { isSmall } from "./issuekit-record.tests.js";
import { branchDoctrine } from "./issuekit-push.js";
import { prTarget } from "./issuekit-plumb.js";

/** @typedef {import("../../lib/github-context.js").IssueRefForm} IssueRefForm */
/** git's output in `cwd`; throws when git fails. @typedef {(args: string[], cwd: string) => string} GitFn */
/** @typedef {{ dir: string, commits: number, uncommitted: number, added: number }} RepoCount */
/** @typedef {{ total: number, repos: RepoCount[] }} SizeCount */
/** The base branch of the repo at `dir`, or null when none is known. @typedef {(dir: string) => string | null} BaseOf */
/** How a repo is counted: `issue`, its cite `form` and the `git` and `read` to use.
 * @typedef {{ issue: string, form: IssueRefForm, git: GitFn, read?: (f: string) => string }} CountWith */

/** The git that throws when git fails, over the command runner `runCmd` (issuekit-lib `run`; a test
 * gives its own). @param {typeof run} [runCmd] @returns {GitFn} */
export const strictGitOver =
  (runCmd = run) =>
  (args, cwd) => {
    const r = runCmd("git", args, { allowFail: true, cwd });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${r.err || r.out || `exit ${r.status}`}`); // prettier-ignore
    return r.out;
  };
const strictGit = strictGitOver();

/** Added plus removed of `git … --numstat` output; a binary file ("-") counts 0.
 * @param {string} out @returns {number} */
export function numstatLines(out) {
  let n = 0;
  for (const line of out.split("\n")) {
    const [a, r] = line.split("\t");
    if (/^\d+$/.test(a ?? "")) n += Number(a);
    if (/^\d+$/.test(r ?? "")) n += Number(r);
  }
  return n;
}

/** The lines of a new file: its newline count, plus one for a last line with none.
 * @param {string} file @param {(f: string) => string} read */
function fileLines(file, read) {
  const text = read(file);
  if (!text) return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** The revisions the issue's commits are looked for in, against `origin/<base>`: HEAD's own
 * commits; HEAD's history when it has none of its own (equal to the base: already pushed). THROWS
 * when the base is past HEAD and holds it: nothing to count against.
 * @param {string} dir @param {string | null} base @param {GitFn} git @returns {string[]} */
function revsOf(dir, base, git) {
  if (!base) return ["HEAD", "--not", "--remotes"];
  const ahead = Number(git(["rev-list", "--count", `origin/${base}..HEAD`], dir));
  const behind = Number(git(["rev-list", "--count", `HEAD..origin/${base}`], dir));
  if (ahead > 0) return ["HEAD", `^origin/${base}`];
  if (behind > 0)
    throw new Error(`origin/${base} contains HEAD of ${dir}: nothing to count against`);
  return ["HEAD"];
}

/** The commits in `revs` whose message cites `issue` in `form` (citesIssue, the one cite reader;
 * git's fixed-string grep on the number only narrows the list). @param {string} dir
 * @param {string[]} revs @param {CountWith} w @returns {string[]} */
function issueCommits(dir, revs, w) {
  const out = w.git(["log", "-F", `--grep=${w.issue}`, "--format=%H%x1f%B%x1e", ...revs], dir);
  return out
    .split("\x1e")
    .map((rec) => rec.replace(/^\s+/, "").split("\x1f"))
    .filter(
      ([sha, msg]) => /^[0-9a-f]{40}$/.test(sha ?? "") && citesIssue(msg ?? "", w.issue, w.form),
    )
    .map(([sha]) => sha ?? "");
}

/** The changed lines of the issue in the repo at `dir`. `base`: the base branch, whose `origin/`
 * ref the issue's commits are not on (revsOf); null: the commits on no remote branch. Throws when a
 * git read fails or the base contains HEAD.
 * @param {string} dir @param {string | null} base @param {CountWith} w @returns {RepoCount} */
export function repoCount(dir, base, w) {
  const { git, read = (f) => readFileSync(f, "utf8") } = w;
  const shas = issueCommits(dir, revsOf(dir, base, git), w);
  const commits = shas.reduce((n, sha) => n + numstatLines(git(["show", "--numstat", "--format=", sha], dir)), 0); // prettier-ignore
  const uncommitted = numstatLines(git(["diff", "HEAD", "--numstat"], dir));
  const added = git(["ls-files", "--others", "--exclude-standard"], dir)
    .split("\n")
    .filter(Boolean)
    .reduce((n, f) => n + fileLines(path.join(dir, f), read), 0);
  return { dir, commits, uncommitted, added };
}

/** The repo folders of the project at `cwd`: each repo of its workspace, else its git root. Run in
 * a linked worktree of a workspace child, that worktree stands in for its child (same git common
 * dir): the change is there, not in the manifest checkout.
 * @param {string} cwd @param {GitFn} git @returns {string[]} */
export function repoDirs(cwd, git) {
  const top = git(["rev-parse", "--show-toplevel"], cwd);
  const ws = findWorkspace(cwd);
  if (!ws?.repos.length) return [top];
  const common = (/** @type {string} */ d) => git(["rev-parse", "--path-format=absolute", "--git-common-dir"], d); // prettier-ignore
  const mine = common(cwd);
  return ws.repos.map((r) => (common(r.dir) === mine ? top : r.dir));
}

/** The changed lines of the issue in every repo of the project at `cwd`, each against `baseOf`.
 * @param {string} cwd @param {BaseOf} baseOf @param {CountWith} w @returns {SizeCount} */
function countAll(cwd, baseOf, w) {
  const repos = repoDirs(cwd, w.git).map((dir) => repoCount(dir, baseOf(dir), w));
  const total = repos.reduce((n, r) => n + r.commits + r.uncommitted + r.added, 0);
  return { total, repos };
}

/** The project's recorded target branch of the repo at `dir` (prTarget with no flag), or null.
 * @type {BaseOf} */
const recordedBase = (dir) => {
  try {
    return prTarget({}, branchDoctrine(dir));
  } catch {
    return null;
  }
};

/** How the project at `cwd` cites an issue in a commit (issuekit-lib verbRepos: the form
 * `issuekit commit` writes). @param {string} cwd @returns {IssueRefForm} */
const projectForm = (cwd) => verbRepos({}, cwd, "record").form;

/** The count a review record writes (#324): every repo against the project's recorded target
 * branch, never a flag of the agent. Any git read that fails, a repo with no recorded target and a
 * target that contains HEAD refuse: `{ error }` with a fixed head.
 * @param {string} issue @param {string} cwd
 * @param {{ git?: GitFn, baseOf?: BaseOf, form?: (cwd: string) => IssueRefForm }} [deps]
 * @returns {{ total: number } | { error: string }} */
export function recordCount(issue, cwd, deps = {}) {
  const baseOf = deps.baseOf ?? recordedBase;
  try {
    const strict = (/** @type {string} */ dir) => {
      const base = baseOf(dir);
      if (!base) throw new Error(`${dir} has no recorded target branch (waysOfWorking)`);
      return base;
    };
    const form = (deps.form ?? projectForm)(cwd);
    return { total: countAll(cwd, strict, { issue, form, git: deps.git ?? strictGit }).total };
  } catch (e) {
    return { error: `the changed lines cannot be counted: ${e instanceof Error ? e.message : String(e)}` }; // prettier-ignore
  }
}

/** The one line `issuekit size` prints. @param {string} issue @param {SizeCount} c */
export function sizeLine(issue, c) {
  const parts = c.repos.map((r) => `${path.basename(r.dir)}: commits ${r.commits}, uncommitted ${r.uncommitted}, new files ${r.added}`); // prettier-ignore
  const over = c.total > SMALL_LIMIT ? `; over ${SMALL_LIMIT}: the review needs a line on the size` : ""; // prettier-ignore
  return `#${issue}: ${c.total} changed lines (${parts.join("; ")})${over}`;
}

/** `issuekit size <N> [--base B]`, for a person: `--base`, else the recorded target, else the
 * commits on no remote branch. @param {string[]} pos @param {import("./issuekit-lib.js").Flags} flags
 * @param {{ cwd?: string, git?: GitFn, log?: (line: string) => void, form?: (cwd: string) => IssueRefForm }} [deps] */
export function cmdSize(pos, flags, deps = {}) {
  const issue = pos[0] ?? "";
  if (!/^[1-9]\d*$/.test(issue)) throw new Error("size needs the issue number: issuekit size <N> [--base B]"); // prettier-ignore
  const { cwd = process.cwd(), git = strictGit, log = console.log } = deps;
  if (flags.base !== undefined && !str(flags.base)) throw new Error("--base needs a branch name");
  const given = str(flags.base);
  const form = (deps.form ?? projectForm)(cwd);
  log(
    sizeLine(
      issue,
      countAll(cwd, (dir) => given ?? recordedBase(dir), { issue, form, git }),
    ),
  );
}

/** The fields a QA or review record of issue `issue` writes (#324). Only an issue on the small
 * route of the board changes: a review gets `changedLines`, counted by `count` (recordCount),
 * never given by the agent; a count that fails refuses. Its size line over SMALL_LIMIT is
 * reviewRule's to ask.
 * @param {{ kind: string, fields: Record<string, unknown>, issue: string, board: () => import("../../lib/types.js").Task[], count: () => { total: number } | { error: string } }} a
 * @returns {{ fields: Record<string, unknown> } | { error: string }} */
export function smallRouteFields(a) {
  if (a.fields.changedLines !== undefined)
    return { error: `the field "changedLines" is counted by issuekit (issuekit size ${a.issue}): remove it from the JSON` }; // prettier-ignore
  if (a.kind !== "review" || !isSmall(a.board(), a.issue)) return { fields: a.fields };
  const c = a.count();
  if ("error" in c) return c;
  return { fields: { ...a.fields, changedLines: String(c.total) } };
}
