// An outside landing in a project of 2+ repos (#198): ready only when every repo taking part has
// landed. A repo takes part with an open citing PR (it wins over main), a landing on main, a merged
// citing PR (not ancestry), or a checked-out branch named for the issue or citing it ahead of main.
// Any failed read is not ready.
import { citingPr } from "../../cli/issue-landing.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { branchIsForIssue } from "../../../lib/branch-issue.js";
import { commitLands } from "./flow-task.outside.js";
import { citesSteps, emptyFacts } from "./publish-check.repos.js";

/** @typedef {import("../../../lib/types.js").OutsideLanding} OutsideLanding */
/** @typedef {import("./outside-landing.js").GitCall} GitCall */
/** @typedef {import("./outside-landing.js").GitResult} GitResult */
/** @typedef {import("./outside-landing.js").RefForm} RefForm */
/** @template T @typedef {Generator<GitCall, T, GitResult>} GitSteps */
/** @typedef {OutsideLanding & { time: string }} TimedLanding */
/** The reads of one repo, handed in by outside-landing.js: its landings on main (null: failed) and
 * its GitHub code repo and issue form (code null: unknown).
 * @typedef {{ landings: (repo: string) => GitSteps<TimedLanding[] | null>, codeOf: (repo: string) => GitSteps<{ code: string | null, form: RefForm }> }} RepoReads */
/** One repo's answer: landed (its commit and that commit's time; a merged PR's merge time),
 * pending (why not yet), or nothing to do with the issue.
 * @typedef {{ landed: OutsideLanding, time: string } | { pending: string } | { none: true }} RepoAnswer */

/** Thrown inside citingPr's gh to ask for an answer not read yet. */
const NEED = Symbol("need");

/** The newest citing PR into main of `code`, as steps: citingPr is replayed with the gh answers
 * read so far until it needs none more. THROWS on a failed gh read.
 * @param {string} repo @param {string} code @param {string} issue @param {RefForm} form
 * @param {boolean} inHome @returns {GitSteps<import("../../cli/issue-landing.js").CitingPr | null>} */
function* prSteps(repo, code, issue, form, inHome) {
  /** @type {Map<string, GitResult>} */
  const answers = new Map();
  /** The gh call citingPr asked for last, not answered yet. @type {string[]} */
  let need = [];
  /** @param {string[]} args */
  const gh = (args) => {
    const a = answers.get(args.join("\0"));
    if (!a) {
      need = args;
      throw NEED;
    }
    if (a.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")} failed in ${repo}`);
    return a.out;
  };
  for (;;) {
    try {
      return citingPr(gh, code, issue, "main", form, undefined, { inHome });
    } catch (e) {
      if (e !== NEED) throw e;
    }
    const args = need;
    answers.set(args.join("\0"), yield { repo, args, gh: true });
  }
}

/** The base branches never read as unfinished work (as the Publish check's bases). */
const BASES = ["main", "develop"];

/** The checked-out branch of `repo` (its main checkout or a registered worktree) that is named for
 * `issue` or holds a commit citing it that main does not (`citesSteps`, the Publish check's rule);
 * "" when none, null when git failed.
 * @param {string} repo @param {string} issue @param {RefForm} form @param {boolean} inHome
 * @returns {GitSteps<string | null>} */
function* branchSteps(repo, issue, form, inHome) {
  const r = yield { repo, args: ["worktree", "list", "--porcelain"] };
  if (r.status !== 0) return null;
  const names = r.out
    .split("\n")
    .filter((l) => l.startsWith("branch refs/heads/"))
    .map((l) => l.slice("branch refs/heads/".length));
  const named = names.find((b) => branchIsForIssue(b, issue, { inHome }));
  if (named) return named;
  const facts = { ...emptyFacts(issue), form, inHome };
  for (const b of names.filter((n) => !BASES.includes(n))) {
    // The Publish check's own rule, its git read as steps (a base repo commit cites nothing, #236).
    let hit;
    try {
      hit = yield* citesSteps(repo, "main", b, facts);
    } catch {
      return null;
    }
    if (hit) return b;
  }
  return "";
}

/** What one repo shows for `issue`, or null when a read failed. The citing PR is read first: an
 * open one is unfinished work whatever main holds.
 * @param {RepoReads} reads @param {string} repo @param {string} issue
 * @param {string | undefined} landAfter @param {boolean} inHome @returns {GitSteps<RepoAnswer | null>} */
function* repoAnswer(reads, repo, issue, landAfter, inHome) {
  const { code, form } = yield* reads.codeOf(repo);
  if (!code) return null;
  const pr = yield* prSteps(repo, code, issue, form, inHome);
  if (pr && !pr.merged) return { pending: `PR #${pr.number} of ${code} is not merged` };
  const found = yield* reads.landings(repo);
  if (!found) return null;
  const best = found.sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0];
  if (best) return { landed: { repo, ref: best.ref, sha: best.sha }, time: best.time };
  if (pr && commitLands({ cited: [issue], time: pr.mergedAt ?? "" }, issue, landAfter))
    return { landed: { repo, ref: "main", sha: pr.mergeCommit }, time: pr.mergedAt ?? "" };
  const branch = yield* branchSteps(repo, issue, form, inHome);
  if (branch === null) return null;
  return branch ? { pending: `branch ${branch} in ${repo} is not merged` } : { none: true };
}

/**
 * The check over every repo of a 2+-repo project: ready with one commit per landed repo when no
 * repo is pending and none failed; else not ready, saying why. `inHome` (#283): `repos` is the
 * issue's home alone, where `(#N)` and `fix/N-…` name repo key `x#N` too.
 * @param {RepoReads} reads @param {string[]} repos @param {string} issue
 * @param {string | undefined} landAfter @param {boolean} [inHome]
 * `time`: the oldest time of the landed repos' commits (#340).
 * @returns {GitSteps<{ ready: true, outside: OutsideLanding[], time: string } | { ready: false, missing: string }>}
 */
export function* allReposSteps(reads, repos, issue, landAfter, inHome = false) {
  /** @type {OutsideLanding[]} */
  const landed = [];
  /** @type {string[]} */
  const times = [];
  /** @type {string[]} */
  const pending = [];
  /** @type {string[]} */
  const failed = [];
  for (const repo of repos) {
    let a;
    try {
      a = yield* repoAnswer(reads, repo, issue, landAfter, inHome);
    } catch {
      a = null;
    }
    if (!a) failed.push(repo);
    else if ("landed" in a) {
      landed.push(a.landed);
      times.push(a.time);
    } else if ("pending" in a) pending.push(a.pending);
  }
  if (failed.length)
    return { ready: false, missing: `git or GitHub could not be read in ${failed.join(", ")}; tried again at the next sweep` }; // prettier-ignore
  if (pending.length)
    return { ready: false, missing: `${issueLabel(issue)} is not landed in every repo: ${pending.join("; ")}` }; // prettier-ignore
  if (!landed.length) {
    const since = landAfter ? ` after ${landAfter}` : "";
    return { ready: false, missing: `no commit of ${issueLabel(issue)} on main${since}` };
  }
  const time = times.sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? "";
  return { ready: true, outside: landed, time };
}
