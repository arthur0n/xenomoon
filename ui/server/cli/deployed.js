// Is this commit deployed (#201): a push run may be green with its deploy jobs skipped, and a
// later scheduled or dispatched run deploys every commit since the last deploy. So the verdict
// looks at the deploy jobs of every recent run whose commit CONTAINS the landing commit.
// `deployedVerdict` is pure; `issueDeployed` gathers its inputs through ci-run.js (gh injected).

import { workflowRunsPage, runJobs, commitContains, commitDate, PER_PAGE } from "./ci-run.js";

/** The most pages (PER_PAGE runs each) of the deploy workflow's runs read for one verdict: the
 * bound that keeps a read finite (the board's move check has 30 s in all). Past it, with no
 * deploy found, the verdict is undecided "history-incomplete". */
export const RUN_PAGES = 3;

/** How far before the landing time the run list starts. A run that carries the landing commit
 * starts after the commit reached the branch. The landing time is GitHub's own when there is one:
 * the `mergedAt` of the pull request whose merge commit landed. With no pull request (push-to-main)
 * it is the commit's committer date, never later than now: a committer date OLDER than the arrival
 * only widens the list (more runs read, none missed). Limit: a push-to-main commit whose committer
 * date is more than the margin after its real arrival, and no longer in the future when checked,
 * still starts the list after the run that carries it. */
export const CLOCK_MARGIN_MS = 24 * 60 * 60_000;

/** gh, and the clock (`now`, default Date.now) that caps a committer date in the future.
 * @typedef {import("./ci-run.js").CiDeps & { now?: () => number }} DeployedDeps */

/** A deploy job when `.issuekit.json` names none: the job name starts with "deploy". */
export const DEFAULT_DEPLOY_JOB = /^deploy/i;

/** The deploy-job conclusions that count as a failed deploy. "cancelled" decides nothing. */
export const FAILED = ["failure", "timed_out"];

/** @typedef {{ name?: string, status?: string, conclusion?: string | null }} VerdictJob */
/** @typedef {{ id?: number, url?: string, sha: string, status?: string, conclusion?: string,
 *   jobs?: VerdictJob[] }} VerdictRun */
/** @typedef {{ state: "deployed", url: string, sha: string }
 *   | { state: "failed", url: string, sha: string, failedJob: string }
 *   | { state: "waiting", url?: string }} DeployVerdict */
/** @typedef {DeployVerdict
 *   | { state: "undecided", reason: "gh-error" | "history-incomplete", detail: string }} IssueDeployVerdict */

/** Whether `name` is a deploy job: one of `deployJobs` when given (exact names), else the default.
 * @param {string} name @param {string[]} [deployJobs] @returns {boolean} */
export function isDeployJob(name, deployJobs) {
  return deployJobs?.length ? deployJobs.includes(name) : DEFAULT_DEPLOY_JOB.test(name);
}

/** A job not finished yet: no conclusion, or a status other than "completed".
 * @param {VerdictJob} j */
const unfinished = (j) => !j.conclusion || (j.status !== undefined && j.status !== "completed");

/** The run's deploy jobs. @param {VerdictRun} r @param {string[] | undefined} deployJobs */
const deploysOf = (r, deployJobs) => (r.jobs ?? []).filter((j) => isDeployJob(j.name ?? "", deployJobs)); // prettier-ignore

/** Whether the run deployed: every deploy job finished, one succeeded, none failed.
 * @param {VerdictRun} r @param {string[] | undefined} deployJobs */
export function runDeployed(r, deployJobs) {
  const d = deploysOf(r, deployJobs);
  if (d.some(unfinished) || d.some((j) => FAILED.includes(j.conclusion ?? ""))) return false;
  return d.some((j) => j.conclusion === "success");
}

/** The verdict for `landing` from `runs` (newest first). Runs whose commit does not contain
 * `landing` are ignored. Deployed: the OLDEST run carrying it whose deploy jobs all finished,
 * one succeeded and none failed (FAILED: failure or timed_out). Else the NEWEST carrying run that
 * says something decides (a completed run whose deploy jobs were all skipped or cancelled says
 * nothing): unfinished (the run, or one of its deploy jobs) → waiting with its link; a failed
 * deploy job → failed. No such run: waiting, no link.
 * @param {{ landing: string, runs: VerdictRun[], contains: (runSha: string) => boolean,
 *   deployJobs?: string[] }} q @returns {DeployVerdict} */
