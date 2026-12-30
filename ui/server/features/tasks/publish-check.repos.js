// The Publish check at a workspace of 2+ repos (#198): each child's facts are read as a one-repo
// project's (its code repo, its way of working else the parent's, its citing PR, its local branches);
// the issue is ready only when at least one child takes part and every child that takes part is
// ready by the one-repo rule. Merged stays the PR's state, never ancestry; any failed read refuses.
import { branchIsForIssue } from "../../../lib/branch-issue.js";
import { issueLabel, parseIssueRef } from "../../../lib/issue-ref.js";
import { citedHas } from "../../../lib/github-context.js";
import { issueName, landingCommit, prTargetOf } from "../../cli/issue-landing.js";
import { citedIssues } from "../../cli/issuekit-push.js";
import { markBaseSteps, runGitSteps } from "../../cli/base-repo.js";

/** @template T @typedef {import("../../cli/base-repo.js").GitSteps<T>} GitSteps */
/** @typedef {import("./publish-check.js").PublishFacts} PublishFacts */
/** @typedef {import("./publish-check.js").Readiness} Readiness */
/** @typedef {import("../../cli/issue-landing.js").CitingPr} CitingPr */
/** One child's part of the check: its name and main checkout, its citing PR, whether it landed
 * (`merged`: the one-repo `landingOf`), its landing commit, whether it takes part, and its facts.
 * @typedef {{ child: string, dir: string, pr: CitingPr | null, merged: boolean,
 *   landing: string | null, takesPart: boolean, facts: PublishFacts }} RepoFacts */
/** What publish-check.js hands over (no import back): one child's facts read in `dir`, a
 * deadline-wrapped git in `dir`, and the one-repo landing rule.
 * @typedef {{ one: (dir: string) => PublishFacts, git: (dir: string) => (a: string[]) => string,
 *   landed: (f: PublishFacts) => "merged" | undefined }} Kit */

/** Facts with nothing read yet; `inHome` (#283) kept when the repo read is the issue's home.
 * @param {string} n @param {boolean} [inHome] @returns {PublishFacts} */
export const emptyFacts = (n, inHome) => ({
  ...(inHome ? { inHome } : {}),
  issue: n,
  errors: [],
  howFar: "none",
  ways: null,
  pr: null,
  promotion: null,
  mainCommit: null,
  deployWorkflow: "",
  run: null,
  branchLeft: false,
  worktrees: [],
});

/** `text` said of the child `child`. @param {string} child @param {string} text */
export const named = (child, text) => `${child} · ${text}`;

/** The issue as these lines name it: a repo key as `x#12` (#265), else in the project's form.
 * @param {Pick<PublishFacts, "issue" | "form">} f */
