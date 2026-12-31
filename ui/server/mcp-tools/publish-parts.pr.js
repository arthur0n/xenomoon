// The pull-request parts of the Publish chain (#159): push, pull request, review, CI wait, merge
// (the develop → main parts are in `.main.js`). Each calls the existing issuekit verb as a child
// process and reads the real state for its "already done" check.
import { decideMerge, formatReviewReceipt, newestReceiptOf } from "../../lib/merge-decision.js";
import {
  findingsStanding,
  rejectionsClear,
  reviewIsOf,
} from "../features/tasks/tasks-store.review.js";
import { reviewFindings } from "../features/tasks/tasks-store.wait.js";
import { DEFAULT_DEVELOP } from "../../lib/ways-of-working.js";
import { keptFindings, readSentToFix } from "./codex-tool.pr-recheck.js";
import { progressOf } from "./publish-progress.js";
import { askLine, readAsk, readPartLine } from "../cli/security-review.ask.js";
import { clip, issueNum, mergedAtHead, parseJson, part, refusalText, refused, refusedOrConflict } from "./publish-parts.io.js"; // prettier-ignore
import { startHeldTests } from "./publish-parts.tests.js";
import { headOf, issuekitOut, mayGoOut, mergeAfterStop, outward, pushAfterStop } from "./publish-parts.out.js"; // prettier-ignore

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("./publish-parts.io.js").GhPr} GhPr */
/** @typedef {import("./publish-parts.io.js").PrRow} PrRow */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {typeof import("./codex-tool.js").runPrReview} RunPrReview */
/** @typedef {import("./codex-tool.pr-review.js").Send} Send */
/** The review runner, its feed, and the reader of the flow task's `sentToFix` (#162).
 * @typedef {{ review: RunPrReview, send: Send, sentToFix?: (issue: string | number, repo?: string) => import("../../lib/types.js").SentToFix | undefined }} ReviewDeps */

/** Milliseconds the CI wait watches a pull request's checks before it stops (the run's limit). */
export const CI_WAIT_MS = 20 * 60_000;
/** Milliseconds one publish call waits, in all, for GitHub to show its pushed commit (#163). */
export const HEAD_WAIT_MS = 2 * 60_000;
/** Milliseconds between two reads of the pull request's head during that wait. */
export const HEAD_POLL_MS = 5_000;
/** What gh prints when a pull request has no checks (gh 2.82.1, read from the binary's strings). */
const NO_CHECKS = /no (?:required )?checks reported on the '/;

/** The push line push-check printed for a publish, or null (not printed, or another branch).
 * @param {string} out @param {string} branch @returns {string[] | null} */
export function pushArgs(out, branch) {
  const m = /publish with exactly this[^\n]*\n\s*git push ((?:-u )?)(\S+) (\S+)\s*$/m.exec(out);
  if (m?.[3] !== branch) return null;
  return ["push", ...(m[1] ? ["-u"] : []), m[2] ?? "", branch];
}

/** Publish's time limit for `issuekit security-review`: none (0, Node's spawn then sets no timer).
 * Publish waits for the command to end; the command limits each of its own Claude runs, and the
 * call's progress line shows the time spent ("push: 2 min"), renewed every 30 s. A review took
 * 32 to 211 seconds in the measured runs (#255). */
export const SECURITY_REVIEW_MS = 0;
/** The push part's stop when the review asks the owner first (#345, more than 50 parts): its text
 * is the review's fixed ask line (readAsk); the tool opens the parts card. */
export const PARTS_ASK_CODE = "parts-ask";
/** The push part's stop when the owner said "Do not review now" for this commit (#345). */
export const PARTS_NO_CODE = "parts-no";

/** The security review of the branch head `want` before the push, or null when it passed. Its
 * "part N of M" lines go to the call's progress as they come; the parts card (#345): the owner's
 * yes for `want` adds `--owner-yes`, his no runs no review, and the review's ask stops the part.
 * @param {Io} x @param {import("./publish-parts.io.js").PublishCtx} ctx @param {string} want
 * @returns {Promise<import("../features/tasks/publish-chain.js").PartResult | null>} */
