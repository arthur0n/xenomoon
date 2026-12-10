// The parts after the merge in the Publish chain (#159): the deploy check (the existing verb,
// with one wait on a run still going) and the cleanup in the main checkout, judged by what is
// left afterwards, not by the verb's exit code.
import { publishStop } from "../features/tasks/publish-check.js";
import { stopRoute } from "../../lib/stop-points.js";
import { clip, issueNum, part, refusalText, refused } from "./publish-parts.io.js";
import { lanes } from "./publish-parts.pr.js";

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.io.js").RunOut} RunOut */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {{ waitForRun: typeof import("../cli/ci-run.js").waitForRun, ciLimits: import("../cli/ci-run.js").WaitLimits }} DeployDeps */

/** deploy-check's ✗ lines (`deployVerdict`, issuekit-plumb.js:537-546): the workflow, the branch
 * and the tip commit (7 characters, or all 40 when no run was found). */
const NOT_GREEN = /deploy-check ✗ (\S+) on (\S+?)(?: \(([0-9a-f]{7})\))?: (?:failed at "[^"\n]*"|still running, not waited on|no run for the tip commit ([0-9a-f]{40}))/; // prettier-ignore

/** A failed gh read while judging the deploy: a read that may answer next time, not the verb's
 * refusal. @param {RunOut} r @returns {PartResult} */
const ghError = (r) => ({ blocked: "deploy-gh-error", text: refusalText(r) });

/** One deploy-check answer: green, the run of the tip to judge, or the verb's refusal.
 * @param {RunOut} r @returns {PartResult | { wait: { workflow: string, branch: string, sha: string } }} */
function readDeploy(r) {
  if (r.code === 0) return { ok: true };
  const m = NOT_GREEN.exec(`${r.stderr}\n${r.stdout}`);
  if (m) return { wait: { workflow: m[1] ?? "", branch: m[2] ?? "", sha: m[4] ?? m[3] ?? "" } };
  return refused("deploy-check", r);
}

/** The commit this issue landed on main with: the merge commit of its pull request (the develop
 * → main one on the develop way), else the pushed head (push-to-main); null when not known.
 * @param {Io} x @param {PublishCtx} ctx @returns {Promise<{ sha: string | null } | { error: string }>} */
async function landingOf(x, ctx) {
  const pr = ctx.ways?.way === "pr-into-develop" ? ctx.mainPr : ctx.pr;
  if (!pr) return { sha: ctx.ways?.way === "push-to-main" ? (ctx.treeHead ?? null) : null };
  const v = /** @type {{ mergeCommit?: { oid?: unknown } } | null} */ (await x.ghJson(["pr", "view", String(pr), "--json", "mergeCommit"], ctx.mainDir)); // prettier-ignore
  const oid = v?.mergeCommit?.oid;
  if (typeof oid === "string" && /^[0-9a-f]{40}$/i.test(oid)) return { sha: oid.toLowerCase() };
  return { error: `the merge commit of pull request #${pr} cannot be read` };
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
  return { blocked: "deploy-other-commit", text: `${text}. It is not the commit #${issueNum(ctx)} landed with (${landing.sha.slice(0, 12)}).` }; // prettier-ignore
}

/** deploy-check: `issuekit deploy-check` in the main checkout. A tip run not green is judged by
 * waitForRun on that commit (one rule with the CI wait: cancelled is blocked, a run still going
 * is waited on, then the verb runs again). A failed run is failedRun; undecided is blocked
 * `deploy-<reason>`.
 * @param {Io} x @param {DeployDeps} d @returns {ChainPart} */
export function deployCheckPart(x, d) {
  return part("deploy-check", async (ctx) => {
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
    const v = await d.waitForRun({ repo: repo.repo, workflow, branch, sha }, d.ciLimits);
    if (v.state === "failed") return failedRun(x, ctx, sha, v);
    if (v.state === "undecided") return { blocked: `deploy-${v.reason}`, text: [v.detail, v.url].filter(Boolean).join(": ") }; // prettier-ignore
    const again = await x.issuekit(["deploy-check"], cwd);
    const second = readDeploy(again);
    return "wait" in second ? { blocked: "deploy-unsettled", text: refusalText(again) } : second;
  });
}

/** Does the issue's stop land on main? Then its branch and worktree must be gone; on the develop
 * way below that they are kept until the work reaches main (publish.md "Do", the develop-way
 * cleanup line; publish-check.js:160).
 * @param {PublishCtx} ctx */
function branchMustGo(ctx) {
  if (!ctx.ways) return true;
  const stop = publishStop(/** @type {Parameters<typeof publishStop>[0]} */ (ctx.howFar), ctx.ways); // prettier-ignore
  return ctx.ways.way !== "pr-into-develop" || stop === stopRoute(ctx.ways).at(-1);
}

/** One git read in the main checkout: its stdout, or a leftover line naming the failed read.
 * @param {Io} x @param {PublishCtx} ctx @param {string[]} args @param {string[]} left */
async function gitRead(x, ctx, args, left) {
  const r = await x.run("git", args, { cwd: ctx.mainDir });
  if (r.code === 0) return r.stdout.trim();
  left.push(`could not read git ${args.join(" ")}: ${refusalText(r)}`);
  return null;
}

/** What the Publish exit needs gone or level after a cleanup, still not so (publish.md "Next"):
 * the issue's branch locally and on origin, its worktree, and the main checkout behind origin.
 * @param {Io} x @param {PublishCtx} ctx @returns {Promise<string[]>} */
export async function cleanupLeft(x, ctx) {
  /** @type {string[]} */ const left = [];
  const { main } = lanes(ctx);
  const b = ctx.branch;
  if (b !== main && branchMustGo(ctx)) {
    if (await gitRead(x, ctx, ["branch", "--list", b], left)) left.push(`local branch ${b} is still there`); // prettier-ignore
    if (await gitRead(x, ctx, ["ls-remote", "--heads", "origin", `refs/heads/${b}`], left)) left.push(`branch ${b} is still on origin`); // prettier-ignore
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

/** cleanup: `issuekit cleanup --apply` in the main checkout (never the issue worktree), judged by
 * cleanupLeft, not its exit code; its done check is the same result check.
 * @param {Io} x @returns {ChainPart} */
export function cleanupPart(x) {
  return part(
    "cleanup",
    async (ctx) => {
      const r = await x.issuekit(["cleanup", "--apply"], ctx.mainDir);
      const left = await cleanupLeft(x, ctx);
      if (!left.length) return { ok: true };
      const list = left.map((l) => `  • ${l}`).join("\n");
      return { blocked: "cleanup-left", text: clip(`Left after issuekit cleanup --apply:\n${list}\n\n${r.stdout}${r.stderr}`) }; // prettier-ignore
    },
    async (ctx) => (await cleanupLeft(x, ctx)).length === 0,
  );
}
