// The normal security review reads only our own commits (#345). When the reviewed range holds an
// update merge from a base repo (the Base-commit mark, base-repo.js updateMergeSetsSteps), neither
// that merge, nor its hand-solved lines, nor the base commits it brings are reviewed here: they get
// their own process. Our commits are grouped in runs, each reviewed as start..end:
// - a line of our one-parent commits is one run: start = the first one's parent, end = the last
//   one; a line ends at a merge and at a fork (a commit of ours with two or more children in the
//   range, an update merge counted too);
// - a merge of ours (two parents) is a run of its own: start = git's own merge of its parents
//   (`merge-tree --write-tree`; exit 1, a conflict, is valid), made a temp commit, end = the merge,
//   so its hand-solved lines are in.
// Every commit of ours must be in exactly one run (a merge of more parents, a merge git cannot redo
// and a commit with no parent are in none): else the review does not finish. No update merge in the
// range: null, and the review reads the whole range as before.
import { runGitSteps, updateMergeSetsSteps } from "./base-repo.js";
import { TEMP_ID } from "./security-review.parts.js";

/** @typedef {import("./security-review.js").GitRun} GitRun */
/** One run of our commits: its diff is `start`..`end`; `commits` are ours in it, in order.
 * @typedef {{ start: string, end: string, commits: string[] }} OwnRun */
/** A commit of ours and its parents. @typedef {{ sha: string, parents: string[] }} OwnCommit */

const SHA = /^[0-9a-f]{40,64}$/;

/** Our commits of `base`..`commit` in runs: null when the range has no update merge, else the runs
 * in order, or why the review cannot finish. `git` is the throwaway clone's: merge-tree and
 * commit-tree write objects there, never in the real repo.
 * @param {GitRun} git @param {string} base @param {string} commit
 * @returns {{ runs: OwnRun[] } | { why: string } | null} */
export function ownRuns(git, base, commit) {
  const revs = [`${base}..${commit}`];
  /** @type {Set<string>} */ let notOurs;
  try {
    const sets = runGitSteps(updateMergeSetsSteps("", revs, true), git);
    if (!sets.merges.length) return null;
    notOurs = new Set([...sets.merges.map((m) => m.sha), ...sets.base]);
  } catch (e) {
    return { why: e instanceof Error ? e.message : String(e) };
  }
  const log = git(["rev-list", "--topo-order", "--reverse", "--parents", ...revs, "--"]);
  if (log.status !== 0) return { why: "git could not list our own commits" };
  const all = log.out
    .split("\n")
    .map((l) => l.trim().split(" "))
    .filter(([sha]) => sha)
    .map(([sha = "", ...parents]) => ({ sha, parents }));
  const ours = all.filter((c) => !notOurs.has(c.sha));
  const runs = groupRuns(git, ours, all);
  return notCounted(ours, runs) ?? { runs };
}

/** Our commits in runs (see the head of this file), in the order of their first commit. Children
 * are counted over every commit of the range (`all`), update merges and base commits too: a line
 * ends at any fork. @param {GitRun} git @param {OwnCommit[]} ours @param {OwnCommit[]} all
 * @returns {OwnRun[]} */
function groupRuns(git, ours, all) {
  /** @type {Map<string, number>} */ const kids = new Map();
  for (const c of all) for (const p of c.parents) kids.set(p, (kids.get(p) ?? 0) + 1);
  /** @type {OwnRun[]} */ const runs = [];
  /** @type {Map<string, OwnRun>} the line each one-parent commit of ours is in */
  const lineOf = new Map();
  for (const c of ours) {
    if (c.parents.length === 2) {
      const start = ownMerge(git, c);
      if (start) runs.push({ start, end: c.sha, commits: [c.sha] });
      continue;
    }
    const p = c.parents.length === 1 ? (c.parents[0] ?? "") : "";
    if (!p) continue;
    const line = kids.get(p) === 1 ? lineOf.get(p) : undefined;
    const run = line ?? { start: p, end: c.sha, commits: [] };
    if (!line) runs.push(run);
    run.end = c.sha;
    run.commits.push(c.sha);
    lineOf.set(c.sha, run);
  }
  return runs;
}

/** A temp commit of git's own merge of the two parents of merge `c` (conflicts left as marks), or
 * "" when git cannot redo it. @param {GitRun} git @param {OwnCommit} c */
function ownMerge(git, c) {
  const [p1 = "", p2 = ""] = c.parents;
  const m = git(["merge-tree", "--write-tree", "--no-messages", p1, p2]);
  const tree = m.out.split("\n")[0]?.trim() ?? "";
  if ((m.status !== 0 && m.status !== 1) || !SHA.test(tree)) return "";
  const t = git([...TEMP_ID, "commit-tree", tree, "-m", `git's own merge of ${c.sha}`]);
  const sha = t.out.trim();
  return t.status === 0 && SHA.test(sha) ? sha : "";
}

/** Why the review cannot finish when a commit of ours is not in exactly one run; else null.
 * @param {OwnCommit[]} ours @param {OwnRun[]} runs @returns {{ why: string } | null} */
function notCounted(ours, runs) {
  /** @type {Map<string, number>} */ const n = new Map();
  for (const r of runs) for (const s of r.commits) n.set(s, (n.get(s) ?? 0) + 1);
  const lost = ours.find((c) => n.get(c.sha) !== 1);
  if (!lost) return null;
  const kind =
    lost.parents.length > 2
      ? "a merge of more than two parents"
      : lost.parents.length === 2
        ? "a merge git cannot redo"
        : "a commit with no parent";
  return { why: `the review reads only our own commits, and our commit ${lost.sha.slice(0, 7)} (${kind}) is in no run of them` }; // prettier-ignore
}