async function securityReviewOf(x, ctx, want) {
  const said = want ? x.out?.partsAnswer?.(ctx, want) : undefined;
  if (said === "no") return { blocked: PARTS_NO_CODE, text: `The owner said not to review the ${want.slice(0, 12)} commit in all its parts now, so nothing was reviewed or pushed` }; // prettier-ignore
  const yes = said === "yes" ? ["--owner-yes", want] : [];
  const onLine = (/** @type {string} */ l) => {
    if (readPartLine(l)) progressOf(ctx)?.count("push", l.trim());
  };
  const s = await x.issuekit(["security-review", ctx.branch, ...yes], ctx.worktree, SECURITY_REVIEW_MS, onLine); // prettier-ignore
  const ask = s.code !== 0 ? readAsk(s.stderr) : null;
  if (ask) return { blocked: PARTS_ASK_CODE, text: askLine(ask.parts, ask.commit) };
  return s.code !== 0 ? { blocked: "security-review", text: refusalText(s) } : null;
}

/** push: done when origin's branch holds the local head (or the branch's pull request is merged
 * at that head, its branch deleted); else `issuekit security-review <branch>` (#255: the review of
 * exactly that commit; a run that did not finish or an open high blocks here, retryable, never
 * back to Fix by itself), then `issuekit push-check <branch> --issue <N>` (a branch named for the
 * issue may get its upstream, #177), then the one push it prints.
 * @param {Io} x @returns {ChainPart} */
export function pushPart(x) {
  return part(
    "push",
    async (ctx) => {
      const ref = `refs/heads/${ctx.branch}`;
      const want = await headOf(x, ctx.worktree, ref); // the head the review reads (#345)
      const stop = await securityReviewOf(x, ctx, want);
      if (stop) return stop;
      const r = await x.issuekit(["push-check", ctx.branch, "--issue", issueNum(ctx)], ctx.worktree); // prettier-ignore
      if (r.code !== 0) return refusedOrConflict("push", r);
      if (r.stdout.includes("ready for the owner")) return { blocked: "push-owner", text: clip(r.stdout.slice(r.stdout.indexOf("PASS"))) }; // prettier-ignore
      if (r.stdout.includes("nothing to publish")) return { ok: true };
      const args = pushArgs(r.stdout, ctx.branch);
      if (!args) return { blocked: "push-unread", text: clip(`push-check printed no push for ${ctx.branch}:\n${r.stdout}`) }; // prettier-ignore
      const remote = String(args.at(-2));
      const p = await x.turn(ctx, "push", ctx.worktree, async () => (await mayGoOut(x, ctx, "push", { cwd: ctx.worktree, ref, want })) ?? outward(x, "git", args, { cwd: ctx.worktree })); // prettier-ignore
      if (!("code" in p)) return p;
      if (x.stopped()) return pushAfterStop(x, ctx, p, { remote, want });
      return p.code === 0 ? { ok: true, facts: { pushed: { branch: ctx.branch, remote } } } : refused("push", p); // prettier-ignore
    },
    async (ctx) => {
      const local = await x.gitOut(["rev-parse", "HEAD"], ctx.worktree);
      if (!local) return false;
      const remote = await x.gitOut(["ls-remote", "--heads", "origin", `refs/heads/${ctx.branch}`], ctx.worktree); // prettier-ignore
      if (remote) return remote.split(/\s/)[0] === local;
      const pr = await x.prOfBranch(ctx, undefined, local);
      return pr?.prState === "MERGED" && pr.head === local.toLowerCase();
    },
  );
}

/** The answer when the wait for the pushed commit ran out: a wait, so the session may call
 * publish again (#163). @param {PublishCtx} ctx @param {string} target @param {string} last */
