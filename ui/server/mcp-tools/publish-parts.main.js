// The develop → main parts of the Publish chain (#159, #189): the pull request into main, its Codex
// review pinned to its head in a temporary detached worktree, and its merge at that reviewed head.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decideMerge, newestReceiptOf } from "../../lib/merge-decision.js";
import { clip, issueNum, part, refusalText, refused, refusedOrConflict } from "./publish-parts.io.js"; // prettier-ignore
import { lanes, reviewRecordOf, watchChecks } from "./publish-parts.pr.js";
import { progressOf } from "./publish-progress.js";
import { startHeldTests } from "./publish-parts.tests.js";
import { issuekitOut, mayGoOut, mergeAfterStop } from "./publish-parts.out.js";

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("./publish-parts.io.js").GhPr} GhPr */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {import("./publish-parts.pr.js").ReviewDeps} ReviewDeps */
/** @typedef {Awaited<ReturnType<import("./codex-tool.js").runPrReview>>} ReviewOut */

/** How many times the head of the develop → main pull request is read again when it moved. */
export const PIN_TRIES = 3;

/** Has everything on develop reached main (nothing ahead)? Then the develop → main parts are done.
 * @param {Io} x @param {PublishCtx} ctx */
async function developLanded(x, ctx) {
  const { develop, main } = lanes(ctx);
  const r = await x.run("gh", ["api", `repos/{owner}/{repo}/compare/${main}...${develop}`, "-q", ".ahead_by"], { cwd: ctx.mainDir }); // prettier-ignore
  return r.code === 0 && r.stdout.trim() === "0";
}

/** pull-request-main (develop way): done when an open develop → main pull request exists (its
 * number goes into the ctx) or develop has nothing ahead of main; else
 * `issuekit pr <issue> --base <main> --head <develop>` in the main checkout (move "pr-main").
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

/** @param {unknown} s */
const shaOf = (s) => (typeof s === "string" ? s.toLowerCase() : "");

/** The develop → main pull request's head and base commits, or null (unread).
 * @param {Io} x @param {PublishCtx} ctx */
async function readMainPr(x, ctx) {
  const v = /** @type {GhPr & { baseRefOid?: unknown } | null} */ (await x.ghJson(["pr", "view", String(ctx.mainPr), "--json", "headRefOid,baseRefOid"], ctx.mainDir)); // prettier-ignore
  const head = shaOf(v?.headRefOid);
  const base = shaOf(v?.baseRefOid);
  return head && base ? { head, base } : null;
}

/** Pins the head of the develop → main pull request before its review: reads its head and base,
 * fetches the two lane branches in the main checkout, checks both commits are there, and reads the
 * pull request again. A head that moved between the two reads is read again, PIN_TRIES times.
 * @param {Io} x @param {PublishCtx} ctx
 * @returns {Promise<{ head: string, base: string } | { blocked: string, text: string }>} */
export async function pinMainHead(x, ctx) {
  const { develop, main } = lanes(ctx);
  for (let i = 0; i < PIN_TRIES; i += 1) {
    const first = await readMainPr(x, ctx);
    if (!first) return { blocked: "review-main-unread", text: `The head and base commits of pull request #${ctx.mainPr} could not be read, so nothing was reviewed.` }; // prettier-ignore
    const f = await x.run("git", ["fetch", "origin", develop, main], { cwd: ctx.mainDir });
    if (f.code !== 0) return { blocked: "review-main-fetch-refused", text: refusalText(f) };
    for (const c of [first.head, first.base]) {
      const e = await x.run("git", ["cat-file", "-e", `${c}^{commit}`], { cwd: ctx.mainDir });
      if (e.code !== 0) return { blocked: "review-main-missing-commit", text: `Commit ${c.slice(0, 12)} of pull request #${ctx.mainPr} is not in the main checkout after the fetch of ${develop} and ${main}, so nothing was reviewed.` }; // prettier-ignore
    }
    const again = await readMainPr(x, ctx);
    if (again?.head === first.head) return first;
  }
  return { blocked: "review-main-head-moving", text: `The head of pull request #${ctx.mainPr} changed between two reads ${PIN_TRIES} times in a row, so nothing was reviewed. Call publish again when ${develop} is quiet.` }; // prettier-ignore
}

