// The CI run of one exact commit: which run of a workflow on a branch has that commit as its
// head, and what it says. Every read is synchronous with a timeout, so a synchronous caller
// (the tasks board's move check) can use it; a read that fails or times out throws, naming
// what could not be read. Field names checked against `gh run list --help` and
// `gh run view --help` (gh 2.82.1, JSON FIELDS sections; `jobs` only on `run view`).

import { gh } from "./issuekit-lib.js";
import { stopSleep } from "../core/kill-tree.js";

/** Milliseconds one gh read may take before it is stopped. */
export const READ_TIMEOUT_MS = 20_000;

/** @typedef {{ state: "success", url: string }
 *   | { state: "failed", url: string, failedStep: string, conclusion?: string }
 *   | { state: "running", url: string }
 *   | { state: "none" }} CommitRun */

/** @typedef {{ name?: string, conclusion?: string }} RunStep */
/** @typedef {{ name?: string, status?: string, conclusion?: string, steps?: RunStep[] }} RunJob */
/** @typedef {{ databaseId?: number, headSha?: string, status?: string, conclusion?: string,
 *   createdAt?: string, url?: string }} RunRow */

/** @typedef {{ gh?: (args: string[]) => string }} CiDeps
 * `gh`: runs gh with the args and returns its stdout; throws on failure. */

/** The default gh reader: the issuekit `gh` helper with the read timeout.
 * @param {string[]} args @returns {string} */
const ghRead = (args) => gh(args, { timeout: READ_TIMEOUT_MS }).out;

/** Runs one read; a failure throws "cannot read <what>: <reason>".
 * @template T @param {string} what @param {() => T} read @returns {T} */
function reading(what, read) {
  try {
    return read();
  } catch (e) {
    throw new Error(`cannot read ${what}: ${e instanceof Error ? e.message : String(e)}`, {
      cause: e,
    });
  }
}

/** Parses gh JSON output, throwing when it is not JSON. @param {string} out @returns {unknown} */
const parse = (out) => JSON.parse(out || "null");

/** The newest run first: createdAt, then the run id (a re-run keeps its id and is the same row).
 * @param {RunRow} a @param {RunRow} b */
const newestFirst = (a, b) =>
  String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")) ||
  (b.databaseId ?? 0) - (a.databaseId ?? 0);

/** "job / step" of the first failed job and its first failed step; the job alone when no step
 * says failure; "" when no job failed.
 * @param {RunJob[]} jobs @returns {string} */
export function firstFailedStep(jobs) {
  const bad = (/** @type {string | undefined} */ c) =>
    !!c && !["success", "skipped", "neutral"].includes(c);
  const job = jobs.find((j) => bad(j.conclusion));
  if (!job) return "";
  const step = (job.steps ?? []).find((s) => bad(s.conclusion));
  return step ? `${job.name ?? "job"} / ${step.name ?? "step"}` : (job.name ?? "job");
}

/** The run of `workflow` on `branch` whose head commit is exactly `sha`; the newest decides.
 * @param {{ repo: string, workflow: string, branch: string, sha: string }} q
 * @param {CiDeps} [deps] @returns {CommitRun} */
export function runOfCommit({ repo, workflow, branch, sha }, deps = {}) {
  const read = deps.gh ?? ghRead;
  const where = `the ${workflow} runs on ${branch} of ${repo}`;
  const rows = reading(where, () => {
    const out = read([
      "run", "list", "-R", repo, `--workflow=${workflow}`, `--branch=${branch}`, `--commit=${sha}`,
      "--limit", "20", "--json", "databaseId,headSha,status,conclusion,createdAt,url",
    ]); // prettier-ignore
    const v = /** @type {RunRow[] | null} */ (parse(out));
    if (!Array.isArray(v)) throw new Error("gh did not answer a list");
    return v;
  });
  const run = rows.filter((r) => r.headSha === sha).sort(newestFirst)[0];
  return run ? stateOf(repo, run, deps) : { state: "none" };
}

/** What one run says: running, success, or failed with its first failed step (jobs read).
 * @param {string} repo @param {RunRow} run @param {CiDeps} deps @returns {CommitRun} */
function stateOf(repo, run, deps) {
  const url = run.url ?? "";
  if (run.status !== "completed") return { state: "running", url };
  if (run.conclusion === "success") return { state: "success", url };
  const jobs = runJobs(repo, run.databaseId ?? 0, deps);
  const failedStep = firstFailedStep(jobs) || `run ${run.conclusion}`;
  return { state: "failed", url, failedStep, conclusion: String(run.conclusion ?? "") };
}

/** One run by its id (`gh run view <id> --json`), judged as runOfCommit judges its run.
 * @param {{ repo: string, id: number }} q @param {CiDeps} [deps] @returns {CommitRun} */
