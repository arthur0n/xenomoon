// The shared pieces of the Publish parts (#159): the child-process runner, the readers over it,
// the refusal texts and the typed part wrapper. Every part module builds on these.
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { ISSUEKIT } from "../core/config.js";
import { conflictBlockerPr } from "../cli/issuekit-plumb.js";
import { resolveCommand } from "../cli/issuekit-plumb.resolve.js";
import { holderText, withTurn } from "../cli/repo-turn.js";
import { progressOf } from "./publish-progress.js";
import { ghTestRefusal } from "../cli/gh-test-guard.js";
import { killOnStop, stopSleep } from "../core/kill-tree.js";

/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-chain.js").ChainCtx} ChainCtx */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** `timedOut`: the time limit stopped the process; `stopped`: the stop signal ended it and its tree (#345).
 * @typedef {{ code: number, stdout: string, stderr: string, timedOut?: boolean, stopped?: boolean }} RunOut */
/** One child process, no shell, with a time limit (`timeoutMs`, else RUN_TIMEOUT_MS); `signal`: the stop.
 * `onLine` (#345): each whole line of its stdout as it comes (the review's "part N of M").
 * @typedef {(cmd: string, args: string[], opts: { cwd: string, timeoutMs?: number, signal?: AbortSignal, onLine?: (line: string) => void }) => Promise<RunOut>} Run */
/**
 * What the tool passes in, and what the parts add. `projectDir` holds the project's settings;
 * `mainDir` is the main code checkout, where every git / gh read and the main-checkout verbs
 * run; `treeHead` is the issue tree's head at the call (on push-to-main, what lands). `repo`
 * (owner/name) is for the deploy wait; it is read with gh when absent. Added by the parts: `pr`,
 * `head` (the pull request's head commit, lowercase; the pushed `treeHead`, #163) and `prState` by
 * pull-request, with `headDeadline` (when the call's one wait for that head ends); `reviewed` by
 * review (a "pass", an "accepted" the owner gave, #164, or a "rejected", #162), with `receipt` (the newest receipt of
 * the head); `mainPr` by pull-request-main (the develop → main one); `mainHead` and `mainReviewed`
 * by review-main (the reviewed head of that pull request and its verdict, #189), with
 * `mainDeclined` (its current head, when the owner declined its merge). `review` is the
 * Publish review the flow task keeps (passed in by the tool), or the one a "fix" run hands back (#164).
 * `pushed` by push and `merged` by merge: the branch and the remote THIS call pushed to, the branch and the commit it merged (#202).
 * `child`: the workspace child the chain runs in (#198; `repo` is its GitHub `owner/name`), absent
 * in a one-repo project; the kept review and `sentToFix` apply only to the same child.
 * `adopted` (#221): the chain runs on an adopted pull request (`pr`), in a detached worktree of its
 * head (publish-tool.adopt.js); the review's `sentToFix` and kept review then carry that number.
 * @typedef {{ issue: string | number, projectDir: string, mainDir: string, treeHead?: string, child?: string, adopted?: boolean,
 *   worktree: string, branch: string,
 *   ways: import("../../lib/ways-of-working.js").WaysOfWorking | null, howFar: unknown,
 *   repo?: string, pr?: number, head?: string, prState?: string, headDeadline?: number,
 *   reviewed?: { head: string, verdict: "pass" | "accepted" | "rejected" },
 *   receipt?: import("../../lib/merge-decision.js").ReviewReceipt,
 *   review?: import("../../lib/types.js").ReviewRecord, mainPr?: number, mainHead?: string,
 *   mainReviewed?: { head: string, verdict: "pass" | "accepted" | "rejected" },
 *   mainDeclined?: string, pushed?: { branch: string, remote: string }, merged?: { branch: string, sha: string }, progress?: import("./publish-progress.js").Progress }} PublishCtx */

/** Milliseconds one child process may take before it is stopped. */
export const RUN_TIMEOUT_MS = 180_000;
/** Milliseconds a push or merge already running may still take after a stop before it is ended (#345). */
export const LATE_MS = 60_000;
/** The most characters of a verb's own output a blocked text carries. */
export const TEXT_CAP = 1200;

/** What a run answers when the stop came before it started. */
const NOT_STARTED = { code: 1, stdout: "", stderr: "stopped before it started", stopped: true };

