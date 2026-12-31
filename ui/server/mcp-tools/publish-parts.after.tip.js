// The deploy check of a project with no recorded way of working (#201): `issuekit deploy-check
// <issue#>` needs the waysOfWorking block to find the issue's landing commit, so with none the
// part checks the deploy of the main branch's tip (`issuekit deploy-check`), with one wait on a
// run still going.
import { waitForRun as realWaitForRun } from "../cli/ci-run.js";
import { issueLabel } from "../../lib/issue-ref.js";
import { refusalText, refused } from "./publish-parts.io.js";

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.io.js").RunOut} RunOut */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {import("./publish-parts.after.js").DeployDeps} DeployDeps */

/** deploy-check's ✗ lines for the tip (`deployVerdict`, issuekit-plumb.deploy.js): the workflow,
 * the branch and the tip commit (7 characters, or all 40 when no run was found). */
const NOT_GREEN = /deploy-check ✗ (\S+) on (\S+?)(?: \(([0-9a-f]{7})\))?: (?:failed at "[^"\n]*"|still running, not waited on|no run for the tip commit ([0-9a-f]{40}))/; // prettier-ignore

/** A failed gh read while judging the deploy: a read that may answer next time, not the verb's
 * refusal. @param {RunOut} r @returns {PartResult} */
export const ghError = (r) => ({ blocked: "deploy-gh-error", text: refusalText(r) });

/** One tip deploy-check answer: green, the run of the tip to judge, or the verb's refusal.
 * @param {RunOut} r @returns {PartResult | { wait: { workflow: string, branch: string, sha: string } }} */
function readDeploy(r) {
  if (r.code === 0) return { ok: true };
  const m = NOT_GREEN.exec(`${r.stderr}\n${r.stdout}`);
  if (m) return { wait: { workflow: m[1] ?? "", branch: m[2] ?? "", sha: m[4] ?? m[3] ?? "" } };
  return refused("deploy-check", r);
}

/** The commit this issue landed on main with: its pull request's merge commit; null when it has
 * none (no way recorded, so no pushed head is known as the landing).
 * @param {Io} x @param {PublishCtx} ctx @returns {Promise<{ sha: string | null } | { error: string }>} */
export async function landingOf(x, ctx) {
  if (!ctx.pr) return { sha: null };
  const v = /** @type {{ mergeCommit?: { oid?: unknown } } | null} */ (await x.ghJson(["pr", "view", String(ctx.pr), "--json", "mergeCommit"], ctx.mainDir)); // prettier-ignore
  const oid = v?.mergeCommit?.oid;
  if (typeof oid === "string" && /^[0-9a-f]{40}$/i.test(oid)) return { sha: oid.toLowerCase() };
  return { error: `the merge commit of pull request #${ctx.pr} cannot be read` };
}

/** A failed deploy run of `sha`: repair when it is this issue's landing commit (or that is not
 * known), else blocked `deploy-other-commit` (another commit broke the deploy).
 * @param {Io} x @param {PublishCtx} ctx @param {string} sha @param {{ failedStep: string, url: string }} v
 * @returns {Promise<PartResult>} */
async function failedRun(x, ctx, sha, v) {
  const text = `The deploy run of ${sha.slice(0, 12)} failed at "${v.failedStep}": ${v.url}`;
  const landing = await landingOf(x, ctx);
  if ("error" in landing) return { blocked: "deploy-gh-error", text: `${text}; ${landing.error}` };
  if (landing.sha === null || landing.sha === sha) return { repair: true, text };
  return { blocked: "deploy-other-commit", text: `${text}. It is not the commit ${issueLabel(ctx.issue)} landed with (${landing.sha.slice(0, 12)}).` }; // prettier-ignore
}

/** deploy-check with no recorded way: `issuekit deploy-check` in the main checkout. A tip run not
 * green is judged by waitForRun on that commit (cancelled is blocked, a run still going is waited
 * on, then the verb runs again). A failed run is failedRun; undecided is blocked `deploy-<reason>`.
 * @param {Io} x @param {DeployDeps} d @param {PublishCtx} ctx @returns {Promise<PartResult>} */
export async function tipDeployCheck(x, d, ctx) {
  const cwd = ctx.mainDir;
  const first = readDeploy(await x.issuekit(["deploy-check"], cwd));
  if (!("wait" in first)) return first;
  const repo = await x.repoOf(ctx, cwd);
  if ("out" in repo) return ghError(repo.out);
  const { workflow, branch } = first.wait;
  let sha = first.wait.sha;
  if (sha.length < 40) {
    const r = await x.run("gh", ["api", `repos/${repo.repo}/commits/${sha}`, "--jq", ".sha"], { cwd }); // prettier-ignore
    sha = r.stdout.trim();
    if (r.code !== 0 || !/^[0-9a-f]{40}$/.test(sha)) return ghError(r);
  }
  const v = await (d.waitForRun ?? realWaitForRun)({ repo: repo.repo, workflow, branch, sha }, d.ciLimits, { signal: x.signal }); // prettier-ignore
  if (v.state === "failed") return failedRun(x, ctx, sha, v);
  if (v.state === "undecided") return { blocked: `deploy-${v.reason}`, text: [v.detail, v.url].filter(Boolean).join(": ") }; // prettier-ignore
  const again = await x.issuekit(["deploy-check"], cwd);
  const second = readDeploy(again);
  return "wait" in second ? { blocked: "deploy-unsettled", text: refusalText(again) } : second;
}
