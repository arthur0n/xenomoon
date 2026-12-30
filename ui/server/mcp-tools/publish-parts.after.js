// The parts after the merge in the Publish chain (#159): the deploy check (the issue's own
// deploy verdict, #201: wait for the run that carries its landing commit, or start the deploy once
// and wait on that run) and the cleanup in the main checkout, judged by what is left afterwards, not
// by the verb's exit code.
import { publishStop } from "../features/tasks/publish-check.js";
import { issueLabel } from "../../lib/issue-ref.js";
import { stopLandsOnMain } from "../../lib/stop-points.js";
import { waitForRunId as realWaitForRunId, waitLimits } from "../cli/ci-run.js";
import { ghError, tipDeployCheck } from "./publish-parts.after.tip.js";
import { projectConfig } from "../cli/issuekit-lib.js";
import { readIssueDeployLine } from "../cli/issuekit-plumb.deploy.js";
import { ownerPushRefusal } from "../cli/issuekit-remote.js";
import { clip, issueNum, parseJson, part, refusalText, refused } from "./publish-parts.io.js";
import { lanes } from "./publish-parts.pr.js";
import { deleteMergedBranch } from "./publish-parts.branch.js";
import { leftoverFix } from "./publish-parts.after.left.js";
import { markLanded } from "../../lib/own-folder-changes.js";
import { ownProjectOf } from "../cli/issuekit-worktree.own.js";

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.io.js").RunOut} RunOut */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {import("../cli/issuekit-plumb.deploy.js").IssueDeployRead} IssueDeployRead */
/** `waitForRunId`, `waitForRun` (the tip check with no recorded way, publish-parts.after.tip.js), `config` (the project's `.issuekit.json` in the main checkout, for
 * `deployInputs`) and `ownerRefusal` (the one owner-only remote-write check, issuekit-remote.js
 * ownerPushRefusal) default to the real ones; tests pass fakes.
 * @typedef {{ ciLimits: import("../cli/ci-run.js").WaitLimits,
 *   waitForRunId?: typeof realWaitForRunId, waitForRun?: typeof import("../cli/ci-run.js").waitForRun,
 *   config?: (dir: string) => import("../cli/issuekit-lib.js").IssuekitConfig | null,
 *   ownerRefusal?: typeof ownerPushRefusal }} DeployDeps */

/** The REST API version whose workflow dispatch answers 200 with the run it started
 * (`workflow_run_id`, `run_url`, `html_url`); older versions answer 204 with no body.
 * https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event and
 * https://github.com/github/rest-api-description/blob/main/descriptions/api.github.com/CHANGELOG.md
 * ("Version 2026-03-10": "Change workflow dispatch response from 204 to 200 with workflow run details"). */
export const DISPATCH_API_VERSION = "2026-03-10";

/** `issuekit deploy-check <issue#>` in the main checkout: the shared per-issue verdict
 * (issuekit-plumb.deploy.js), its line read back. @param {Io} x @param {PublishCtx} ctx */
async function issueDeploy(x, ctx) {
  const r = await x.issuekit(["deploy-check", issueNum(ctx)], ctx.mainDir);
  return { r, v: r.code === 0 ? /** @type {IssueDeployRead} */ ({ state: "deployed" }) : readIssueDeployLine(`${r.stdout}\n${r.stderr}`) }; // prettier-ignore
}

/** Every verdict but waiting as the part's result. A failed deploy: repair when the failed run's
 * commit is this issue's landing commit (or that is not named), else blocked
 * `deploy-other-commit` (another commit broke the deploy). Undecided: blocked `deploy-gh-error`, or
 * `deploy-history-incomplete` when the deploy history was too long to read to the end.
 * @param {PublishCtx} ctx @param {RunOut} r @param {IssueDeployRead | null} v @returns {PartResult} */
function verdictResult(ctx, r, v) {
  if (!v) return refused("deploy-check", r);
  if (v.state === "deployed") return { ok: true };
  if (v.state === "undecided") return { blocked: v.reason === "history-incomplete" ? "deploy-history-incomplete" : "deploy-gh-error", text: v.detail }; // prettier-ignore
  if (v.state !== "failed") return { blocked: "deploy-unsettled", text: refusalText(r) };
  const text = `The deploy run of ${v.sha7} failed at "${v.job}": ${v.url}`;
  if (!v.landing7 || v.landing7 === v.sha7) return { repair: true, text };
  return { blocked: "deploy-other-commit", text: `${text}. It is not the commit ${issueLabel(ctx.issue)} landed with (${v.landing7}).` }; // prettier-ignore
}