const headTimeLimit = (ctx, target, last) =>
  `${last ? `GitHub still shows commit ${last.slice(0, 12)} as the head of the pull request of ${ctx.branch}` : `No read of the pull request of ${ctx.branch} answered`}, not the pushed commit ${target.slice(0, 12)}, after the ${HEAD_WAIT_MS / 1000} s wait. Nothing was reviewed or merged; the session may call publish again`; // prettier-ignore

/** The whole milliseconds left of the call's one wait for its pushed commit (#163):
 * `ctx.headDeadline`, on the io's clock, set by the first head read after the push (the
 * pull-request part's done check). Floored here, the one place, because the clock is fractional
 * (performance.now) and Node's spawn refuses a fractional `timeout`; 0: the wait ran out.
 * @param {Io} x @param {PublishCtx} ctx @returns {number} */
export const headLeft = (x, ctx) =>
  Math.max(0, Math.floor((ctx.headDeadline ??= x.now() + HEAD_WAIT_MS) - x.now()));
/** A head read's time limit: none of its own without a pushed commit to wait for (undefined, the
 * behaviour before #163), else the time left of that wait (0: it ran out).
 * @param {Io} x @param {PublishCtx} ctx @returns {number | undefined} */
const headReadMs = (x, ctx) => (ctx.treeHead ? headLeft(x, ctx) : undefined);

/** Waits until the branch's pull request shows `target` as its head (#163): a read, then a sleep
 * of HEAD_POLL_MS, in turn, all before the call's one deadline (headLeft), each read and sleep
 * given only the time left. `seen`: a head the caller has just read, so the wait sleeps first. @param {Io} x @param {PublishCtx} ctx
 * @param {string} target @param {string} [seen]
 * @returns {Promise<{ pr: PrRow } | { blocked: string, text: string }>} */
export async function waitForHead(x, ctx, target, seen = "") {
  let last = seen;
  let read = !seen;
  for (
    let left = headLeft(x, ctx);
    left > 0 && !x.stopped();
    left = headLeft(x, ctx), read = !read
  ) {
    // prettier-ignore
    if (!read) {
      await x.sleep(Math.min(HEAD_POLL_MS, left));
      continue;
    }
    const pr = await x.prOfBranch(ctx, left, target);
    if (pr?.head) last = pr.head;
    if (pr?.head === target) return { pr };
  }
  return { blocked: "pr-head-time-limit", text: headTimeLimit(ctx, target, last) };
}

/** pull-request: its target is the pushed commit, the issue tree's head (`treeHead`, #163). Done
 * when the branch's open (or merged) pull request has that head; else `issuekit pr <issue> --head
 * <branch>` when no pull request is open, then the wait until GitHub shows the target
 * (waitForHead). Its number and head go into the ctx. Without a target: as before #163, any.
 * @param {Io} x @returns {ChainPart} */
export function pullRequestPart(x) {
  return part(
    "pull-request",
    async (ctx) => {
      let said = "";
      if (ctx.prState !== "OPEN") {
        const r = await x.issuekit(["pr", issueNum(ctx), "--head", ctx.branch], ctx.worktree);
        if (r.code !== 0) return refused("pull-request", r);
        said = r.stdout;
      }
      if (ctx.treeHead) {
        const w = await waitForHead(x, ctx, ctx.treeHead);
        return "pr" in w ? { ok: true, facts: w.pr } : w;
      }
      const pr = await x.prOfBranch(ctx);
      if (!pr) return { blocked: "pull-request-unread", text: clip(`issuekit pr exited 0, but no pull request of ${ctx.branch} could be read:\n${said}`) }; // prettier-ignore
      return { ok: true, facts: pr };
    },
    async (ctx) => {
      const left = headReadMs(x, ctx);
      if (left === 0) return false;
      const pr = await x.prOfBranch(ctx, left, ctx.treeHead);
      if (pr) Object.assign(ctx, pr);
      return pr !== null && (!ctx.treeHead || pr.head === ctx.treeHead);
    },
  );
}