/** The real runner: no shell, the time limit, the process env without a terminal prompt. A stop
 * (`signal`, #345) ends the child's whole tree (kill-tree.js) and answers `stopped`, never `timedOut`.
 * @type {Run} */
export function defaultRun(cmd, args, { cwd, timeoutMs = RUN_TIMEOUT_MS, signal, onLine }) {
  return new Promise((resolve) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
    const refused = ghTestRefusal(cmd, args, env); // a test never writes to the real GitHub
    if (refused) throw new Error(refused);
    if (signal?.aborted) {
      resolve({ ...NOT_STARTED });
      return;
    }
    // detached: a process group of its own, so a stop also finds a descendant whose parent already exited (kill-tree.js)
    const child = spawn(cmd, args, { cwd, env, timeout: timeoutMs, detached: true, stdio: ["ignore", "pipe", "pipe"] }); // prettier-ignore
    const hook = killOnStop(child, signal, { ownGroup: true });
    let stdout = "";
    let stderr = "";
    let seen = 0; // how much of stdout went to onLine, whole lines only
    child.stdout.on("data", (d) => {
      stdout += String(d);
      if (!onLine) return;
      const end = stdout.lastIndexOf("\n") + 1;
      if (end > seen) for (const l of stdout.slice(seen, end).split("\n").slice(0, -1)) onLine(l);
      seen = Math.max(seen, end);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", (e) => {
      resolve({ code: 1, stdout, stderr: stderr || e.message });
    });
    child.on("close", (code, sig) => {
      hook.off();
      if (hook.stopped()) {
        void hook.gone().then(() => {
          resolve({ code: code ?? 1, stdout, stderr: `${stderr}\nstopped`, stopped: true });
        });
        return;
      }
      if (!sig) {
        resolve({ code: code ?? 1, stdout, stderr });
        return;
      }
      const stop = `\nstopped by ${sig} (time limit ${timeoutMs / 1000} s)`;
      resolve({ code: code ?? 1, stdout, stderr: stderr + stop, timedOut: true });
    });
  });
}

/** @param {string} s */
export const clip = (s) => s.trim().slice(0, TEXT_CAP);

/** A verb's refusal: its stderr when it wrote one (the verbs print their STOP and what clears it
 * there), else its stdout. @param {RunOut} r */
export const refusalText = (r) => clip(r.stderr.trim() ? r.stderr : r.stdout) || `exit ${r.code}, no output`; // prettier-ignore

/** @param {string} part @param {RunOut} r @returns {PartResult} */
export const refused = (part, r) => ({ blocked: `${part}-refused`, text: refusalText(r) });

/** A verb's refusal, except a conflicting pull request: that one is repair, naming
 * `issuekit pr update <PR#> --resolve`, so the issue goes back to Fix (#201). Only a conflict
 * BLOCKER counts (`conflictBlockerPr`, issuekit-plumb.js: a stderr blocker line); the same mark in
 * a FLAG line ("this push resolves it") is not one. The whole stderr is searched; only the text
 * shown is clipped. The PR number is the blocker line's.
 * @param {string} part @param {RunOut} r @returns {PartResult} */
export function refusedOrConflict(part, r) {
  const num = conflictBlockerPr(r.stderr);
  if (num === null) return refused(part, r);
  const text = clip(r.stderr);
  const how = `Pull request #${num} conflicts with its base branch, so nothing was ${part === "push" ? "pushed" : "merged"}. Run \`${resolveCommand(num)}\` in the issue's worktree, resolve the files it lists, then call publish again.`; // prettier-ignore
  return { repair: true, text: clip(`${how}\n\n${text}`) };
}