export function deployedVerdict({ runs, contains, deployJobs }) {
  const carrying = runs.filter((r) => contains(r.sha));
  const first = carrying.filter((r) => runDeployed(r, deployJobs)).at(-1);
  if (first) return { state: "deployed", url: first.url ?? "", sha: first.sha };
  for (const r of carrying) {
    const d = deploysOf(r, deployJobs);
    if (r.status !== "completed" || d.some(unfinished)) return { state: "waiting", url: r.url ?? "" }; // prettier-ignore
    const bad = d.find((j) => FAILED.includes(j.conclusion ?? ""));
    if (bad) return { state: "failed", url: r.url ?? "", sha: r.sha, failedJob: bad.name ?? "deploy" }; // prettier-ignore
  }
  return { state: "waiting" };
}

/** The runs of `workflow` on `branch` created since the landing (less CLOCK_MARGIN_MS): the
 * server-set `landedAt` when given, else min(committer date, now); newest first, up to RUN_PAGES
 * pages; `complete` false when the last page read was full.
 * @param {{ repo: string, workflow: string, branch: string, landing: string, landedAt?: string | null }} q
 * @param {DeployedDeps} deps */
function runsSinceLanding({ repo, workflow, branch, landing, landedAt }, deps) {
  const server = landedAt ? Date.parse(landedAt) : NaN;
  const at = Number.isNaN(server) ? Math.min(Date.parse(commitDate(repo, landing, deps)), (deps.now ?? Date.now)()) : server; // prettier-ignore
  const since = new Date(at - CLOCK_MARGIN_MS).toISOString();
  /** @type {import("./ci-run.js").RunRow[]} */
  const rows = [];
  for (let page = 1; page <= RUN_PAGES; page++) {
    const got = workflowRunsPage({ repo, workflow, branch, since, page }, deps);
    rows.push(...got.filter((r) => !rows.some((x) => x.databaseId === r.databaseId)));
    if (got.length < PER_PAGE) return { rows, since, complete: true };
  }
  return { rows, since, complete: false };
}

/** Reads the runs of `workflow` on `branch` since the landing commit (runsSinceLanding), asks
 * GitHub's compare which of their commits contain `landing`, reads the jobs of those runs oldest
 * first up to the first that deployed, and judges. A history longer than RUN_PAGES pages with no
 * deploy in it is undecided "history-incomplete". Never throws: a gh failure is undecided
 * "gh-error" with gh's text, never "waiting" or "deployed". Synchronous: the board's move check
 * (publish-check.js) calls it too.
 * `landedAt`: GitHub's time of the landing (the pull request's `mergedAt`), when there is one.
 * @param {{ repo: string, workflow: string, branch: string, landing: string,
 *   landedAt?: string | null, deployJobs?: string[] }} q
 * @param {DeployedDeps} [deps] @returns {IssueDeployVerdict} */
export function issueDeployed(
  { repo, workflow, branch, landing, landedAt, deployJobs },
  deps = {},
) {
  try {
    const { rows, since, complete } = runsSinceLanding({ repo, workflow, branch, landing, landedAt }, deps); // prettier-ignore
    /** @type {Map<string, boolean>} */
    const memo = new Map([[landing, true]]);
    const contains = (/** @type {string} */ sha) => {
      if (!sha) return false;
      if (!memo.has(sha)) memo.set(sha, commitContains(repo, landing, sha, deps));
      return memo.get(sha) === true;
    };
    /** @type {VerdictRun[]} */
    const runs = [];
    for (const r of [...rows].reverse()) {
      const sha = r.headSha ?? "";
      if (!contains(sha)) continue;
      const id = r.databaseId ?? 0;
      const run = { id, url: r.url ?? "", sha, status: r.status, conclusion: r.conclusion, jobs: runJobs(repo, id, deps) }; // prettier-ignore
      runs.unshift(run);
      if (runDeployed(run, deployJobs)) break;
    }
    const v = deployedVerdict({ landing, runs, contains, deployJobs });
    if (complete || v.state === "deployed") return v;
    const detail = `${RUN_PAGES * PER_PAGE} runs of ${workflow} on ${branch} since ${since} were read and none deployed ${landing.slice(0, 7)}; older runs were not read`; // prettier-ignore
    return { state: "undecided", reason: "history-incomplete", detail };
  } catch (e) {
    return { state: "undecided", reason: "gh-error", detail: e instanceof Error ? e.message : String(e) }; // prettier-ignore
  }
}
