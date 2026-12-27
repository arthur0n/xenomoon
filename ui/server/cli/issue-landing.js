// The commit an issue landed on main with (#201, moved out of features/tasks/publish-check.js):
// the readers of the citing pull request, the develop → main promotion and the citing main
// commit, and `landingCommit`, the one rule that picks the landing commit from what they found.
// Shared by the Publish check and `issuekit deploy-check <issue#>`; gh is passed in.
import { prCitedIssues, issueName } from "./issuekit-plumb.js";
import { baseByAncestry, updateMergeOf } from "./base-repo.js";
import { citedHas, citesIssue } from "../../lib/github-context.js";
import { parseIssueRef } from "../../lib/issue-ref.js";

/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../../lib/github-context.js").HomeOpts} HomeOpts */
/** @typedef {import("./issuekit-lib.js").VerbRepos} VerbRepos */
/** What `landingCommit` reads (a part of publish-check.js's PublishFacts).
 * @typedef {{ ways: WaysOfWorking | null, pr: CitingPr | null,
 *   promotion: { mergeCommit: string, mergedAt?: string } | null, mainCommit: string | null }} LandingFacts */

/** A pull request citing the issue, into the way's target branch; `mergedAt` GitHub's own time
 * of the merge (set by the server, not by a committer's clock), when merged.
 * @typedef {{ number: number, merged: boolean, mergeCommit: string, headRefName: string,
 *   headRefOid: string, mergedAt?: string }} CitingPr */

/** The issue as the check's lines name it: `#N` in the `hash` form, `(issue N)` in `words`, a
 * repo key `x#N` / `(x#N)` (#265); one helper with `issuekit pr merge` (issuekit-plumb.js). */
export { issueName };

/** The branch the way's pull requests go into; null under push-to-main.
 * @param {WaysOfWorking} w @returns {string | null} */
export const prTargetOf = (w) =>
  w.way === "pr-into-main" ? w.main : w.way === "pr-into-develop" ? (w.develop ?? null) : null;

/** The commit that lands on main for this issue, or null when it is not known (yet).
 * pr-into-main: the PR's merge commit; pr-into-develop: the merge commit of the first develop → main
 * PR that contains the develop merge (promotionOf); push-to-main: the newest commit on main citing (#N).
 * @param {LandingFacts} f @returns {string | null} */
export function landingCommit(f) {
  if (!f.ways) return null;
  if (f.ways.way === "push-to-main") return f.mainCommit;
  if (!f.pr?.merged) return null;
  if (f.ways.way === "pr-into-main") return f.pr.mergeCommit || null;
  return f.promotion?.mergeCommit ?? null;
}

/** When the landing commit reached main by GitHub's clock: the `mergedAt` of the pull request
 * whose merge commit it is (pr-into-main: the citing PR; pr-into-develop: the develop → main PR).
 * Null under push-to-main (no pull request: only the commit's own date is known) or when not read.
 * @param {LandingFacts} f @returns {string | null} */
export function landedAt(f) {
  if (!f.ways || f.ways.way === "push-to-main") return null;
  return (f.ways.way === "pr-into-main" ? f.pr?.mergedAt : f.promotion?.mergedAt) ?? null;
}

/** @param {string} out @returns {unknown} */
export const json = (out) => JSON.parse(out || "null");

/** The rows of gh's pull request and commit lists, as far as this file reads them.
 * @typedef {{ number?: number, title?: string, body?: string, state?: string,
 *   baseRefName?: string, headRefName?: string, headRefOid?: string,
 *   mergeCommit?: { oid?: string } | null, mergedAt?: string | null, sha?: string,
 *   commit?: { message?: string }, parents?: { sha?: string }[] }} GhRow */

/** gh's answer as a list; throws when it is not one. @param {string} out @returns {GhRow[]} */
const rows = (out) => {
  /** @type {unknown} */
  const v = json(out);
  if (!Array.isArray(v)) throw new Error("gh did not answer a list");
  /** @type {GhRow[]} */
  const list = v;
  return list;
};

/** The listing sizes of the citing search, one gh call each. gh pr list has no page flag, only
 * `--limit` (gh 2.82.1 `gh pr list --help`), so a "next page" is the same search with a larger
 * limit. GitHub search returns at most 1000 results (checked live: --limit 1200 on cli/cli answers
 * 1000), so 1000 is the last size: a full 1000 with
 * no citing PR is an incomplete listing and refuses. */
const CITING_LIMITS = [50, 200, 1000];