/** The Codex review of the develop → main pull request, by its number and pinned to `head`, run in a
 * temporary detached worktree of that head, removed afterwards, also when the review throws.
 * @param {Io} x @param {ReviewDeps} d @param {PublishCtx} ctx @param {string} head
 * @returns {Promise<{ out: ReviewOut } | { stop: PartResult }>} */
async function reviewInTree(x, d, ctx, head) {
  const got = await inDetachedTree(x, ctx.mainDir, head, "review-main", async (dir) => ({
    out: await d.review({ issue: ctx.issue, cwd: dir, pr: ctx.mainPr, head }, d.send),
  }));
  return "refused" in got ? { stop: got.refused } : got;
}

/** `fn` run in a temporary worktree of `mainDir` detached at `head`, removed afterwards (dropTree),
 * also when `fn` throws; `refused` (code `<name>-worktree`) when git cannot add it. The develop →
 * main review (#189) and an adopted pull request's chain (#221, publish-tool.adopt.js) run so.
 * @template T @param {Io} x @param {string} mainDir @param {string} head @param {string} name
 * @param {(dir: string) => Promise<T>} fn @returns {Promise<T | { refused: PartResult }>} */
export async function inDetachedTree(x, mainDir, head, name, fn) {
  const dir = await mkdtemp(join(tmpdir(), `xenomoon-${name}-`));
  try {
    const add = await x.run("git", ["worktree", "add", "--detach", dir, head], { cwd: mainDir });
    if (add.code !== 0) return { refused: refused(`${name}-worktree`, add) };
    return await fn(dir);
  } finally {
    await dropTree(x, mainDir, dir);
  }
}

/** Removes the temporary worktree `dir`: `git worktree remove --force`; when that did not exit 0
 * (or its runner threw), the folder still goes and `git worktree prune` drops git's stale entry.
 * A failed cleanup never changes the review's result. @param {Io} x @param {string} mainDir @param {string} dir */
async function dropTree(x, mainDir, dir) {
  const git = async (/** @type {string[]} */ args) => {
    try {
      return await x.calm("git", args, { cwd: mainDir }); // also after a stop (#345)
    } catch {
      return { code: -1 };
    }
  };
  const removed = await git(["worktree", "remove", "--force", dir]);
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  if (removed.code !== 0) await git(["worktree", "prune"]);
}

/** A review of the develop → main pull request with P0/P1 findings stops the chain for the owner
 * (#189): the result `stopped` keeps the review as the `review` fact, built as the review part
 * builds it (reviewRecordOf), with the pull request's number (`mainPr`). Never repair.
 * @param {PublishCtx} ctx @param {ReviewOut} out @returns {PartResult} */
function mainStopped(ctx, out) {
  const text = clip(out.receipt || out.text);
  if (!out.counts) return { stopped: true, text };
  const review = { ...reviewRecordOf({ ...out, counts: out.counts }), mainPr: ctx.mainPr };
  return { stopped: true, text, facts: { mainPr: ctx.mainPr, review } };
}

/** review-main (develop way): done when develop has nothing ahead of main, or when the newest
 * receipt of the develop → main pull request's current head lets the merge go (decideMerge, move
 * "merge-main"); the verdict goes into the ctx (`mainHead`, `mainReviewed`). A "declined" newest
 * receipt of that head is kept as `mainDeclined`: run then reviews nothing and is blocked
 * `review-main-declined` while the pinned head is that one. Else the head is pinned (pinMainHead)
 * and Codex reviews the pull request there (reviewInTree). A "fix" stops for the owner (mainStopped).
 * @param {Io} x @param {ReviewDeps} d @returns {ChainPart} */
