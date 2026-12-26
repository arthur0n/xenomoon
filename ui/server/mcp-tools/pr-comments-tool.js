// mcp__ui__pr_comments (#165): the unresolved review comments of an issue's open pull requests,
// each judged by a fresh agent and by Codex (with Codex off, the Claude reviewer, #272) on one
// snapshot of the PR head, saved on the flow task
// as one row per comment and given back as the owner's list. Main session only, no card. While
// paused it runs nothing; a pause during the runs aborts both reviewers and nothing is saved.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { commentExcerpt, prCommentsText } from "../../lib/pr-comments-text.js";
import { PROJECT_DIR } from "../core/config.js";
import { issueLabel, resolveIssue } from "../../lib/issue-ref.js";
import { readTasks } from "../features/tasks/tasks-store.js";
import { pauseRefusal, readPause } from "../features/tasks/pause.js";
import { writeComments } from "../features/tasks/tasks-store.comments.js";
import { defaultRun } from "./publish-parts.io.js";
import { readPrComments } from "./pr-comments.read.js";
import { snapshotPr } from "./pr-comments.snapshot.js";
import { runVerdicts } from "./pr-comments.verdicts.js";

/** @typedef {(obj: import("../../lib/types.js").OutMsg) => void} Send */
/** @typedef {import("../../lib/types.js").CommentRow} CommentRow */
/** @typedef {import("../../lib/types.js").CommentsRecord} CommentsRecord */
/** @typedef {import("./pr-comments.read.js").PrComments} PrComments */
/** @typedef {import("./pr-comments.verdicts.js").Verdict} Verdict */
/**
 * Everything the tool reads or writes; each has a real default.
 * @typedef {{ projectDir?: string, run?: import("./publish-parts.io.js").Run, readPrComments?: typeof readPrComments,
 *   snapshotPr?: typeof snapshotPr, runVerdicts?: typeof runVerdicts, writeComments?: typeof writeComments,
 *   now?: () => string, send?: Send, readPause?: (projectDir: string) => { since: string } | null,
 *   every?: (ms: number, fn: () => void) => () => void }} PrCommentsDeps
 */
/** @typedef {{ signal: AbortSignal, check: () => boolean, text: () => string }} PauseWatch */

export const PR_COMMENTS_DESCRIPTION =
  "Review comments of a pull request: reads every unresolved review comment (bots and people) of " +
  "the issue's open pull requests, gets a fresh agent's verdict and a Codex verdict on each (with " +
  "Codex off, a Claude reviewer's verdict instead, each Claude verdict naming its model), saves " +
  "the table on the issue and returns it as a list. Call it before you ask the owner anything " +
  "about those comments, and paste the list before the question. Takes minutes.";

const MOVED =
  "The pull request changed during the review; call again. Nothing was saved."; // prettier-ignore

/** How often the pause is read while the reviewers run. */
export const PAUSE_CHECK_MS = 2000;

/** The pause watch of one call: `check()` reads the pause; the first pause seen aborts `signal`
 * (both reviewers hold it) and stays seen. @param {Required<PrCommentsDeps>} d @returns {PauseWatch} */
function pauseWatch(d) {
  const ctl = new AbortController();
  /** @type {string | null} */
  let since = null;
  const check = () => {
    const pause = since === null ? d.readPause(d.projectDir) : null;
    if (pause) {
      since = pause.since;
      ctl.abort();
    }
    return since !== null;
  };
  const text = () =>
    `${pauseRefusal("pr_comments", since ?? "an unknown time")} Nothing was saved; call pr_comments again after the owner's "continue".`; // prettier-ignore
  return { signal: ctl.signal, check, text };
}

/** The real repeating timer, unref'd so it never holds the process. @param {number} ms
 * @param {() => void} fn @returns {() => void} the stop */
function every(ms, fn) {
  const h = setInterval(fn, ms);
  h.unref();
  return () => {
    clearInterval(h);
  };
}

/** @param {string} text */
const ok = (text) => ({ content: [{ type: /** @type {const} */ ("text"), text }] });
/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** One saved row of a comment and its verdicts. @param {PrComments["comments"][number]} c
 * @param {Verdict} v @returns {CommentRow} */
function rowOf(c, v) {
  /** @type {CommentRow} */
  const row = {
    pr: c.pr,
    commentId: c.commentId,
    threadId: c.threadId,
    bodySha: c.bodySha,
    author: c.author,
    path: c.path,
    line: c.line,
    excerpt: commentExcerpt(c.body),
    onPr: c.outdated ? "unresolved, outdated" : "unresolved",
    inCode: v.inCode,
    fresh: v.fresh,
    codex: v.codex,
    fix: v.fix,
  };
  if (v.incomplete) row.incomplete = v.incomplete;
  if (v.reviewer) row.reviewer = v.reviewer;
  return row;
}

/** The verdicts of one PR on its own snapshot (always removed), or a refusal text.
 * @param {PrComments} p @param {string} codeDir @param {Required<PrCommentsDeps>} d
 * @param {PauseWatch} w @returns {Promise<CommentRow[] | string>} */
