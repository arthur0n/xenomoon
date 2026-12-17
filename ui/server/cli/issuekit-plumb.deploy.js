// issuekit deploy-check: reads the deploy workflow's run for the deploy branch tip (moved out of
// issuekit-plumb.js, #201); with an issue number, whether that issue's landing commit deployed.

import { cfgOf, resolveCodeRepo, str, verbRepos } from "./issuekit-lib.js";
import { gh } from "./issuekit-remote.js";
import { enterCodeFolder } from "./issuekit-push.js";
import { runOfCommit, branchTip, READ_TIMEOUT_MS } from "./ci-run.js";
import { waysHere } from "./issuekit-plumb.js";
import { issueDeployed } from "./deployed.js";
import { issueLanding } from "./issue-landing.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-push.js").Doctrine} Ways */
/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("./deployed.js").IssueDeployVerdict} IssueDeployVerdict */

/** deploy-check's CI reads (ci-run.js) through the wrapped gh of issuekit-remote.js, never the
 * bare issuekit-lib one. @type {{ gh: (args: string[]) => string }} */
const CI_READS = { gh: (args) => gh(args, { timeout: READ_TIMEOUT_MS }).out };

/** The branch `deploy-check` reads: `--branch`, else `main` from the block, else the repo's
 * default branch (`fallback`, called only then).
 * @param {Flags} flags @param {Ways} ways @param {() => string} fallback @returns {string} */
export function deployBranch(flags, ways, fallback) {
  return str(flags.branch) ?? ways?.prod ?? fallback();
}