const nameOf = (f) =>
  parseIssueRef(f.issue)?.repo ? issueLabel(f.issue) : issueName(f.issue, f.form);

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** The branch names of git's lines. @param {string} out */
const lines = (out) =>
  out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** Whether `branch` holds a commit citing the issue that `base` does not, as git steps in `repo`:
 * a commit of the base repo (#236) cites nothing. THROWS when git cannot be read.
 * @param {string} repo @param {string} base @param {string} branch @param {PublishFacts} f
 * @returns {GitSteps<boolean>} */
export function* citesSteps(repo, base, branch, f) {
  const revs = [`${base}..${branch}`];
  const log = yield { repo, args: ["log", "--format=%H%x09%s", ...revs] };
  if (log.status !== 0) throw new Error(`git log ${revs[0]} failed in ${repo || "the repo"}`);
  /** @type {{ sha: string, subject: string, base?: boolean }[]} */
  const listed = lines(log.out).map((l) => {
    const [sha = "", ...rest] = l.split("\t");
    return { sha, subject: rest.join("\t") };
  });
  const commits = yield* markBaseSteps(repo, listed, revs);
  const form = f.form ?? "hash";
  // A repo key cites as `(x#12)` (#265): citedIssues reads it as `x#12`; a bare number as before;
  // in its home (#283, `f.inHome`) `(#12)` cites `x#12` too.
  return citedHas(citedIssues(commits, form), f.issue, f);
}

/** citesSteps with the Kit's git (a string, THROWS on a failure).
 * @param {(a: string[]) => string} git @param {string} base @param {string} branch
 * @param {PublishFacts} f */
export const cites = (git, base, branch, f) =>
  runGitSteps(citesSteps("", base, branch, f), (args) => {
    try {
      return { status: 0, out: git(args) };
    } catch (e) {
      return { status: 1, out: "", err: why(e) };
    }
  });

/** The child's local side: does a checked-out branch (main checkout or a registered worktree) name
 * the issue or hold a commit citing it that its base does not; and the branches named for the issue
 * that are checked out nowhere. Throws when git cannot be read.
 * @param {PublishFacts} f @param {(a: string[]) => string} git
 * @returns {{ local: boolean, stray: string[] }} */
function localSide(f, git) {
  const checked = lines(git(["worktree", "list", "--porcelain"]))
    .filter((l) => l.startsWith("branch refs/heads/"))
    .map((l) => l.slice("branch refs/heads/".length));
  const all = lines(git(["branch", "--list", "--format=%(refname:short)"]));
  const forIssue = (/** @type {string} */ b) => branchIsForIssue(b, f.issue, f);
  const stray = all.filter((b) => forIssue(b) && !checked.includes(b));
  const w = f.ways;
  const base = w ? (prTargetOf(w) ?? w.main) : null;
  const bases = [base, w?.main, w?.develop];
  const local = checked.some(
    (b) => forIssue(b) || (base !== null && !bases.includes(b) && cites(git, base, b, f)),
  );
  return { local, stray };
}

/** One child read: its facts, its local side, its error lines named for it.
 * @param {{ name: string, dir: string }} child @param {Kit} kit
 * @returns {{ entry: RepoFacts, errors: string[] }} */
function readChild(child, kit) {
  const f = kit.one(child.dir);
  const errors = f.errors.map((e) => named(child.name, e));
  let side = { local: false, stray: /** @type {string[]} */ ([]) };
  try {
    side = localSide(f, kit.git(child.dir));
  } catch (e) {
    errors.push(named(child.name, `cannot read the local branches: ${why(e)}`));
  }
  if (!f.pr)
    for (const b of side.stray)
      errors.push(named(child.name, `branch ${b} of ${nameOf(f)} is checked out nowhere — make its worktree or delete it`)); // prettier-ignore
  const entry = {
    child: child.name,
    dir: child.dir,
    pr: f.pr,
    merged: kit.landed(f) === "merged",
    landing: landingCommit(f),
    takesPart: !!f.pr || !!f.mainCommit || side.local,
    facts: f,
  };
  return { entry, errors };
}

/** The facts of issue `n` at a workspace of the children `repos`, in manifest order: How far as
 * read once at the issue's home (#265), the way and form from the first child, and `repos`, one
 * entry per child; `errors` holds every child's failed reads and branches checked out nowhere,
 * each named for its child.
 * @param {string} n @param {{ name: string, dir: string }[]} repos @param {Kit} kit
 * @param {PublishFacts["howFar"]} howFar @returns {PublishFacts} */
export function gatherRepos(n, repos, kit, howFar) {
  const f = emptyFacts(n);
  /** @type {RepoFacts[]} */ const list = [];
  for (const child of repos) {
    const { entry, errors } = readChild(child, kit);
    list.push(entry);
    f.errors.push(...errors);
  }
  f.howFar = howFar;
  const first = list[0]?.facts;
  if (first) {
    f.ways = first.ways;
    if (first.form) f.form = first.form;
  }
  f.repos = list;
  return f;
}

/** Ready only when no read failed, at least one child takes part, and every child that takes
 * part is ready by `one`, the one-repo rule; each missing line names its child.
 * @param {PublishFacts} f @param {(f: PublishFacts) => Readiness} one @returns {Readiness} */
export function reposReady(f, one) {
  const list = f.repos ?? [];
  if (f.errors.length) return { ready: false, missing: f.errors.join("; ") };
  const part = list.filter((r) => r.takesPart);
  if (!part.length)
    return { ready: false, missing: `no repo has a pull request or a checked-out branch of ${nameOf(f)} (looked at ${list.map((r) => r.child).join(", ")})` }; // prettier-ignore
  /** @type {string[]} */ const missing = [];
  /** @type {string[]} */ const notes = skippedLines(list, f);
  for (const r of part) {
    const v = one(r.facts);
    if (!v.ready) missing.push(named(r.child, v.missing));
    else if (v.note) notes.push(named(r.child, v.note));
  }
  if (missing.length) return { ready: false, missing: missing.join("; ") };
  return notes.length ? { ready: true, note: notes.join("; ") } : { ready: true };
}

/** The line of each child with no work for the issue (#265): skipped, not refused.
 * @param {RepoFacts[]} list @param {PublishFacts} f @returns {string[]} */
export const skippedLines = (list, f) =>
  list
    .filter((r) => !r.takesPart)
    .map((r) => named(r.child, `skipped: no pull request, commit on main or branch of ${nameOf(f)}`)); // prettier-ignore

/** "merged" when every child that takes part landed (and one does). @param {RepoFacts[]} list */
export const reposLanding = (list) => {
  const part = list.filter((r) => r.takesPart);
  return part.length && part.every((r) => r.merged) ? /** @type {const} */ ("merged") : undefined;
};
