// The pull-request parts of the Publish chain (#159): push, pull request, review, CI wait, merge,
// and on the develop way the develop → main pair. Each calls the existing issuekit verb as a child
// process and reads the real state for its "already done" check.
import { decideMerge, newestReceiptOf } from "../../lib/merge-decision.js";
import { reviewFindings } from "../features/tasks/tasks-store.wait.js";
import { DEFAULT_DEVELOP } from "../../lib/ways-of-working.js";
import { clip, issueNum, parseJson, part, refused } from "./publish-parts.io.js";

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("./publish-parts.io.js").GhPr} GhPr */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {typeof import("./codex-tool.js").runPrReview} RunPrReview */
/** @typedef {import("./codex-tool.pr-review.js").Send} Send */

/** Milliseconds the CI wait watches a pull request's checks before it stops (the run's limit). */
export const CI_WAIT_MS = 20 * 60_000;
/** What gh prints when a pull request has no checks (gh 2.82.1, read from the binary's strings). */
const NO_CHECKS = /no (?:required )?checks reported on the '/;

/** The push line push-check printed for a publish, or null (not printed, or another branch).
 * @param {string} out @param {string} branch @returns {string[] | null} */
export function pushArgs(out, branch) {
  const m = /publish with exactly this[^\n]*\n\s*git push ((?:-u )?)(\S+) (\S+)\s*$/m.exec(out);
  if (m?.[3] !== branch) return null;
  return ["push", ...(m[1] ? ["-u"] : []), m[2] ?? "", branch];
}

/** push: done when origin's branch holds the local head (or the branch's pull request is merged
 * at that head, its branch deleted); else `issuekit push-check <branch>`, then the one push it
 * prints. @param {Io} x @returns {ChainPart} */
export function pushPart(x) {
  return part(
    "push",
    async (ctx) => {
      const r = await x.issuekit(["push-check", ctx.branch], ctx.worktree);
      if (r.code !== 0) return refused("push", r);
      if (r.stdout.includes("ready for the owner")) return { blocked: "push-owner", text: clip(r.stdout.slice(r.stdout.indexOf("PASS"))) }; // prettier-ignore
      if (r.stdout.includes("nothing to publish")) return { ok: true };
      const args = pushArgs(r.stdout, ctx.branch);
      if (!args) return { blocked: "push-unread", text: clip(`push-check printed no push for ${ctx.branch}:\n${r.stdout}`) }; // prettier-ignore
      const p = await x.run("git", args, { cwd: ctx.worktree });
      return p.code === 0 ? { ok: true } : refused("push", p);
    },
    async (ctx) => {
      const local = await x.gitOut(["rev-parse", "HEAD"], ctx.worktree);
      if (!local) return false;
      const remote = await x.gitOut(["ls-remote", "--heads", "origin", `refs/heads/${ctx.branch}`], ctx.worktree); // prettier-ignore
      if (remote) return remote.split(/\s/)[0] === local;
      const pr = await x.prOfBranch(ctx);
      return pr?.prState === "MERGED" && pr.head === local.toLowerCase();
    },
  );
}

/** pull-request: done when the branch has an open (or merged) pull request; else
 * `issuekit pr <issue> --head <branch>`. Either way its number and head go into the ctx.
 * @param {Io} x @returns {ChainPart} */
export function pullRequestPart(x) {
  return part(
    "pull-request",
    async (ctx) => {
      const r = await x.issuekit(["pr", issueNum(ctx), "--head", ctx.branch], ctx.worktree);
      if (r.code !== 0) return refused("pull-request", r);
      const pr = await x.prOfBranch(ctx);
      if (!pr) return { blocked: "pull-request-unread", text: clip(`issuekit pr exited 0, but no pull request of ${ctx.branch} could be read:\n${r.stdout}`) }; // prettier-ignore
      return { ok: true, facts: pr };
    },
    async (ctx) => {
      const pr = await x.prOfBranch(ctx);
      if (pr) Object.assign(ctx, pr);
      return pr !== null;
    },
  );
}

/** review: done when the newest receipt of the pull request's head commit lets the merge go (the
 * one merge rule, decideMerge: "pass", or "accepted" by the owner, #164); the verdict is kept in
 * the ctx (`reviewed`). A "fix" receipt of that head whose review the flow task keeps (`ctx.review`,
 * publish-tool.js) answers repair with the kept findings and runs no review; else the Codex
 * pull-request review runs in the issue worktree, and a posted "fix" hands its findings back as
 * the fact `review` for the flow task.
 * @param {Io} x @param {{ review: RunPrReview, send: Send }} d @returns {ChainPart} */