/** `sent` when it is the baseline of a review of the chain's pull request (#221): a fix review of
 * an adopted pull request (`sent.pr`) only for that pull request, and on an adopted run
 * (`ctx.adopted`) only such a one; else undefined, so another pull request gets a full review.
 * @param {import("../../lib/types.js").SentToFix | undefined} sent @param {PublishCtx} ctx */
export const sentFor = (sent, ctx) =>
  sent && (ctx.adopted ? sent.pr === ctx.pr : sent.pr === undefined || sent.pr === ctx.pr) ? sent : undefined; // prettier-ignore

/** The Codex review pinned to the pull request's head the chain holds (`ctx.head`, #163): when the
 * review finds another head at its start, the call's wait for that head (waitForHead), then the
 * review again; the wait run out → its blocked answer. The review gets the time left as a
 * function (`headReadMs`), asked right before its head read, after Codex's readiness checks; out
 * of time there it reads nothing and answers `moved: ""`. The flow task's `sentToFix` (#162, read by
 * `d.sentToFix`, default the board) makes the review a re-check of the fix. The review is told the
 * chain's pull request (`ctx.pr`, #189), so gh never guesses it by branch. @param {Io} x
 * @param {ReviewDeps} d @param {PublishCtx} ctx
 * @returns {Promise<{ out: Awaited<ReturnType<RunPrReview>> } | { stop: { blocked: string, text: string } }>} */
async function pinnedReview(x, d, ctx) {
  const head = ctx.head;
  const timeUp = () => ({ stop: { blocked: "pr-head-time-limit", text: headTimeLimit(ctx, String(head), "") } }); // prettier-ignore
  for (;;) {
    const left = head ? headReadMs(x, ctx) : undefined;
    if (left === 0) return timeUp();
    const at = { ...(head ? { head } : {}), ...(left !== undefined ? { headReadMs: () => headLeft(x, ctx) } : {}) }; // prettier-ignore
    const sentToFix = sentFor((d.sentToFix ?? readSentToFix)(ctx.issue, ctx.child), ctx);
    const out = await d.review({ issue: ctx.issue, cwd: ctx.worktree, ...(ctx.pr ? { pr: ctx.pr } : {}), ...at, ...(sentToFix ? { sentToFix } : {}) }, d.send); // prettier-ignore
    if (out.moved === undefined || !head) return { out };
    if (out.moved === "") return timeUp();
    const w = await waitForHead(x, ctx, head, out.moved);
    if ("blocked" in w) return { stop: w };
  }
}

/** The review a posted "fix" hands back for the flow task to keep: head, counts, the complete
 * findings text and the ids a re-check gave (keptFindings). The review and review-main parts both
 * build it here (#189). @param {Awaited<ReturnType<RunPrReview>> & { counts: { p0: number, p1: number, p2: number, p3: number } }} out
 * @returns {import("../../lib/types.js").ReviewRecord} */
export const reviewRecordOf = (out) => ({
  head: out.head.toLowerCase(),
  counts: out.counts,
  text: out.findings,
  ...keptFindings(out),
});

/** Every P0/P1 of the kept review of the head was rejected (rejectionsClear, #162): the "rejected"
 * receipt naming them is posted for that head, and the verdict goes into the ctx (`reviewed`), so
 * the chain goes on to CI and the merge. A failed post blocks; nothing is merged. It keeps the
 * reviewer of the "fix" receipt it answers (#272: a Claude review stays named; none means Codex).
 * @param {Io} x @param {PublishCtx} ctx @param {import("../../lib/types.js").ReviewRecord} kept
 * @returns {Promise<import("../features/tasks/publish-chain.js").PartResult>} */