export function reviewMainPart(x, d) {
  return part(
    "review-main",
    async (ctx) => {
      if (!ctx.mainPr) return { blocked: "review-main-no-pull-request", text: "No develop → main pull request was opened or read in this run, so nothing was reviewed." }; // prettier-ignore
      const pin = await pinMainHead(x, ctx);
      if ("blocked" in pin) return pin;
      if (ctx.mainDeclined === pin.head) return { blocked: "review-main-declined", text: `The owner declined the merge of ${pin.head.slice(0, 12)} into ${lanes(ctx).main} (pull request #${ctx.mainPr}), so nothing was reviewed or merged. A new commit on ${lanes(ctx).develop}, or his "merge as it is", lets it go on.` }; // prettier-ignore
      const got = await reviewInTree(x, d, ctx, pin.head);
      if ("stop" in got) return got.stop;
      const out = got.out;
      if (out.posted && out.verdict === "pass") {
        const head = out.head.toLowerCase();
        return { ok: true, facts: { mainHead: head, mainReviewed: { head, verdict: "pass" } } };
      }
      if (out.posted && out.verdict === "fix") return mainStopped(ctx, out);
      return { blocked: "review-main-not-posted", text: clip(out.text || out.receipt) || "The review posted no receipt." }; // prettier-ignore
    },
    async (ctx) => {
      if (await developLanded(x, ctx)) return true;
      if (!ctx.mainPr) return false;
      const v = /** @type {GhPr | null} */ (await x.ghJson(["pr", "view", String(ctx.mainPr), "--json", "headRefOid,comments"], ctx.mainDir)); // prettier-ignore
      const comments = Array.isArray(v?.comments) ? v.comments.map((c) => c?.body) : null;
      const mine = newestReceiptOf(comments, v?.headRefOid);
      const m = decideMerge({ howFar: ctx.howFar, headSha: v?.headRefOid, comments, ways: ctx.ways, move: "merge-main" }); // prettier-ignore
      if (mine?.verdict === "declined") ctx.mainDeclined = mine.sha;
      if (!m.allow || !mine) return false;
      Object.assign(ctx, { mainHead: m.sha, mainReviewed: { head: m.sha, verdict: mine.verdict } });
      return true;
    },
  );
}

/** Has the chain seen the review of the develop → main pull request let its head go?
 * @param {PublishCtx} ctx */
export const mainReviewPassedAtHead = (ctx) =>
  !!ctx.mainHead &&
  ["pass", "accepted", "rejected"].includes(String(ctx.mainReviewed?.verdict)) &&
  ctx.mainReviewed?.head === ctx.mainHead;

/** merge-main (develop way): done when the develop → main pull request is merged or develop has
 * nothing ahead of main; else, only after its review let the head go (else blocked, nothing
 * spawned), the held tests are started on the reviewed head (startHeldTests, #256), its checks
 * are watched (as ci-wait) and `issuekit pr merge <PR#> --when-green --expect-head <reviewed head>`
 * runs in the main checkout (move "merge-main").
 * @param {Io} x @param {number} timeoutMs @returns {ChainPart} */
export function mergeMainPart(x, timeoutMs) {
  return part(
    "merge-main",
    async (ctx) => {
      if (!ctx.mainPr) return { blocked: "merge-main-no-pull-request", text: "No develop → main pull request was opened or read in this run, so nothing was merged." }; // prettier-ignore
      if (!mainReviewPassedAtHead(ctx)) return { blocked: "merge-main-no-receipt", text: `No review has passed on the head of pull request #${ctx.mainPr} in this run, so nothing was merged.` }; // prettier-ignore
      const stop = await startHeldTests(x, { ctx, pr: ctx.mainPr, sha: ctx.mainHead, cwd: ctx.mainDir, part: "merge-main" }); // prettier-ignore
      if (stop) return stop;
      const checks = await watchChecks(x, ctx.mainPr, ctx.mainDir, timeoutMs, { progress: progressOf(ctx), stage: "merge-main" }); // prettier-ignore
      if (!("ok" in checks)) return checks;
      const pr = ctx.mainPr;
      // #345: the check before the merge, without the branch head (--expect-head holds that one).
      const r = await x.turn(ctx, "merge-main", ctx.mainDir, async () => (await mayGoOut(x, ctx, "merge-main")) ?? issuekitOut(x, ["pr", "merge", String(pr), "--when-green", "--expect-head", String(ctx.mainHead)], ctx.mainDir)); // prettier-ignore
      if (!("code" in r)) return r;
      if (x.stopped()) return mergeAfterStop(x, r, { pr, cwd: ctx.mainDir, what: "merge-main" });
      return r.code === 0 ? { ok: true } : refusedOrConflict("merge-main", r);
    },
    async (ctx) => (await x.prMerged(ctx.mainPr, ctx.mainDir)) || developLanded(x, ctx),
  );
}