/** The PR citing #N into `base` that decides: the NEWEST one (highest number), merged or open;
 * a PR closed without a merge is ignored. So a fix PR opened after a merged one (a failed proof)
 * decides, and it must merge too. The search asks for the PRs into `base` (`--base`), newest
 * first (`sort:created-desc`, GitHub's issue/PR search sort qualifier, honoured by gh pr list
 * --search — checked live on gh 2.82.1), so every PR newer than the last row is in the list and
 * the highest citing number in it is the newest overall. With no citing PR in a full listing the
 * search grows (CITING_LIMITS) until one cites or the results end (fewer rows than asked); the
 * check's deadline still bounds it (io.gh throws). `prCitedIssues` (the `Refs #N` / `(#N)` reader
 * of `issuekit pr merge`) decides what cites.
 * In the `words` form (#140) only `Refs (issue N)` / `(issue N)` cite: a `#N` names the code
 * repo's own issue N.
 * `listed` (#221, the adopted Publish): the pull requests to choose from, given, so gh is not
 * asked; the same rule picks among them.
 * @param {(a: string[]) => string} gh @param {string} repo the CODE repo @param {string} n
 * `opts.inHome` (#283): `repo` is the home of repo key `n`, where `(#N)` cites it too (citedHas).
 * @param {string} base @param {VerbRepos["form"]} form @param {GhRow[]} [listed]
 * @param {HomeOpts} [opts] @returns {CitingPr | null} */
export function citingPr(gh, repo, n, base, form, listed, opts) {
  if (listed) return newestCiting(listed, n, base, form, opts);
  const fields = "number,title,body,state,baseRefName,headRefName,headRefOid,mergeCommit,mergedAt";
  const query = `${parseIssueRef(n)?.number ?? n} in:title,body sort:created-desc`; // a key's number: its cite is read below
  for (const limit of CITING_LIMITS) {
    const args = ["--base", base, "--search", query, "--limit", String(limit), "--json", fields];
    const all = rows(gh(["pr", "list", "-R", repo, "--state", "all", ...args]));
    const pick = newestCiting(all, n, base, form, opts);
    if (pick) return pick;
    if (all.length < limit) return null;
  }
  const name = issueName(n, form);
  throw new Error(
    `more than ${CITING_LIMITS.at(-1)} pull requests match ${name} and none cites it`,
  );
}

/** The newest row into `base` that cites #N, merged or open, as a CitingPr; in its home (#283) a
 * repo key is cited by `(#N)` too, and the newest of both forms decides.
 * @param {GhRow[]} all @param {string} n @param {string} base @param {VerbRepos["form"]} form
 * @param {HomeOpts} [opts] @returns {CitingPr | null} */
function newestCiting(all, n, base, form, opts) {
  const list = all.filter(
    (p) =>
      p.baseRefName === base &&
      (p.state === "MERGED" || p.state === "OPEN") &&
      citedHas(prCitedIssues(p.title ?? "", p.body ?? "", form), n, opts),
  );
  const pick = list.sort((a, b) => Number(b.number) - Number(a.number))[0];
  if (!pick) return null;
  return {
    number: Number(pick.number),
    merged: pick.state === "MERGED",
    mergeCommit: pick.mergeCommit?.oid ?? "",
    headRefName: pick.headRefName ?? "",
    headRefOid: pick.headRefOid ?? "",
    ...(pick.mergedAt ? { mergedAt: pick.mergedAt } : {}),
  };
}

/** The listing sizes of the merged develop → main pull requests (gh pr list `--limit`, as
 * CITING_LIMITS): read further while every listed one contains the develop merge. */
const PROMOTION_LIMITS = [20, 100, 1000];

/** The develop → main PR in `state` whose head commit (`headRefOid`) contains `sha`, whatever its
 * merge method. Open (pr-main): the newest that contains it. Merged (merged-main): the OLDEST that
 * contains it, the one that first carried it to main; every later promotion contains it too.
 * develop only grows, so in newest-first order the promotions containing `sha` come first: the
 * walk stops at the first older one that does not. When every listed promotion contains it and
 * the listing is full, older ones may too: the listing grows (PROMOTION_LIMITS), and past the last
 * size it throws. Containment by the GitHub compare API `compare/<sha>...<head>`: status "ahead"
 * or "identical" means `sha` is an ancestor of the head; no local fetch needed.
 * @param {(a: string[]) => string} gh @param {string} repo @param {WaysOfWorking} w @param {string} sha
 * @param {"open" | "merged"} state */
export function promotionOf(gh, repo, w, sha, state) {
  const head = ["--base", w.main, "--head", w.develop ?? ""];
  /** @type {Map<string, boolean>} */ const memo = new Map();
  const carries = (/** @type {GhRow} */ p) => {
    const h = p.headRefOid ?? "";
    if (!memo.has(h)) memo.set(h, ghContains(gh, repo, sha, h));
    return memo.get(h) === true;
  };
  for (const limit of state === "open" ? PROMOTION_LIMITS.slice(0, 1) : PROMOTION_LIMITS) {
    const list = ["--limit", String(limit), "--json", "number,headRefOid,mergeCommit,mergedAt"];
    const found = rows(gh(["pr", "list", "-R", repo, "--state", state, ...head, ...list]));
    const newest = found.sort((a, b) => Number(b.number) - Number(a.number));
    const pick = state === "open" ? newest.find(carries) : oldestCarrying(newest, carries);
    if (!pick) return null;
    if (state === "open" || pick !== newest.at(-1) || found.length < limit) return promotion(pick);
  }
  const all = `all ${PROMOTION_LIMITS.at(-1)} merged ${w.develop} → ${w.main} pull requests listed`;
  throw new Error(`${all} contain ${sha.slice(0, 7)}: the one that first carried it is older`);
}