async function postRejected(x, ctx, kept) {
  const ids = findingsStanding(kept).rejected.map((f) => f.id);
  const reviewer = ctx.receipt?.reviewer;
  const body = formatReviewReceipt({ sha: kept.head, verdict: "rejected", counts: kept.counts, reviewer }, { rejected: ids }); // prettier-ignore
  const r = await x.run("gh", ["pr", "comment", String(ctx.pr), "--body", body], { cwd: ctx.worktree }); // prettier-ignore
  if (r.code !== 0) return { blocked: "review-not-posted", text: `The "rejected" receipt of ${kept.head.slice(0, 12)} could not be posted: ${refusalText(r)}` }; // prettier-ignore
  return { ok: true, facts: { reviewed: { head: kept.head, verdict: "rejected" } } };
}

/** review: done when the newest receipt of the pull request's head commit lets the merge go (the
 * one merge rule, decideMerge: "pass", "accepted" by the owner, #164, or "rejected", #162) and that head is the one
 * the chain holds (#163); the verdict is kept in the ctx (`reviewed`). A "fix" receipt of that
 * head whose review the flow task keeps (`ctx.review`, publish-tool.js) answers repair with the
 * kept findings and runs no review (every P0/P1 of it rejected: postRejected); else the Codex pull-request review runs in the issue worktree,
 * pinned to that head (pinnedReview), and a posted "fix" hands its findings back as the fact
 * `review` for the flow task.
 * @param {Io} x @param {ReviewDeps} d @returns {ChainPart} */
