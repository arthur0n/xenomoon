// The shared pieces of the Publish parts (#159): the child-process runner, the readers over it,
// the refusal texts and the typed part wrapper. Every part module builds on these.
import { spawn } from "node:child_process";
import { ISSUEKIT } from "../core/config.js";

/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-chain.js").ChainCtx} ChainCtx */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** `timedOut`: the time limit stopped the process. @typedef {{ code: number, stdout: string, stderr: string, timedOut?: boolean }} RunOut */
/** One child process, no shell, with a time limit (`timeoutMs`, else RUN_TIMEOUT_MS).
 * @typedef {(cmd: string, args: string[], opts: { cwd: string, timeoutMs?: number }) => Promise<RunOut>} Run */
/**
 * What the tool passes in, and what the parts add. `projectDir` holds the project's settings;
 * `mainDir` is the main code checkout, where every git / gh read and the main-checkout verbs
 * run; `treeHead` is the issue tree's head at the call (on push-to-main, what lands). `repo`
 * (owner/name) is for the deploy wait; it is read with gh when absent. Added by the parts: `pr`,
 * `head` (the pull request's head commit, lowercase) and `prState` by pull-request; `reviewed` by
 * review (a "pass", or an "accepted" the owner gave, #164), with `receipt` (the newest receipt of
 * the head); `mainPr` by pull-request-main (the develop → main one). `review` is the Publish
 * review the flow task keeps (passed in by the tool), or the one a "fix" run hands back (#164).
 * @typedef {{ issue: string | number, projectDir: string, mainDir: string, treeHead?: string,
 *   worktree: string, branch: string,
 *   ways: import("../../lib/ways-of-working.js").WaysOfWorking | null, howFar: unknown,
 *   repo?: string, pr?: number, head?: string, prState?: string,
 *   reviewed?: { head: string, verdict: "pass" | "accepted" },
 *   receipt?: import("../../lib/merge-decision.js").ReviewReceipt,
 *   review?: import("../../lib/types.js").ReviewRecord, mainPr?: number }} PublishCtx */

/** Milliseconds one child process may take before it is stopped. */
export const RUN_TIMEOUT_MS = 180_000;
/** The most characters of a verb's own output a blocked text carries. */
export const TEXT_CAP = 1200;

/** The real runner: no shell, the time limit, the process env without a terminal prompt.
 * @type {Run} */
export function defaultRun(cmd, args, { cwd, timeoutMs = RUN_TIMEOUT_MS }) {
  return new Promise((resolve) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
    const child = spawn(cmd, args, { cwd, env, timeout: timeoutMs, stdio: ["ignore", "pipe", "pipe"] }); // prettier-ignore
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", (e) => {
      resolve({ code: 1, stdout, stderr: stderr || e.message });
    });
    child.on("close", (code, signal) => {
      if (!signal) {
        resolve({ code: code ?? 1, stdout, stderr });
        return;
      }
      const stop = `\nstopped by ${signal} (time limit ${timeoutMs / 1000} s)`;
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

/** The parts' readers and writers over one runner. @param {Run} run */
export function io(run) {
  /** @param {string[]} args @param {string} cwd */
  const issuekit = (args, cwd) => run(process.execPath, [ISSUEKIT, ...args], { cwd });
  /** gh's JSON answer, or null when gh failed or printed something else.
   * @param {string[]} args @param {string} cwd @returns {Promise<unknown>} */
  const ghJson = async (args, cwd) => {
    const r = await run("gh", args, { cwd });
    return r.code === 0 ? parseJson(r.stdout) : null;
  };
  /** The open pull request from `head` (into `base` when given), else its merged one (gh lists the
   * newest first), or null.
   * @param {string} head @param {string} cwd @param {string} [base] @returns {Promise<PrRow | null>} */
  const prOf = async (head, cwd, base) => {
    const args = ["pr", "list", "--head", head, ...(base ? ["--base", base] : []), "--state", "all", "--json", "number,headRefOid,state", "--limit", "20"]; // prettier-ignore
    const rows = /** @type {GhPr[] | null} */ (await ghJson(args, cwd));
    if (!Array.isArray(rows)) return null;
    const row = rows.find((p) => p?.state === "OPEN") ?? rows.find((p) => p?.state === "MERGED");
    if (!row || typeof row.number !== "number" || !Number.isSafeInteger(row.number)) return null;
    return {
      pr: row.number,
      head: (typeof row.headRefOid === "string" ? row.headRefOid : "").toLowerCase(),
      prState: String(row.state),
    };
  };
  /** The issue branch's pull request. @param {PublishCtx} ctx */
  const prOfBranch = (ctx) => prOf(ctx.branch, ctx.worktree);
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
  /** The project's owner/name: the ctx's, else gh's answer in `cwd`, else a refusal.
   * @param {PublishCtx} ctx @param {string} cwd @returns {Promise<{ repo: string } | { out: RunOut }>} */
  const repoOf = async (ctx, cwd) => {
    if (ctx.repo) return { repo: ctx.repo };
    const r = await run("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], { cwd }); // prettier-ignore
    return r.code === 0 && r.stdout.trim() ? { repo: r.stdout.trim() } : { out: r };
  };
  return { run, issuekit, ghJson, prOf, prOfBranch, gitOut, prMerged, repoOf };
}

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