/** The owner-only gate on the dispatch (a remote write, remote-write.js): with `github.noAgentPush`
 * the deploy start is the owner's, blocked `deploy-owner` with the shared refusal; a settings file
 * that cannot be read is blocked `deploy-check-refused`. Null: the dispatch may start.
 * @param {DeployDeps} d @param {PublishCtx} ctx @param {string} workflow @returns {PartResult | null} */
function ownerGate(d, ctx, workflow) {
  const what = `Starting the deploy (the workflow dispatch of ${workflow})`;
  try {
    const refusal = (d.ownerRefusal ?? ownerPushRefusal)(ctx.mainDir, what);
    return refusal ? { blocked: "deploy-owner", text: `${refusal} The deploy start is the owner's: the owner starts ${workflow} on ${lanes(ctx).main}.` } : null; // prettier-ignore
  } catch (e) {
    return { blocked: "deploy-check-refused", text: e instanceof Error ? e.message : String(e) };
  }
}

/** Is `v` an object of strings (`{}` too)? Missing, null, an array, an empty input name or a
 * non-string value is not. @param {unknown} v @returns {v is Record<string, string>} */
const stringObject = (v) =>
  !!v && typeof v === "object" && !Array.isArray(v) && Object.entries(v).every(([k, s]) => k !== "" && typeof s === "string"); // prettier-ignore

/** Starts the deploy workflow on the main branch (`deployInputs` of `.issuekit.json` as its
 * inputs) and returns the id of the run GitHub started. `deployInputs` that is not an object of
 * strings is blocked `deploy-no-inputs` before anything else (a run with the workflow's default
 * inputs may deploy nothing); then the owner-only gate (ownerGate), which starts nothing when it
 * refuses. A refusal (403/404/422) is blocked `deploy-dispatch-refused`; an answer without a run
 * id `deploy-dispatch-no-run` (a run is never guessed by its time).
 * @param {Io} x @param {DeployDeps} d @param {PublishCtx} ctx @param {string} repo
 * @param {string} workflow @returns {Promise<number | PartResult>} */
async function dispatch(x, d, ctx, repo, workflow) {
  /** @type {unknown} */
  let inputs;
  try {
    inputs = (d.config ?? ((dir) => projectConfig(dir)?.cfg ?? null))(ctx.mainDir)?.deployInputs;
  } catch (e) {
    return { blocked: "deploy-check-refused", text: `the .issuekit.json of ${ctx.mainDir} cannot be read: ${e instanceof Error ? e.message : String(e)}` }; // prettier-ignore
  }
  if (!stringObject(inputs))
    return { blocked: "deploy-no-inputs", text: `Publish starts no deploy of ${workflow}: deployInputs in the .issuekit.json of ${ctx.mainDir} is not an object of strings. Set e.g. {"deploy":"both"} as deployInputs in .issuekit.json, or {} when the workflow ${workflow} deploys with no inputs. Then the owner says to try again: the call with retry: true. A call without it answers this same refusal.` }; // prettier-ignore
  const owner = ownerGate(d, ctx, workflow);
  if (owner) return owner;
  const fields = Object.entries(inputs).flatMap(([k, v]) => ["-f", `inputs[${k}]=${v}`]);
  const api = `repos/${repo}/actions/workflows/${workflow}/dispatches`;
  const r = await x.run("gh", ["api", "-X", "POST", api, "-H", `X-GitHub-Api-Version: ${DISPATCH_API_VERSION}`, "-f", `ref=${lanes(ctx).main}`, ...fields], { cwd: ctx.mainDir }); // prettier-ignore
  if (r.code !== 0)
    return /HTTP (403|404|422)\b/.test(`${r.stderr}\n${r.stdout}`) ? { blocked: "deploy-dispatch-refused", text: refusalText(r) } : ghError(r); // prettier-ignore
  const id = /** @type {{ workflow_run_id?: unknown } | null} */ (parseJson(r.stdout))?.workflow_run_id; // prettier-ignore
  if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) return id;
  return { blocked: "deploy-dispatch-no-run", text: clip(`GitHub started ${workflow} but named no run (API version ${DISPATCH_API_VERSION} answers workflow_run_id): ${r.stdout || "no body"}`) }; // prettier-ignore
}