export function runById({ repo, id }, deps = {}) {
  const read = deps.gh ?? ghRead;
  const run = reading(`run ${id} of ${repo}`, () => {
    const v = /** @type {RunRow | null} */ (
      parse(read(["run", "view", String(id), "-R", repo, "--json", "databaseId,status,conclusion,url"])) // prettier-ignore
    );
    if (!v || typeof v !== "object") throw new Error("gh did not answer a run");
    return v;
  });
  return stateOf(repo, { ...run, databaseId: run.databaseId ?? id }, deps);
}

/** @typedef {{ state: "success", url: string }
 *   | { state: "failed", url: string, failedStep: string }
 *   | { state: "undecided", reason: "no-run" | "cancelled" | "time-limit" | "gh-error" | "stopped",
 *       detail: string, url?: string }} WaitVerdict */

/** @typedef {{ pollMs?: number, graceMs?: number, limitMs?: number }} WaitLimits
 * `pollMs` between reads (15 s), `graceMs` for a run to appear (90 s), `limitMs` in all (20 min). */

/** WaitLimits with its defaults filled in: the one home of the defaults, shared by every wait on
 * a run (the deploy part's grace too, #201). @param {WaitLimits} [l] */
export const waitLimits = (l = {}) => ({
  pollMs: l.pollMs ?? 15_000,
  graceMs: l.graceMs ?? 90_000,
  limitMs: l.limitMs ?? 20 * 60_000,
});

/** `signal`: the publish's stop (#345): the wait ends with the reason "stopped" (never
 * "time-limit"), at the latest after the one synchronous gh read it is in.
 * @typedef {CiDeps & { sleep?: (ms: number) => Promise<void>, now?: () => number, signal?: AbortSignal }} WaitDeps */

/** The answer of a stopped wait. @type {WaitVerdict} */
const STOPPED = { state: "undecided", reason: "stopped", detail: "the publish was stopped" };

/** The verdict for one read after `waited` ms, or null to keep waiting.
 * @param {CommitRun} run @param {number} waited @param {number} graceMs @param {number} limitMs
 * @returns {WaitVerdict | null} */
function judge(run, waited, graceMs, limitMs) {
  const s = Math.round(waited / 1000);
  if (run.state === "success") return run;
  if (run.state === "failed" && run.conclusion === "cancelled")
    return { state: "undecided", reason: "cancelled", detail: "the run was cancelled", url: run.url }; // prettier-ignore
  if (run.state === "failed") return { state: "failed", url: run.url, failedStep: run.failedStep };
  if (run.state === "none" && waited >= Math.min(graceMs, limitMs))
    return { state: "undecided", reason: "no-run", detail: `no run started within ${s} s` };
  if (run.state === "running" && waited >= limitMs)
    return { state: "undecided", reason: "time-limit", detail: `still running after ${s} s`, url: run.url }; // prettier-ignore
  return null;
}

/** Reads `read` every `pollMs` until judge decides or a limit passes: the one wait loop of
 * waitForRun and waitForRunId. Never throws: a gh failure is "undecided" with gh's text.
 * @param {() => CommitRun} read @param {WaitLimits} limits @param {WaitDeps} deps
 * @returns {Promise<WaitVerdict>} */
async function waitOn(read, limits, deps) {
  const { pollMs, graceMs, limitMs } = waitLimits(limits);
  const now = deps.now ?? Date.now;
  const { signal } = deps;
  const sleep = deps.sleep ?? ((ms) => stopSleep(ms, signal));
  const start = now();
  for (;;) {
    if (signal?.aborted) return { ...STOPPED };
    /** @type {CommitRun} */
    let run;
    try {
      run = read();
    } catch (e) {
      return { state: "undecided", reason: "gh-error", detail: e instanceof Error ? e.message : String(e) }; // prettier-ignore
    }
    if (signal?.aborted) return { ...STOPPED };
    const verdict = judge(run, now() - start, graceMs, limitMs);
    if (verdict) return verdict;
    await sleep(pollMs);
  }
}

/** Waits for the run of one commit (the newest run decides, as in runOfCommit) until it is
 * decided or a limit passes. Never throws: a gh failure is "undecided" with gh's text.
 * @param {{ repo: string, workflow: string, branch: string, sha: string }} q
 * @param {WaitLimits} [limits] @param {WaitDeps} [deps] @returns {Promise<WaitVerdict>} */
export function waitForRun(q, limits = {}, deps = {}) {
  return waitOn(() => runOfCommit(q, deps), limits, deps);
}