/** @param {PublishCtx} ctx */
export const issueNum = (ctx) => String(ctx.issue).replace(/^#/, "");

/** What gh answers about a pull request. @typedef {{ number?: unknown, headRefOid?: unknown, state?: unknown, comments?: { body?: unknown }[] }} GhPr */
/** A pull request as the parts keep it. @typedef {{ pr: number, head: string, prState: string }} PrRow */

/** JSON in a text, or null. @param {string} s @returns {unknown} */
export function parseJson(s) {
  try {
    return /** @type {unknown} */ (JSON.parse(s));
  } catch {
    return null;
  }
}

/** The clock and the sleep of the waits (#163); tests pass fakes. The real clock is monotonic
 * (performance.now): a wall clock set back gives no time back to a deadline. `turn`: the seams of
 * the wait for the repo's turn (#271, repo-turn.js). `signal`: the publish's one stop (#345): every
 * run, sleep and wait for the turn ends on it. `out`: the reads a write that goes out asks first
 * (publish-parts.out.js); `lateMs`: how long a push or merge may still run after a stop.
 * @typedef {{ now?: () => number, sleep?: (ms: number) => Promise<void>, signal?: AbortSignal,
 *   out?: import("./publish-parts.out.js").OutReads, lateMs?: number,
 *   turn?: import("../cli/repo-turn.js").TurnDeps<(ms: number) => Promise<void>> }} Clock */

/** The parts' readers and writers over one runner. `calm`: the runner WITHOUT the stop, for what
 * must still run after one (a temp worktree's removal, a test label put back, #345).
 * @param {Run} base @param {Clock} [clock] */
export function io(base, clock = {}) {
  const { signal } = clock;
  /** @type {Run} */
  const run = signal ? (cmd, args, opts) => base(cmd, args, { signal, ...opts }) : base;
  const calm = base;
  const stopped = () => !!signal?.aborted;
  /** `timeoutMs`: the verb's own limit (default RUN_TIMEOUT_MS); `onLine`: its stdout line by line.
   * @param {string[]} args @param {string} cwd @param {number} [timeoutMs] @param {(line: string) => void} [onLine] */
  const issuekit = (args, cwd, timeoutMs, onLine) =>
    run(process.execPath, [ISSUEKIT, ...args], { cwd, ...(timeoutMs === undefined ? {} : { timeoutMs }), ...(onLine ? { onLine } : {}) }); // prettier-ignore
  /** gh's JSON answer, or null when gh failed or printed something else. `timeoutMs`: the
   * read's own limit (default RUN_TIMEOUT_MS).
   * @param {string[]} args @param {string} cwd @param {number} [timeoutMs] @returns {Promise<unknown>} */
  const ghJson = async (args, cwd, timeoutMs) => {
    const r = await run("gh", args, timeoutMs === undefined ? { cwd } : { cwd, timeoutMs });
    return r.code === 0 ? parseJson(r.stdout) : null;
  };
  /** The open pull request from `head` (into `base` when given), else its merged one whose head is
   * the commit `want` (a merged pull request is never reused for new commits, #189), or null.
   * @param {string} head @param {string} cwd @param {string} [base] @param {number} [timeoutMs]
   * @param {string} [want] @returns {Promise<PrRow | null>} */
  const prOf = async (head, cwd, base, timeoutMs, want) => {
    const args = ["pr", "list", "--head", head, ...(base ? ["--base", base] : []), "--state", "all", "--json", "number,headRefOid,state", "--limit", "20"]; // prettier-ignore
    const rows = /** @type {GhPr[] | null} */ (await ghJson(args, cwd, timeoutMs));
    if (!Array.isArray(rows)) return null;
    const wanted = want?.toLowerCase();
    const atWant = (/** @type {GhPr} */ p) => !!wanted && typeof p.headRefOid === "string" && p.headRefOid.toLowerCase() === wanted; // prettier-ignore
    const row = rows.find((p) => p?.state === "OPEN") ?? rows.find((p) => p?.state === "MERGED" && atWant(p)); // prettier-ignore
    if (!row || typeof row.number !== "number" || !Number.isSafeInteger(row.number)) return null;
    return {
      pr: row.number,
      head: (typeof row.headRefOid === "string" ? row.headRefOid : "").toLowerCase(),
      prState: String(row.state),
    };
  };
  /** The issue branch's pull request; a merged one only at `want`.
   * @param {PublishCtx} ctx @param {number} [timeoutMs] @param {string} [want] */
  const prOfBranch = (ctx, timeoutMs, want) => prOf(ctx.branch, ctx.worktree, undefined, timeoutMs, want); // prettier-ignore
  /** @param {string[]} args @param {string} cwd */
  const gitOut = async (args, cwd) => {
    const r = await run("git", args, { cwd });
    return r.code === 0 ? r.stdout.trim() : "";
  };
  /** Is the pull request merged? @param {number | undefined} pr @param {string} cwd */
  const prMerged = async (pr, cwd) => {
    if (!pr) return false;
    const v = /** @type {GhPr | null} */ (await ghJson(["pr", "view", String(pr), "--json", "state"], cwd)); // prettier-ignore
    return v?.state === "MERGED";
  };
  /** GitHub's view of pull request `pr` for the merged reads (#334, #348), or null: none, or unreadable.
   * @param {number | undefined} pr @param {string} cwd @returns {Promise<MergeView | null>} */
  const prMergeView = async (pr, cwd) =>
    pr ? /** @type {MergeView | null} */ (await ghJson(["pr", "view", String(pr), "--json", MERGE_FIELDS], cwd)) : null; // prettier-ignore
  /** Is pull request `pr` merged at commit `head` (#348)? Open, closed, merged at another commit or
   * unreadable: no; no commit given: no, nothing read. @param {number | undefined} pr
   * @param {string | undefined} head @param {string} cwd */
  const prMergedAt = async (pr, head, cwd) => !!head && mergedAtHead(await prMergeView(pr, cwd), head); // prettier-ignore
  /** The project's owner/name: the ctx's, else gh's answer in `cwd`, else a refusal.
   * @param {PublishCtx} ctx @param {string} cwd @returns {Promise<{ repo: string } | { out: RunOut }>} */
  const repoOf = async (ctx, cwd) => {
    if (ctx.repo) return { repo: ctx.repo };
    const r = await run("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], { cwd }); // prettier-ignore
    return r.code === 0 && r.stdout.trim() ? { repo: r.stdout.trim() } : { out: r };
  };
  const now = clock.now ?? (() => performance.now());
  const given = clock.sleep;
  /** @param {number} ms */
  const sleep = (ms) => (stopped() ? Promise.resolve() : given ? given(ms) : stopSleep(ms, signal)); // prettier-ignore
  /** Run `fn`, a git part's write in `cwd` (push, merge, cleanup), holding the repo's turn (#271):
   * a commit or another publish in the same repo goes first, and while it does the part's live
   * line names it. @template T @param {PublishCtx} ctx @param {string} what the part's name
   * @param {string} cwd @param {() => Promise<T>} fn @returns {Promise<T>} */
  const turn = (ctx, what, cwd, fn) =>
    withTurn(cwd, { issue: ctx.issue, what: `publish ${what}` }, fn, {
      ...clock.turn,
      ...(signal ? { signal } : {}),
      onWait: (h) => {
        progressOf(ctx)?.count(what, `waiting for the repo's turn: ${holderText(h)} holds it`);
      },
    });
  const out = clock.out ?? null;
  const lateMs = clock.lateMs ?? LATE_MS;
  return { run, calm, stopped, signal, out, lateMs, issuekit, ghJson, prOf, prOfBranch, gitOut, prMerged, prMergeView, prMergedAt, repoOf, now, sleep, turn }; // prettier-ignore
}

/** The fields of the merged reads. */
const MERGE_FIELDS = "state,headRefOid,headRefName,baseRefName,isCrossRepository";
/** @typedef {{ state?: unknown, headRefOid?: unknown, headRefName?: unknown, baseRefName?: unknown, isCrossRepository?: unknown }} MergeView */

/** Does the view show the pull request merged at commit `head`? The one rule of "merged at this
 * commit" (#348). @param {MergeView | null} v @param {string | undefined} head @returns {boolean} */
export const mergedAtHead = (v, head) =>
  v?.state === "MERGED" && !!head && typeof v.headRefOid === "string" && v.headRefOid.toLowerCase() === head.toLowerCase(); // prettier-ignore

/** @typedef {ReturnType<typeof io>} Io */

/** A chain part over the typed ctx. `done` may write facts into the ctx it is given: the chain
 * passes its live ctx to `done`, and a skipped part has no other way to hand on what it read.
 * @param {string} name @param {(ctx: PublishCtx) => Promise<PartResult>} run
 * @param {(ctx: PublishCtx) => Promise<boolean>} [done] @returns {ChainPart} */
export function part(name, run, done) {
  const typed = (/** @type {ChainCtx} */ ctx) => /** @type {PublishCtx} */ (/** @type {unknown} */ (ctx)); // prettier-ignore
  return {
    name,
    run: (ctx) => run(typed(ctx)),
    ...(done ? { done: (/** @type {ChainCtx} */ ctx) => done(typed(ctx)) } : {}),
  };
}
