// The review of a pull request merged by hand when no work folder holds its commit (#348): its tree
// is gone (publish-tool.js, publish-tool.repos.js), or it is an adopted one (publish-tool.adopt.js).
// Publish goes on only when a review let that exact commit through (pass, accepted or rejected: the
// review part's own done check); else the review runs first, in a temporary folder detached at the
// merged commit, and its findings go the way of any review's (FINDINGS, then Fix).
import { runChain } from "../features/tasks/publish-chain.js";
import { prTargetOf } from "../cli/issue-landing.js";
import { io, refused } from "./publish-parts.io.js";
import { inDetachedTree } from "./publish-parts.main.js";
import { lanes } from "./publish-parts.pr.js";
import { keepReview } from "./publish-tool.stopped.js";

/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-chain.js").ChainResult} ChainResult */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-tool.js").Deps} Deps */

/** Null when `git fetch origin refs/pull/<N>/head <target>` ran in the main checkout and the head
 * commit is there; else why not. The target branch too: the review reads base...head.
 * @param {Io} x @param {PublishCtx} ctx @param {string} head @returns {Promise<PartResult | null>} */
async function fetchHead(x, ctx, head) {
  const target = (ctx.ways ? prTargetOf(ctx.ways) : null) ?? lanes(ctx).main;
  const f = await x.run("git", ["fetch", "-q", "origin", `refs/pull/${ctx.pr}/head`, target], { cwd: ctx.mainDir }); // prettier-ignore
  if (f.code !== 0) return refused("review-fetch", f);
  if ((await x.run("git", ["cat-file", "-e", `${head}^{commit}`], { cwd: ctx.mainDir })).code === 0) return null; // prettier-ignore
  return { blocked: "review-missing-commit", text: `Commit ${head.slice(0, 12)} of pull request #${ctx.pr} is not in the main checkout after the fetch, so nothing was reviewed` }; // prettier-ignore
}

/** The review part over a merged pull request with no work folder: the merged commit (`ctx.head`)
 * fetched (fetchHead) and the review part run in a temporary folder detached at it, removed after.
 * A stop (#345) ends the fetch and the review; the temporary folder is still removed (calm).
 * @param {ChainPart} review the review part @param {import("./publish-parts.io.js").Run} run the
 *   runner of the git calls @param {AbortSignal} [signal] the publish's one stop @returns {ChainPart} */
export function mergedReview(review, run, signal) {
  const x = io(run, signal ? { signal } : {});
  return {
    name: "review",
    run: async (chain) => {
      const ctx = /** @type {PublishCtx} */ (/** @type {unknown} */ (chain));
      const head = ctx.head;
      if (!ctx.pr || !head) return { blocked: "review-no-pull-request", text: "The merged pull request or its commit is not known, so nothing was reviewed" }; // prettier-ignore
      const stop = await fetchHead(x, ctx, head);
      if (stop) return stop;
      const got = await inDetachedTree(x, ctx.mainDir, head, "review", async (dir) => review.run({ ...chain, worktree: dir })); // prettier-ignore
      return "refused" in got ? got.refused : got;
    },
  };
}

/** The review of a merged pull request before the parts that need no folder, when the chain has a
 * review (`names`). Null: a review passed on the merged commit (no step line, nothing fetched).
 * Else the run of the review in a temporary folder (guarded by `guard`: pause and sync hold).
 * After a pass the kept review of that repo is dropped, as runTree does.
 * @param {Deps} d @param {(p: ChainPart) => ChainPart} guard @param {PublishCtx} ctx
 * @param {readonly string[]} names @returns {Promise<ChainResult | null>} */
export async function reviewFirst(d, guard, ctx, names) {
  const p = d.parts.review;
  if (!p || !names.includes("review")) return null;
  const chain = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (ctx));
  const passed = p.done ? await p.done(chain) : false;
  const res = passed ? null : await runChain([guard(mergedReview(p, d.adoptRun, d.signal))], chain, d.signal); // prettier-ignore
  if (res?.failed) return res;
  const kept = ctx.review;
  if (kept && kept.repo === ctx.child && (res?.ctx.reviewed ?? ctx.reviewed)) keepReview(d, String(ctx.issue), null); // prettier-ignore
  return res;
}