export function reviewPart(x, d) {
  return part(
    "review",
    async (ctx) => {
      const kept = ctx.review;
      if (ctx.receipt?.verdict === "fix" && kept?.head === ctx.receipt.sha)
        return { repair: true, text: reviewFindings(kept), facts: { review: kept } };
      const out = await d.review({ issue: ctx.issue, cwd: ctx.worktree }, d.send);
      if (out.posted && out.verdict === "pass")
        return { ok: true, facts: { reviewed: { head: out.head.toLowerCase(), verdict: "pass" } } }; // prettier-ignore
      if (out.posted && out.verdict === "fix") {
        const text = out.receipt || out.text;
        if (!out.counts) return { repair: true, text };
        const review = { head: out.head.toLowerCase(), counts: out.counts, text: out.findings };
        return { repair: true, text, facts: { review } };
      }
      return { blocked: "review-not-posted", text: clip(out.text || out.receipt) || "The review posted no receipt." }; // prettier-ignore
    },
    async (ctx) => {
      if (!ctx.pr) return false;
      const v = /** @type {GhPr | null} */ (await x.ghJson(["pr", "view", String(ctx.pr), "--json", "headRefOid,comments"], ctx.worktree)); // prettier-ignore
      const comments = Array.isArray(v?.comments) ? v.comments.map((c) => c?.body) : null;
      const mine = newestReceiptOf(comments, v?.headRefOid);
      if (mine) ctx.receipt = mine;
      const m = decideMerge({
        howFar: ctx.howFar,
        headSha: v?.headRefOid,
        comments,
        ways: ctx.ways,
      });
      if (!m.allow || !mine) return false;
      Object.assign(ctx, { head: m.sha, reviewed: { head: m.sha, verdict: mine.verdict } });
      return true;
    },
  );
}

/** One check as gh lists it. @typedef {{ name?: unknown, bucket?: unknown, link?: unknown }} GhCheck */

/** @param {GhCheck[]} rows @param {string} bucket */
const named = (rows, bucket) =>
  rows
    .filter((c) => c?.bucket === bucket)
    .map((c) => `${String(c.name)}${typeof c.link === "string" && c.link ? ` (${c.link})` : ""}`)
    .join(", ");

/** Watches a pull request's own checks with gh's watcher, one process with the CI time limit.
 * Passed, or no checks at all (the merge's `--when-green` reads them again) → ok; a failed
 * check → repair naming it; cancelled or the time limit → blocked.
 * @param {Io} x @param {number} pr @param {string} cwd @param {number} timeoutMs
 * @returns {Promise<PartResult>} */
export async function watchChecks(x, pr, cwd, timeoutMs) {
  const w = await x.run("gh", ["pr", "checks", String(pr), "--watch", "--fail-fast", "--interval", "15"], { cwd, timeoutMs }); // prettier-ignore
  if (w.timedOut)
    return { blocked: "ci-time-limit", text: `The checks of pull request #${pr} were still running after ${timeoutMs / 1000} s.` }; // prettier-ignore
  if (w.code === 0 || NO_CHECKS.test(`${w.stderr}\n${w.stdout}`)) return { ok: true };
  const r = await x.run("gh", ["pr", "checks", String(pr), "--json", "name,bucket,link"], { cwd });
  const rows = parseJson(r.stdout);
  if (!Array.isArray(rows)) return refused("ci-wait", w);
  const checks = /** @type {GhCheck[]} */ (rows);
  const failed = named(checks, "fail");
  if (failed) return { repair: true, text: clip(`The checks of pull request #${pr} failed: ${failed}`) }; // prettier-ignore
  const cancelled = named(checks, "cancel");
  if (cancelled) return { blocked: "ci-cancelled", text: clip(`A check of pull request #${pr} was cancelled: ${cancelled}`) }; // prettier-ignore
  if (checks.every((c) => c?.bucket === "pass" || c?.bucket === "skipping")) return { ok: true };
  return refused("ci-wait", w);
}

/** ci-wait: watches the pull request's own checks (watchChecks). No done check: it reads the
 * checks each time. @param {Io} x @param {number} timeoutMs @returns {ChainPart} */
export function ciWaitPart(x, timeoutMs) {
  return part("ci-wait", async (ctx) => {
    if (!ctx.pr) return { blocked: "ci-no-pull-request", text: "The CI wait has no pull request number; nothing was waited for." }; // prettier-ignore
    return watchChecks(x, ctx.pr, ctx.worktree, timeoutMs);
  });
}