/** The last of the leading run of rows that carry the commit (newest first), or undefined.
 * @param {GhRow[]} newest @param {(p: GhRow) => boolean} carries @returns {GhRow | undefined} */
function oldestCarrying(newest, carries) {
  /** @type {GhRow | undefined} */ let pick;
  for (const p of newest) {
    if (carries(p)) pick = p;
    else if (pick) break;
  }
  return pick;
}

/** @param {GhRow} p */
const promotion = (p) => ({
  number: Number(p.number),
  mergeCommit: p.mergeCommit?.oid ?? "",
  ...(p.mergedAt ? { mergedAt: p.mergedAt } : {}),
});

/** The newest commit on main whose subject cites (#N): main's commits page by page, newest
 * first, until one cites or history ends (bounded by the check's deadline, which throws).
 * @param {(a: string[]) => string} gh @param {string} repo the CODE repo @param {string} main
 * @param {string} n @param {VerbRepos["form"]} form @param {HomeOpts} [opts] (#283) `repo` is
 * the home of repo key `n`: `(#N)` cites it too */
export function mainCommitOf(gh, repo, main, n, form, opts) {
  const PER_PAGE = 100;
  // A commit of the base repo (#236) never lands ours: the update merges listed so far (newest
  // first, so a merge comes before the commits it brought) decide, by GitHub's ancestry.
  /** @type {import("./base-repo.js").UpdateMerge[]} */ const merges = [];
  /** @type {Map<string, boolean>} */ const memo = new Map();
  /** @param {string} sha @param {string} head */
  const contains = (sha, head) => {
    const k = `${sha}...${head}`;
    if (!memo.has(k)) memo.set(k, ghContains(gh, repo, sha, head));
    return memo.get(k) === true;
  };
  const isBase = baseByAncestry(merges, contains);
  for (let page = 1; ; page++) {
    const q = `sha=${encodeURIComponent(main)}&per_page=${PER_PAGE}&page=${page}`;
    const list = rows(gh(["api", `repos/${repo}/commits?${q}`]));
    const listed = list.map((c) => ({ sha: c.sha ?? "", message: c.commit?.message ?? "", parents: (c.parents ?? []).map((p) => p.sha ?? "") })); // prettier-ignore
    for (const c of listed) {
      const m = updateMergeOf(c);
      if (m) merges.push(m);
    }
    // isBase is asked only of a commit that cites N (`(#N)`, or a repo key's `(x#N)`, #265).
    const hit = listed.find((c) => citesIssue(c.message.split("\n")[0] ?? "", n, form, opts) && !isBase(c.sha)); // prettier-ignore
    if (hit) return hit.sha || null;
    if (list.length < PER_PAGE) return null;
  }
}

/** Whether `head` contains `sha` on GitHub: the compare API `compare/<sha>...<head>` has status
 * "ahead" or "identical". THROWS when gh fails.
 * @param {(a: string[]) => string} gh @param {string} repo @param {string} sha @param {string} head */
export function ghContains(gh, repo, sha, head) {
  return /^(ahead|identical)$/.test(gh(["api", `repos/${repo}/compare/${sha}...${head}`, "--jq", ".status"]).trim()); // prettier-ignore
}

/** The commit issue `issue` landed on `ways.main` with, read from GitHub as the Publish check
 * reads it (whatever the issue's How far line): push-to-main the newest main commit citing it;
 * else its newest citing PR into the way's target, merged, and under pr-into-develop the merged
 * develop → main PR that first contained that merge, with that pull request's `mergedAt` (landedAt; null
 * under push-to-main). Null: not landed yet. Throws when gh fails.
 * @param {{ repo: string, ways: WaysOfWorking, issue: string, form?: VerbRepos["form"] }} q
 * @param {(a: string[]) => string} gh @returns {{ sha: string, mergedAt: string | null } | null} */
export function issueLanding({ repo, ways, issue, form = "hash" }, gh) {
  const target = prTargetOf(ways);
  if (!target) {
    const mainCommit = mainCommitOf(gh, repo, ways.main, issue, form);
    return mainCommit ? { sha: mainCommit, mergedAt: null } : null;
  }
  const pr = citingPr(gh, repo, issue, target, form);
  const promotion =
    pr?.merged && ways.way === "pr-into-develop"
      ? promotionOf(gh, repo, ways, pr.mergeCommit, "merged")
      : null;
  const facts = { ways, pr, promotion, mainCommit: null };
  const sha = landingCommit(facts);
  return sha ? { sha, mergedAt: landedAt(facts) } : null; // "": a merged promotion read without its merge commit
}