// deploy-check: the ONLY sanctioned deploy verification. Reads the run of the deploy
// workflow for the exact commit at the tip of the deploy branch on GitHub — a green PR gate
// says NOTHING about deploy health, and a run in flight is never polled or waited on.
// With `issue` (`deploy-check <issue#>`): whether that issue's landing commit was deployed.
/** @param {Flags} flags @param {string} [issue] */
export async function cmdDeployCheck(flags, issue) {
  enterCodeFolder();
  const n = issue === undefined ? undefined : issue.replace(/^#/, "");
  if (n !== undefined && !/^\d+$/.test(n))
    throw new Error(`deploy-check takes an issue number, not "${issue}": issuekit deploy-check 42`);
  const repo = resolveCodeRepo(flags);
  const workflow = str(flags.workflow) ?? cfgOf().deployWorkflow;
  if (!workflow)
    throw new Error(
      "deploy-check needs --workflow <file.yml> (or deployWorkflow in .issuekit.json)",
    );
  const branch = deployBranch(
    flags,
    waysHere(),
    () =>
      gh(["repo", "view", repo, "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"]).out,
  );
  const v =
    n === undefined
      ? tipVerdict(repo, workflow, branch)
      : await issueDeployCheck({ repo, workflow, branch, issue: n, ways: landingWays(waysHere()), form: verbRepos(flags).form, deployJobs: cfgOf().deployJobs }, CI_READS); // prettier-ignore
  if (!v.ok) {
    console.error(v.line);
    process.exit(1);
  }
  console.log(v.line);
}

/** The deploy-check line for the run of the branch tip `tip`, and whether it passes.
 * @param {string} workflow @param {string} branch @param {string} tip
 * @param {import("./ci-run.js").CommitRun} run @returns {{ ok: boolean, line: string }} */
export function deployVerdict(workflow, branch, tip, run) {
  const at = `${workflow} on ${branch}`;
  const sha = ` (${tip.slice(0, 7)})`;
  if (run.state === "success")
    return { ok: true, line: `deploy-check ✓ ${at}${sha}: success — ${run.url}` };
  if (run.state === "failed")
    return { ok: false, line: `deploy-check ✗ ${at}${sha}: failed at "${run.failedStep}" — ${run.url}` }; // prettier-ignore
  if (run.state === "running")
    return { ok: false, line: `deploy-check ✗ ${at}${sha}: still running, not waited on — ${run.url}` }; // prettier-ignore
  return { ok: false, line: `deploy-check ✗ ${at}: no run for the tip commit ${tip}` };
}

/** The tip-of-branch answer (no issue number). @param {string} repo @param {string} workflow
 * @param {string} branch @returns {{ ok: boolean, line: string }} */
function tipVerdict(repo, workflow, branch) {
  const sha = branchTip(repo, branch, CI_READS);
  return deployVerdict(workflow, branch, sha, runOfCommit({ repo, workflow, branch, sha }, CI_READS)); // prettier-ignore
}

/** The way of working as the landing readers take it, from the CLI's branch model; null: none.
 * @param {Ways} w @returns {WaysOfWorking | null} */
export const landingWays = (w) =>
  w ? { way: w.model, main: w.prod, develop: w.dev, goLive: "none" } : null;

/** `deploy-check <issue#>`: the issue's landing commit on the deploy branch, then the shared
 * verdict (deployed.js) on the deploy workflow's runs that carry it. gh is injected.
 * @param {{ repo: string, workflow: string, branch: string, issue: string, ways: WaysOfWorking | null,
 *   form?: import("./issuekit-lib.js").VerbRepos["form"], deployJobs?: string[] }} q
 * @param {{ gh: (a: string[]) => string }} deps
 * @returns {Promise<{ ok: boolean, line: string }>} */
export async function issueDeployCheck(q, deps) {
  const { repo, workflow, branch, issue, ways } = q;
  if (!ways)
    throw new Error(
      `deploy-check ${issue} needs the waysOfWorking block to find the issue's landing commit: run the project setup, or run deploy-check without an issue number`,
    );
  /** @type {ReturnType<typeof issueLanding>} */
  let landed;
  try {
    landed = issueLanding({ repo, ways, issue, form: q.form }, deps.gh);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    return issueDeployLine(issue, workflow, branch, { state: "undecided", reason: "gh-error", detail }); // prettier-ignore
  }
  if (!landed) return issueDeployLine(issue, workflow, branch, null);
  const v = issueDeployed({ repo, workflow, branch, landing: landed.sha, landedAt: landed.mergedAt, deployJobs: q.deployJobs }, deps); // prettier-ignore
  return issueDeployLine(issue, workflow, branch, v, landed.sha);
}

/** A job name as one line can carry it between double quotes: `"` becomes `'`, each run of
 * line breaks or other control characters one space. @param {string} name */
const lineSafe = (name) => oneLine(name.replace(/"/g, "'"));
/** @param {string} text */
const oneLine = (text) => text.replace(/[\u0000-\u001f\u007f]+/g, " "); // eslint-disable-line no-control-regex

/** The one deploy-check line for issue `n`; `v` null: no landing commit on `branch` yet. Only
 * deployed passes. The failed line names the landing commit (`landing`), so the Publish deploy
 * part can tell this issue's failed deploy from another commit's (readIssueDeployLine); its job
 * name is lineSafe, so the line reads back for any name.
 * @param {string} n @param {string} workflow @param {string} branch
 * @param {IssueDeployVerdict | null} v @param {string} [landing]
 * @returns {{ ok: boolean, line: string }} */
export function issueDeployLine(n, workflow, branch, v, landing = "") {
  const again = `run issuekit deploy-check ${n} again`;
  if (!v)
    return { ok: false, line: `deploy-check … #${n}: no commit of #${n} has landed on ${branch} yet (not merged or not pushed) — land it, then ${again}` }; // prettier-ignore
  if (v.state === "deployed")
    return { ok: true, line: `deploy-check ✓ #${n}: deployed by ${workflow} (${v.sha.slice(0, 7)}) — ${v.url}` }; // prettier-ignore
  if (v.state === "failed")
    return { ok: false, line: `deploy-check ✗ #${n}: deploy failed at "${lineSafe(v.failedJob)}" (${v.sha.slice(0, 7)}${landing ? `; #${n} landed as ${landing.slice(0, 7)}` : ""}) — ${v.url}; fix the deploy, then ${again}` }; // prettier-ignore
  if (v.state === "waiting")
    return { ok: false, line: `deploy-check … #${n}: waiting for the next deploy of ${workflow}${v.url ? ` — a run is in progress: ${v.url}` : ""}; ${again} after it` }; // prettier-ignore
  if (v.reason === "history-incomplete")
    return { ok: false, line: `deploy-check ✗ #${n}: the deploy history could not be read to the end: ${oneLine(v.detail)} — ${again}` }; // prettier-ignore
  return { ok: false, line: `deploy-check ✗ #${n}: GitHub could not be read: ${oneLine(v.detail)} — ${again}` }; // prettier-ignore
}

/** What one `deploy-check <issue#>` line says, read back (the Publish deploy part, #201); null
 * when it is none of issueDeployLine's lines (the verb refused before judging).
 * @typedef {{ state: "deployed", sha7: string, url: string }
 *   | { state: "failed", job: string, sha7: string, landing7: string, url: string }
 *   | { state: "waiting", workflow: string, runId: number | null, url: string }
 *   | { state: "undecided", reason: "gh-error" | "history-incomplete", detail: string }
 *   | { state: "not-landed" }} IssueDeployRead */

const LINE = {
  deployed: /^deploy-check ✓ #\d+: deployed by .* \(([0-9a-f]{7})\) — (\S*)/m,
  failed:
    /^deploy-check ✗ #(\d+): deploy failed at "([^"\n]*)" \(([0-9a-f]{7})(?:; #\d+ landed as ([0-9a-f]{7}))?\) — (\S*);/m,
  waiting:
    /^deploy-check … #\d+: waiting for the next deploy of (\S+?)(?: — a run is in progress: (\S+))?; /m,
  undecided: /^deploy-check ✗ #\d+: GitHub could not be read: (.*) — run issuekit/m,
  incomplete:
    /^deploy-check ✗ #\d+: the deploy history could not be read to the end: (.*) — run issuekit/m,
  notLanded: /^deploy-check … #\d+: no commit of /m,
};

/** @param {string} text the verb's stdout and stderr @returns {IssueDeployRead | null} */
export function readIssueDeployLine(text) {
  const d = LINE.deployed.exec(text);
  if (d) return { state: "deployed", sha7: d[1] ?? "", url: d[2] ?? "" };
  const f = LINE.failed.exec(text);
  if (f) return { state: "failed", job: f[2] ?? "", sha7: f[3] ?? "", landing7: f[4] ?? "", url: f[5] ?? "" }; // prettier-ignore
  return (
    waitingRead(text) ??
    undecidedRead(text) ??
    (LINE.notLanded.test(text) ? { state: "not-landed" } : null)
  );
}

/** The waiting line read back, or null. @param {string} text @returns {IssueDeployRead | null} */
function waitingRead(text) {
  const w = LINE.waiting.exec(text);
  if (!w) return null;
  const url = w[2] ?? "";
  const id = /\/runs\/(\d+)(?:[/?#]|$)/.exec(url)?.[1]; // github.com/<o>/<r>/actions/runs/<id>
  return { state: "waiting", workflow: w[1] ?? "", runId: id ? Number(id) : null, url };
}

/** The undecided lines read back, or null. @param {string} text @returns {IssueDeployRead | null} */
function undecidedRead(text) {
  const u = LINE.undecided.exec(text);
  if (u) return { state: "undecided", reason: "gh-error", detail: u[1] ?? "" };
  const h = LINE.incomplete.exec(text);
  return h ? { state: "undecided", reason: "history-incomplete", detail: h[1] ?? "" } : null;
}