/** Waiting with no run yet: the push run of the landing commit may still be starting. Reads the
 * verdict again every `pollMs` (the part's sleep) until a run appears, another verdict arrives,
 * or `graceMs` passes (waitLimits, ci-run.js). @param {Io} x @param {DeployDeps} d
 * @param {PublishCtx} ctx @param {Awaited<ReturnType<typeof issueDeploy>>} first */
async function graceWait(x, d, ctx, first) {
  const { pollMs, graceMs } = waitLimits(d.ciLimits);
  const start = x.now();
  // at most graceMs / pollMs reads, whatever the clock does (a stalled clock still ends)
  const reads = pollMs > 0 ? Math.ceil(graceMs / pollMs) : 0;
  let cur = first;
  for (
    let n = 0;
    n < reads && cur.v?.state === "waiting" && !cur.v.runId && x.now() - start < graceMs;
    n++
  ) {
    // prettier-ignore
    await x.sleep(pollMs);
    cur = await issueDeploy(x, ctx);
  }
  return cur;
}

/** deploy-check, at "go live": the issue's deploy verdict (`issuekit deploy-check <issue#>`).
 * Deployed is ok (and the done check). Waiting with no run: read again until a run appears
 * (graceWait). Waiting: wait on the run in progress that carries the landing commit, else start
 * the deploy (dispatch) and wait on the run it started; then judge again. Waiting with no run
 * after a run that was not ours: one dispatch. At most one dispatch per call; anything else
 * still waiting is blocked `deploy-unsettled`. Failed is verdictResult; a wait that ends
 * undecided is blocked `deploy-<reason>`, a gh error `deploy-gh-error`. With no recorded way the
 * issue's landing commit cannot be found: the tip check (tipDeployCheck) runs instead.
 * @param {Io} x @param {DeployDeps} d @returns {ChainPart} */
export function deployCheckPart(x, d) {
  return part(
    "deploy-check",
    async (ctx) => {
      if (!ctx.ways) return tipDeployCheck(x, d, ctx);
      let cur = await graceWait(x, d, ctx, await issueDeploy(x, ctx));
      if (cur.v?.state !== "waiting") return verdictResult(ctx, cur.r, cur.v);
      const repo = await x.repoOf(ctx, ctx.mainDir);
      if ("out" in repo) return ghError(repo.out);
      const wait = d.waitForRunId ?? realWaitForRunId;
      for (let waits = 0, dispatched = false; ; waits++) {
        if (cur.v?.state !== "waiting") return verdictResult(ctx, cur.r, cur.v);
        if (waits > 0 && (cur.v.runId || dispatched)) return { blocked: "deploy-unsettled", text: refusalText(cur.r) }; // prettier-ignore
        dispatched = !cur.v.runId;
        const id = cur.v.runId ?? (await dispatch(x, d, ctx, repo.repo, cur.v.workflow));
        if (typeof id !== "number") return id;
        const w = await wait({ repo: repo.repo, id }, d.ciLimits);
        if (w.state === "undecided") return { blocked: `deploy-${w.reason}`, text: [w.detail, w.url].filter(Boolean).join(": ") }; // prettier-ignore
        cur = await issueDeploy(x, ctx);
      }
    },
    async (ctx) =>
      ctx.ways
        ? (await issueDeploy(x, ctx)).v?.state === "deployed"
        : (await x.issuekit(["deploy-check"], ctx.mainDir)).code === 0,
  );
}

/** Does the issue's stop land on main? Then its branch and worktree must be gone; on the develop
 * way below that they are kept until the work reaches main (publish.md "Do", the develop-way
 * cleanup line; publish-check.js:160).
 * @param {PublishCtx} ctx */
function branchMustGo(ctx) {
  if (!ctx.ways) return true;
  const stop = publishStop(/** @type {Parameters<typeof publishStop>[0]} */ (ctx.howFar), ctx.ways); // prettier-ignore
  return ctx.ways.way !== "pr-into-develop" || stopLandsOnMain(stop, ctx.ways);
}

/** One git read in the main checkout: its stdout, or a leftover line naming the failed read.
 * @param {Io} x @param {PublishCtx} ctx @param {string[]} args @param {string[]} left */
async function gitRead(x, ctx, args, left) {
  const r = await x.run("git", args, { cwd: ctx.mainDir });
  if (r.code === 0) return r.stdout.trim();
  left.push(`could not read git ${args.join(" ")}: ${refusalText(r)}`);
  return null;
}

/** What the Publish exit needs gone or level after a cleanup, still not so (publishReady, publish-check.js):
 * the issue's branch locally and on origin, its worktree, and the main checkout behind origin.
 * `why`: ": <reason>", why the branch was not deleted on origin. @param {Io} x @param {PublishCtx} ctx
 * @param {string} [why] @returns {Promise<string[]>} */
