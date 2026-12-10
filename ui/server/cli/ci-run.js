// The CI run of one exact commit: which run of a workflow on a branch has that commit as its
// head, and what it says. Every read is synchronous with a timeout, so a synchronous caller
// (the tasks board's move check) can use it; a read that fails or times out throws, naming
// what could not be read. Field names checked against `gh run list --help` and
// `gh run view --help` (gh 2.82.1, JSON FIELDS sections; `jobs` only on `run view`).

import { gh } from "./issuekit-lib.js";

/** Milliseconds one gh read may take before it is stopped. */
export const READ_TIMEOUT_MS = 20_000;

/** @typedef {{ state: "success", url: string }
 *   | { state: "failed", url: string, failedStep: string, conclusion?: string }
 *   | { state: "running", url: string }
 *   | { state: "none" }} CommitRun */

/** @typedef {{ name?: string, conclusion?: string }} RunStep */
/** @typedef {{ name?: string, conclusion?: string, steps?: RunStep[] }} RunJob */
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
  if (!run) return { state: "none" };
  const url = run.url ?? "";
  if (run.status !== "completed") return { state: "running", url };
  if (run.conclusion === "success") return { state: "success", url };
  const jobs = reading(`the jobs of run ${run.databaseId} of ${repo}`, () => {
    const v = /** @type {{ jobs?: RunJob[] } | null} */ (
      parse(read(["run", "view", String(run.databaseId), "-R", repo, "--json", "jobs"]))
    );
    return v?.jobs ?? [];
  });
  const failedStep = firstFailedStep(jobs) || `run ${run.conclusion}`;
  return { state: "failed", url, failedStep, conclusion: String(run.conclusion ?? "") };
}

/** @typedef {{ state: "success", url: string }
 *   | { state: "failed", url: string, failedStep: string }
 *   | { state: "undecided", reason: "no-run" | "cancelled" | "time-limit" | "gh-error",
 *       detail: string, url?: string }} WaitVerdict */

/** @typedef {{ pollMs?: number, graceMs?: number, limitMs?: number }} WaitLimits
 * `pollMs` between reads (15 s), `graceMs` for a run to appear (90 s), `limitMs` in all (20 min). */

/** @typedef {CiDeps & { sleep?: (ms: number) => Promise<void>, now?: () => number }} WaitDeps */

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

/** Waits for the run of one commit (the newest run decides, as in runOfCommit) until it is
 * decided or a limit passes. Never throws: a gh failure is "undecided" with gh's text.
 * @param {{ repo: string, workflow: string, branch: string, sha: string }} q
 * @param {WaitLimits} [limits] @param {WaitDeps} [deps] @returns {Promise<WaitVerdict>} */
export async function waitForRun(q, limits = {}, deps = {}) {
  const { pollMs = 15_000, graceMs = 90_000, limitMs = 20 * 60_000 } = limits;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const start = now();
  for (;;) {
    /** @type {CommitRun} */
    let run;
    try {
      run = runOfCommit(q, deps);
    } catch (e) {
      return { state: "undecided", reason: "gh-error", detail: e instanceof Error ? e.message : String(e) }; // prettier-ignore
    }
    const verdict = judge(run, now() - start, graceMs, limitMs);
    if (verdict) return verdict;
    await sleep(pollMs);
  }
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