async function judgePr(p, codeDir, d, w) {
  const snap = await d.snapshotPr({ pr: p.pr, head: p.head, codeDir, run: d.run, stopped: w.check }); // prettier-ignore
  if (!snap.ok) return `pr_comments refused: ${snap.message} Nothing was saved.`;
  try {
    const verdicts = await d.runVerdicts({ comments: p.comments, dir: snap.dir, signal: w.signal, deps: { send: d.send, paused: w.check } }); // prettier-ignore
    return p.comments.map((c, i) => rowOf(c, verdicts[i] ?? { fresh: "", codex: "", inCode: "", fix: "", incomplete: "no verdict" })); // prettier-ignore
  } finally {
    await snap.remove();
  }
}

/** Every PR's rows, the pause read every PAUSE_CHECK_MS meanwhile (the timer always stopped);
 * a refusal or pause text instead. @param {PrComments[]} todo @param {string} codeDir
 * @param {Required<PrCommentsDeps>} d @param {PauseWatch} w @returns {Promise<CommentRow[] | string>} */
async function judgeAll(todo, codeDir, d, w) {
  const stop = d.every(PAUSE_CHECK_MS, () => void w.check());
  try {
    /** @type {CommentRow[]} */
    const rows = [];
    for (const p of todo) {
      if (w.check()) break;
      const r = await judgePr(p, codeDir, d, w);
      if (typeof r === "string") return w.check() ? w.text() : r;
      rows.push(...r);
    }
    return w.check() ? w.text() : rows;
  } finally {
    stop();
  }
}

/** Save the table and answer with it (or the store's refusal); a pause seen now saves nothing.
 * @param {string} issue @param {CommentsRecord} saved @param {Required<PrCommentsDeps>} d
 * @param {PauseWatch} w @param {string} [lead] */
function save(issue, saved, d, w, lead) {
  if (w.check()) return w.text();
  const written = d.writeComments(issue, saved);
  if ("error" in written) return `pr_comments refused: the table could not be saved: ${written.error}`; // prettier-ignore
  d.send({ type: "tasks", tasks: written.list });
  return [lead, prCommentsText(saved)].filter(Boolean).join("\n\n");
}

/** The tool's work for one call. @param {{ issue: string | number }} input
 * @param {Required<PrCommentsDeps>} d @returns {Promise<string>} */
export async function prComments(input, d) {
  const r = resolveIssue(input.issue, { board: readTasks() });
  if (!r.ok && r.reason === "not-an-issue") return `pr_comments refused: "${String(input.issue)}" is not an issue number. Nothing was run.`; // prettier-ignore
  if (!r.ok) return `pr_comments refused: ${r.error} Nothing was run.`;
  const issue = r.key;
  const w = pauseWatch(d);
  if (w.check()) return w.text();
  const read = await d.readPrComments({ issue, projectDir: d.projectDir, run: d.run });
  if (w.check()) return w.text();
  if (!read.ok) return `pr_comments refused: ${read.message} Nothing was saved.`;
  const prs = read.prs.map(({ pr, head }) => ({ pr, head }));
  const todo = read.prs.filter((p) => p.comments.length > 0);
  if (!todo.length) {
    const lead = read.prs.length ? "" : `No open pull request found for ${issueLabel(issue)}.`;
    return save(issue, { at: d.now(), prs, rows: [] }, d, w, lead);
  }
  const rows = await judgeAll(todo, read.codeDir, d, w);
  if (typeof rows === "string") return rows;
  const again = await d.readPrComments({ issue, projectDir: d.projectDir, run: d.run });
  if (w.check()) return w.text();
  if (!again.ok) return `pr_comments refused: ${again.message} Nothing was saved.`;
  const heads = new Map(again.prs.map((p) => [p.pr, p.head]));
  if (todo.some((p) => heads.get(p.pr) !== p.head)) return MOVED;
  return save(issue, { at: d.now(), prs, rows }, d, w);
}

/** The real dependencies, with `deps` over them. @param {Send} send @param {PrCommentsDeps} deps
 * @returns {Required<PrCommentsDeps>} */
function withDefaults(send, deps) {
  return {
    projectDir: deps.projectDir ?? PROJECT_DIR,
    run: deps.run ?? defaultRun,
    readPrComments: deps.readPrComments ?? readPrComments,
    snapshotPr: deps.snapshotPr ?? snapshotPr,
    runVerdicts: deps.runVerdicts ?? runVerdicts,
    writeComments: deps.writeComments ?? writeComments,
    now: deps.now ?? (() => new Date().toISOString()),
    send: deps.send ?? send,
    readPause: deps.readPause ?? readPause,
    every: deps.every ?? every,
  };
}

/** Build the review-comments tool (registered by ui-server.js). @param {Send} send
 * @param {PrCommentsDeps} [deps] */
export function makePrCommentsTool(send, deps = {}) {
  const d = withDefaults(send, deps);
  return tool(
    "pr_comments",
    PR_COMMENTS_DESCRIPTION,
    { issue: z.union([z.number(), z.string()]).describe("The issue whose pull requests are read, e.g. 84.") }, // prettier-ignore
    async (input) => {
      try {
        return ok(await prComments(input, d));
      } catch (e) {
        return ok(`pr_comments failed: ${why(e)} Nothing was saved.`);
      }
    },
  );
}