export async function cleanupLeft(x, ctx, why) {
  /** @type {string[]} */ const left = [];
  const { main } = lanes(ctx);
  const b = ctx.branch;
  if (b !== main && branchMustGo(ctx)) {
    if (await gitRead(x, ctx, ["branch", "--list", b], left)) left.push(`local branch ${b} is still there`); // prettier-ignore
    if (await gitRead(x, ctx, ["ls-remote", "--heads", "origin", `refs/heads/${b}`], left)) left.push(`branch ${b} is still on origin${why ?? ""}`); // prettier-ignore
    const trees = (await gitRead(x, ctx, ["worktree", "list", "--porcelain"], left)) ?? "";
    for (const block of trees.split(/\n\s*\n/)) {
      const lines = block.split("\n");
      const path = (lines[0] ?? "").replace(/^worktree /, "");
      const mine = lines.includes(`branch refs/heads/${b}`) || (path === ctx.worktree && path !== ctx.mainDir); // prettier-ignore
      if (mine) left.push(`worktree ${path} is still there`);
    }
  }
  const local = await gitRead(x, ctx, ["rev-parse", `refs/heads/${main}`], left);
  const remote = await gitRead(x, ctx, ["rev-parse", `refs/remotes/origin/${main}`], left);
  if (local && remote && local !== remote) left.push(`the main checkout's ${main} (${local.slice(0, 7)}) is not level with origin/${main} (${remote.slice(0, 7)})`); // prettier-ignore
  return left;
}

/** Mark the repo's own folder changes the issue took landed, so `issuekit cleanup` updates the
 * folder (#334): a squash merge leaves no other trace of them. Only after GitHub shows this run's
 * pull request merged into main (deleteMergedBranch's read); a queued merge marks nothing. Not saved (another process holds the list): the next cleanup judges by content alone.
 * @param {PublishCtx} ctx */
function landOwnChanges(ctx) {
  const { projectDir, repo } = ownProjectOf(ctx.mainDir);
  markLanded(projectDir, repo, issueNum(ctx));
}

/** cleanup: the run's own merged branch deleted on origin (deleteMergedBranch), then `issuekit cleanup
 * --apply` in the main checkout (never the issue worktree), judged by cleanupLeft, not its exit code;
 * its done check is the same result check. When origin refuses the delete, the local side stays too.
 * Leftovers proven to hold no unmerged work are removed, or stay with a warning (leftoverFix, #320);
 * any other is blocked.
 * @param {Io} x @param {DeployDeps["ownerRefusal"]} [ownerRefusal] @returns {ChainPart} */
export function cleanupPart(x, ownerRefusal) {
  return part(
    "cleanup",
    async (ctx) => {
      const { r, left, fix } = await x.turn(ctx, "cleanup", ctx.mainDir, async () => {
        const gone = branchMustGo(ctx) ? await deleteMergedBranch(x, ctx, ownerRefusal) : { why: "" }; // prettier-ignore
        // GitHub shows the merge into main: the own folder changes the issue took landed (#334).
        if ("mergedInto" in gone && gone.mergedInto === lanes(ctx).main) landOwnChanges(ctx);
        const r = gone.refused ? null : await x.issuekit(["cleanup", "--apply"], ctx.mainDir);
        const left = await cleanupLeft(x, ctx, gone.why && `: ${gone.why}`);
        return { r, left, fix: left.length ? await leftoverFix(x, ctx, branchMustGo(ctx), gone) : null }; // prettier-ignore
      });
      if (!left.length) return { ok: true };
      if (fix) {
        const failed = fix.left.length && r && r.code !== 0 ? [`issuekit cleanup failed: ${refusalText(r).split("\n")[0]}`] : []; // prettier-ignore
        const warn = [...fix.left, ...failed].join("\n");
        return { ok: true, ...(fix.done.length ? { note: fix.done.join("\n") } : {}), ...(warn ? { warn } : {}) }; // prettier-ignore
      }
      const list = left.map((l) => `  • ${l}`).join("\n");
      return { blocked: "cleanup-left", text: clip(r ? `Left after issuekit cleanup --apply:\n${list}\n\n${r.stdout}${r.stderr}` : `Left, the local cleanup did not run:\n${list}`) }; // prettier-ignore
    },
    async (ctx) => (await cleanupLeft(x, ctx)).length === 0,
  );
}