/** Has the chain seen the review pass on the pull request's head commit, or the owner accept its
 * findings there (#164)? @param {PublishCtx} ctx */
export const reviewPassedAtHead = (ctx) =>
  !!ctx.pr &&
  !!ctx.head &&
  (ctx.reviewed?.verdict === "pass" || ctx.reviewed?.verdict === "accepted") &&
  ctx.reviewed.head === ctx.head;

/** merge: done when the pull request is merged; else `issuekit pr merge <PR#> --when-green`, and
 * only after the review passed on the head commit (else blocked, nothing spawned).
 * @param {Io} x @returns {ChainPart} */
export function mergePart(x) {
  return part(
    "merge",
    async (ctx) => {
      if (!reviewPassedAtHead(ctx))
        return { blocked: "merge-no-receipt", text: `No review has passed on the pull request's head commit ${String(ctx.head ?? "(unknown)").slice(0, 12)} in this run, so nothing was merged.` }; // prettier-ignore
      const r = await x.issuekit(["pr", "merge", String(ctx.pr), "--when-green"], ctx.worktree);
      return r.code === 0 ? { ok: true } : refused("merge", r);
    },
    (ctx) => x.prMerged(ctx.pr, ctx.worktree),
  );
}

/** The develop and main branch names of the project. @param {PublishCtx} ctx */
export const lanes = (ctx) => ({
  develop: ctx.ways?.develop ?? DEFAULT_DEVELOP,
  main: ctx.ways?.main ?? "main",
});

/** Has everything on develop reached main (nothing ahead)? Then the develop → main pair is done.
 * @param {Io} x @param {PublishCtx} ctx */
async function developLanded(x, ctx) {
  const { develop, main } = lanes(ctx);
  const r = await x.run("gh", ["api", `repos/{owner}/{repo}/compare/${main}...${develop}`, "-q", ".ahead_by"], { cwd: ctx.mainDir }); // prettier-ignore
  return r.code === 0 && r.stdout.trim() === "0";
}

/** pull-request-main (develop way): done when an open develop → main pull request exists (its
 * number goes into the ctx) or develop has nothing ahead of main; else
 * `issuekit pr <issue> --base <main> --head <develop>` in the main checkout (move "pr-main").
 * No review: today's flow reviews only the issue's own pull request (publish.md:11-12).
 * @param {Io} x @returns {ChainPart} */
export function pullRequestMainPart(x) {
  return part(
    "pull-request-main",
    async (ctx) => {
      const { develop, main } = lanes(ctx);
      const r = await x.issuekit(["pr", issueNum(ctx), "--base", main, "--head", develop], ctx.mainDir); // prettier-ignore
      if (r.code !== 0) return refused("pull-request-main", r);
      const pr = await x.prOf(develop, ctx.mainDir, main);
      if (pr?.prState !== "OPEN") return { blocked: "pull-request-main-unread", text: clip(`issuekit pr exited 0, but no open ${develop} → ${main} pull request could be read:\n${r.stdout}`) }; // prettier-ignore
      return { ok: true, facts: { mainPr: pr.pr } };
    },
    async (ctx) => {
      const { develop, main } = lanes(ctx);
      const pr = await x.prOf(develop, ctx.mainDir, main);
      if (pr?.prState === "OPEN") {
        ctx.mainPr = pr.pr;
        return true;
      }
      return developLanded(x, ctx);
    },
  );
}

/** merge-main (develop way): done when the develop → main pull request is merged or develop has
 * nothing ahead of main; else its checks are watched (as ci-wait) and
 * `issuekit pr merge <PR#> --when-green` runs in the main checkout (move "merge-main").
 * @param {Io} x @param {number} timeoutMs @returns {ChainPart} */
export function mergeMainPart(x, timeoutMs) {
  return part(
    "merge-main",
    async (ctx) => {
      if (!ctx.mainPr) return { blocked: "merge-main-no-pull-request", text: "No develop → main pull request was opened or read in this run, so nothing was merged." }; // prettier-ignore
      const checks = await watchChecks(x, ctx.mainPr, ctx.mainDir, timeoutMs);
      if (!("ok" in checks)) return checks;
      const r = await x.issuekit(["pr", "merge", String(ctx.mainPr), "--when-green"], ctx.mainDir); // prettier-ignore
      return r.code === 0 ? { ok: true } : refused("merge-main", r);
    },
    async (ctx) => (await x.prMerged(ctx.mainPr, ctx.mainDir)) || developLanded(x, ctx),
  );
}