export function reviewPart(x, d) {
  return part(
    "review",
    async (ctx) => {
      const kept = ctx.review;
      if (ctx.receipt?.verdict === "fix" && kept && reviewIsOf(kept, ctx.child, ctx.receipt.sha)) {
        if (rejectionsClear(kept)) return postRejected(x, ctx, kept);
        return { repair: true, text: reviewFindings(kept), facts: { review: kept } };
      }
      const got = await pinnedReview(x, d, ctx);
      if ("stop" in got) return got.stop;
      const out = got.out;
      if (out.posted && out.verdict === "pass")
        return { ok: true, facts: { reviewed: { head: out.head.toLowerCase(), verdict: "pass" } } }; // prettier-ignore
      if (out.posted && out.verdict === "fix") {
        const text = out.receipt || out.text;
        if (!out.counts) return { repair: true, text };
        return { repair: true, text, facts: { review: reviewRecordOf({ ...out, counts: out.counts }) } }; // prettier-ignore
      }
      return { blocked: "review-not-posted", text: clip(out.text || out.receipt) || "The review posted no receipt." }; // prettier-ignore
    },
    async (ctx) => {
      if (!ctx.pr) return false;
      const left = headReadMs(x, ctx);
      if (left === 0) return false;
      const v = /** @type {GhPr | null} */ (await x.ghJson(["pr", "view", String(ctx.pr), "--json", "headRefOid,comments"], ctx.worktree, left)); // prettier-ignore
      const shown = typeof v?.headRefOid === "string" ? v.headRefOid.toLowerCase() : "";
      if (ctx.head && shown !== ctx.head) return false;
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

/** Milliseconds between the end of one count read of the checks and the start of the next (#200). */
export const COUNT_EVERY_MS = 30_000;
/** The time limit of one count read. */
export const COUNT_READ_MS = 10_000;
/**
 * Where the green count goes while gh watches (#200): the call's progress and the stage that runs
 * (ci-wait or merge-main). `after`/`clear`: the timer, injected so tests never sleep.
 * @typedef {{ progress?: import("./publish-progress.js").Progress, stage: string,
 *   after?: (fn: () => void, ms: number) => unknown, clear?: (t: unknown) => void }} Live */

/** "N/M checks green", or null when the answer is no list of checks. A "skipping" check counts as
 * green, as watchChecks' own end read lets it pass. @param {unknown} rows @returns {string | null} */
export function greenCount(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const checks = /** @type {GhCheck[]} */ (rows);
  const n = checks.filter((c) => c?.bucket === "pass" || c?.bucket === "skipping").length;
  return `${n}/${checks.length} checks green`;
}

/** @param {() => void} fn @param {number} ms */
function realAfter(fn, ms) {
  const t = setTimeout(fn, ms);
  t.unref();
  return t;
}
/** @param {unknown} t */
function realClear(t) {
  clearTimeout(/** @type {NodeJS.Timeout} */ (t));
}

/** Reads the checks one at a time (COUNT_READ_MS limit each, the next COUNT_EVERY_MS after the
 * previous ended) and gives each green count to the progress. A failed or unreadable answer gives
 * none. Returns the stop: it sets the closed flag (a later answer is dropped, no read starts) and
 * clears the timer. No progress → no reads.
 * @param {Io} x @param {number} pr @param {string} cwd @param {Live} [live] @returns {() => void} */
function countChecks(x, pr, cwd, live) {
  const progress = live?.progress;
  if (!live || !progress) return () => {};
  const { stage, after = realAfter, clear = realClear } = live;
  let closed = false;
  /** @type {unknown} */ let timer = null;
  const read = async () => {
    timer = null;
    /** @type {string | null} */ let said;
    try {
      const r = await x.run("gh", ["pr", "checks", String(pr), "--json", "name,bucket"], { cwd, timeoutMs: COUNT_READ_MS }); // prettier-ignore
      said = r.timedOut ? null : greenCount(parseJson(r.stdout));
    } catch {
      said = null;
    }
    if (closed) return;
    try {
      if (said) progress.count(stage, said);
    } catch {
      /* a count that cannot be shown changes nothing */
    }
    timer = after(() => void read(), COUNT_EVERY_MS);
  };
  void read();
  return () => {
    closed = true;
    if (timer !== null) clear(timer);
  };
}

/** Watches a pull request's own checks with gh's watcher, one process with the CI time limit,
 * while countChecks shows the green count (`live`, #200; it never changes the result).
 * Passed, or no checks at all (the merge's `--when-green` reads them again) → ok; a failed
 * check → repair naming it; cancelled or the time limit → blocked.
 * @param {Io} x @param {number} pr @param {string} cwd @param {number} timeoutMs @param {Live} [live]
 * @returns {Promise<PartResult>} */
export async function watchChecks(x, pr, cwd, timeoutMs, live) {
  const stop = countChecks(x, pr, cwd, live);
  /** @type {import("./publish-parts.io.js").RunOut} */ let w;
  try {
    w = await x.run("gh", ["pr", "checks", String(pr), "--watch", "--fail-fast", "--interval", "15"], { cwd, timeoutMs }); // prettier-ignore
  } finally {
    stop();
  }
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

/** ci-wait: in a repo that holds its tests (#256) starts them on the reviewed head first
 * (startHeldTests), then watches the pull request's own checks (watchChecks). No done check: it
 * reads the checks each time. A pull request merged at the chain's head (#348) is done with a line
 * saying so: asked first, and again after every end that is not ok, so a red check of a merge made
 * by hand never sends it to Fix. @param {Io} x @param {number} timeoutMs @returns {ChainPart} */
export function ciWaitPart(x, timeoutMs) {
  return part("ci-wait", async (ctx) => {
    if (!ctx.pr) return { blocked: "ci-no-pull-request", text: "The CI wait has no pull request number; nothing was waited for." }; // prettier-ignore
    const pr = ctx.pr;
    /** @returns {Promise<PartResult | null>} */
    const mergedHere = async () => ((await x.prMergedAt(pr, ctx.head, ctx.worktree)) ? { ok: true, note: `pull request #${pr} is already merged at this commit; its checks do not count` } : null); // prettier-ignore
    // A stop wins over "already merged" (#345): a stopped wait ends here, not in the merged read.
    const end = async (/** @type {PartResult} */ r) =>
      "ok" in r || x.stopped() ? r : ((await mergedHere()) ?? r);
    const early = await mergedHere();
    if (early) return early;
    const sha = reviewPassedAtHead(ctx) ? ctx.head : undefined;
    const stop = await startHeldTests(x, { ctx, pr, sha, cwd: ctx.worktree, part: "merge" });
    if (stop) return end(stop);
    return end(await watchChecks(x, pr, ctx.worktree, timeoutMs, { progress: progressOf(ctx), stage: "ci-wait" })); // prettier-ignore
  });
}

/** Has the chain seen the review pass on the pull request's head commit, the owner accept its
 * findings there (#164), or every P0/P1 of it rejected (#162)? @param {PublishCtx} ctx */
export const reviewPassedAtHead = (ctx) =>
  !!ctx.pr &&
  !!ctx.head &&
  ["pass", "accepted", "rejected"].includes(String(ctx.reviewed?.verdict)) &&
  !!ctx.reviewed &&
  ctx.reviewed.head === ctx.head;

/** merge: done when the pull request is merged at the chain's head (#348); in the repo's turn read
 * again (mergeInTurn: merged at another commit stops); else `issuekit pr merge <PR#> --when-green --expect-head <head>` (the merge takes only the
 * reviewed head, #163), and only after the review passed on the head commit (else blocked, nothing spawned).
 * @param {Io} x @returns {ChainPart} */
export function mergePart(x) {
  return part(
    "merge",
    async (ctx) => {
      if (!reviewPassedAtHead(ctx))
        return { blocked: "merge-no-receipt", text: `No review has passed on the pull request's head commit ${String(ctx.head ?? "(unknown)").slice(0, 12)} in this run, so nothing was merged.` }; // prettier-ignore
      return x.turn(ctx, "merge", ctx.worktree, () => mergeInTurn(x, ctx));
    },
    (ctx) => x.prMergedAt(ctx.pr, ctx.head, ctx.worktree),
  );
}

/** The merge inside the repo's turn (#348): read once more; merged at the head → ok, nothing spawned
 * and no `merged` fact (this call merged nothing); merged at another commit → `merge-other-commit`,
 * naming how that commit comes into the issue's folder; open or unreadable → `issuekit pr merge`.
 * @param {Io} x @param {PublishCtx} ctx @returns {Promise<PartResult>} */
async function mergeInTurn(x, ctx) {
  if (x.stopped())
    return { blocked: "stopped", text: "Stopped before the merge: nothing went out." }; // a stop wins over "already merged" (#345)
  const v = await x.prMergeView(ctx.pr, ctx.worktree);
  if (mergedAtHead(v, ctx.head)) return { ok: true };
  const head = String(ctx.head);
  if (v?.state === "MERGED")
    return { blocked: "merge-other-commit", text: `Pull request #${ctx.pr} was merged at commit ${String(v.headRefOid).slice(0, 12)}, not at the reviewed commit ${head.slice(0, 12)}. Bring that commit into the issue's folder (a sub-agent runs \`git fetch origin refs/pull/${ctx.pr}/head\` and \`git merge --ff-only FETCH_HEAD\` there), then call publish again: its new head is reviewed` }; // prettier-ignore
  // #345: the check before the merge, never for one merged at the reviewed commit (above, and the done check).
  const no = await mayGoOut(x, ctx, "merge", { cwd: ctx.worktree, ref: "HEAD", want: head });
  if (no) return no;
  const r = await issuekitOut(x, ["pr", "merge", String(ctx.pr), "--when-green", "--expect-head", head], ctx.worktree); // prettier-ignore
  const facts = { merged: { branch: ctx.branch, sha: head } };
  if (x.stopped()) return mergeAfterStop(x, r, { pr: Number(ctx.pr), cwd: ctx.worktree, what: "merge" }, facts); // prettier-ignore
  if (r.code !== 0) return refusedOrConflict("merge", r);
  return { ok: true, facts };
}

/** The develop and main branch names of the project. @param {PublishCtx} ctx */
export const lanes = (ctx) => ({
  develop: ctx.ways?.develop ?? DEFAULT_DEVELOP,
  main: ctx.ways?.main ?? "main",
});