/** Waits for one run by its id (a dispatched run, or the run in progress that carries the
 * commit), with waitForRun's limits, polling and verdicts (#201).
 * @param {{ repo: string, id: number }} q @param {WaitLimits} [limits] @param {WaitDeps} [deps]
 * @returns {Promise<WaitVerdict>} */
export function waitForRunId(q, limits = {}, deps = {}) {
  return waitOn(() => runById(q, deps), limits, deps);
}

/** The commit at the tip of `branch` on GitHub. @param {string} repo @param {string} branch
 * @param {CiDeps} [deps] @returns {string} */
export function branchTip(repo, branch, deps = {}) {
  const read = deps.gh ?? ghRead;
  const sha = reading(`the tip of ${branch} on ${repo}`, () =>
    read(["api", `repos/${repo}/commits/${encodeURIComponent(branch)}`, "--jq", ".sha"]).trim(),
  );
  if (!/^[0-9a-f]{40}$/.test(sha))
    throw new Error(`cannot read the tip of ${branch} on ${repo}: gh answered "${sha}"`);
  return sha;
}

/** The jobs of one run (`gh run view --json jobs`: name, status, conclusion, steps).
 * @param {string} repo @param {number} id @param {CiDeps} [deps] @returns {RunJob[]} */
export function runJobs(repo, id, deps = {}) {
  const read = deps.gh ?? ghRead;
  return reading(`the jobs of run ${id} of ${repo}`, () => {
    const v = /** @type {{ jobs?: RunJob[] } | null} */ (
      parse(read(["run", "view", String(id), "-R", repo, "--json", "jobs"]))
    );
    return v?.jobs ?? [];
  });
}

/** Runs per page of GitHub's REST run list (its `per_page` maximum). */
export const PER_PAGE = 100;

/** The jq that turns the REST run list into RunRow fields (gh run list's names). */
const RUN_ROWS =
  "[.workflow_runs[] | {databaseId: .id, headSha: .head_sha, status, conclusion, createdAt: .created_at, url: .html_url}]"; // prettier-ignore

/** Page `page` (from 1, PER_PAGE runs) of the runs of `workflow` on `branch` created at or after
 * `since` (ISO 8601), newest first, whatever their commit. GitHub REST "List workflow runs for a
 * workflow" (https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow):
 * `created` takes the search date syntax, `>=YYYY-MM-DDTHH:MM:SSZ` for "on or after"
 * (https://docs.github.com/en/search-github/getting-started-with-searching-on-github/understanding-the-search-syntax#query-for-dates);
 * `per_page` max 100; with `branch` or `created` it answers at most 1,000 runs per search.
 * @param {{ repo: string, workflow: string, branch: string, since: string, page: number }} q
 * @param {CiDeps} [deps] @returns {RunRow[]} */
export function workflowRunsPage({ repo, workflow, branch, since, page }, deps = {}) {
  const read = deps.gh ?? ghRead;
  const query = new URLSearchParams({ branch, created: `>=${since}`, per_page: String(PER_PAGE), page: String(page) }); // prettier-ignore
  const api = `repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/runs?${query}`;
  const rows = reading(`the ${workflow} runs on ${branch} of ${repo}`, () => {
    const v = /** @type {RunRow[] | null} */ (parse(read(["api", api, "--jq", RUN_ROWS])));
    if (!Array.isArray(v)) throw new Error("gh did not answer a list");
    return v;
  });
  return [...rows].sort(newestFirst);
}

/** The committer date of commit `sha` (ISO 8601). @param {string} repo @param {string} sha
 * @param {CiDeps} [deps] @returns {string} */
export function commitDate(repo, sha, deps = {}) {
  const read = deps.gh ?? ghRead;
  const date = reading(`the date of ${sha} on ${repo}`, () =>
    read(["api", `repos/${repo}/commits/${sha}`, "--jq", ".commit.committer.date"]).trim(),
  );
  if (Number.isNaN(Date.parse(date)))
    throw new Error(`cannot read the date of ${sha} on ${repo}: gh answered "${date}"`);
  return date;
}

/** Whether commit `head` contains commit `base` (GitHub compare base...head: "ahead" or
 * "identical"; "behind" and "diverged" do not). @param {string} repo @param {string} base
 * @param {string} head @param {CiDeps} [deps] @returns {boolean} */
export function commitContains(repo, base, head, deps = {}) {
  const read = deps.gh ?? ghRead;
  const status = reading(`the compare ${base}...${head} of ${repo}`, () =>
    read(["api", `repos/${repo}/compare/${base}...${head}`, "--jq", ".status"]).trim(),
  );
  if (!["ahead", "identical", "behind", "diverged"].includes(status))
    throw new Error(
      `cannot read the compare ${base}...${head} of ${repo}: gh answered "${status}"`,
    );
  return status === "ahead" || status === "identical";
}
