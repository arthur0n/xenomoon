// The publish tool (#159): runs an issue's Publish chain by code (publish-chain.js over the real
// parts, publish-parts.js) and moves the board itself: the route done → its Publish exit; a part
// a step can repair → Fix (this tool owns that move); a part nothing can repair → a blocked record
// on the flow task, and the same refusal is not run again on the same head commit.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { syncHoldFile } from "../../lib/repo-sync.js";
import { stopRoute } from "../../lib/stop-points.js";
import { readWaysOfWorking } from "../../lib/ways-of-working.js";
import { ownerBoardDir } from "../../lib/workspace.js";
import { PROJECT_DIR } from "../core/config.js";
import { blockedKey, sameRefusal } from "../features/tasks/flow-blocked.js";
import { DISPLAY_NAMES, canonicalIssue, fromLegacyTitle } from "../features/tasks/flow-machine.js";
import { findOpenFlow } from "../features/tasks/flow-task.js";
import { pauseRefusal, readPause } from "../features/tasks/pause.js";
import { gatherPublishFacts, publishStop } from "../features/tasks/publish-check.js";
import { ALREADY_DONE, chainFor, runChain } from "../features/tasks/publish-chain.js";
import { writeBlocked } from "../features/tasks/tasks-store.blocked.js";
import { writeReview } from "../features/tasks/tasks-store.review.js";
import { applyTaskOp, readTasks } from "../features/tasks/tasks-store.js";
import { makeParts } from "./publish-parts.js";
import { locateIssueTree } from "../cli/issue-tree.js";
import { readIssueHowFar } from "./publish-tool.ctx.js";
import { findingsAnswer, findingsRoute, fixText, rejectedNote, waitForRejectedP0 } from "./publish-tool.findings.js"; // prettier-ignore

/** @typedef {(obj: import("../../lib/types.js").OutMsg) => void} Send */
/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../features/tasks/publish-chain.js").ChainResult} ChainResult */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../cli/how-far.js").HowFar} HowFar */
/** @typedef {import("../../lib/types.js").ReviewRecord} ReviewRecord */
/** @typedef {{ list: Task[], error?: string, info?: string }} OpResult */
/**
 * Everything the tool reads or writes; each has a real default. `flow` makes one board move
 * (default: the tasks store's op "flow", with `publishDeps` for the Publish exit check).
 * `readHold` gives the install's sync hold file that holds the project, or null.
 * @typedef {{ projectDir?: string, readPause?: typeof readPause, readBoard?: () => Task[],
 *   readHold?: (projectDir: string) => string | null,
 *   locate?: typeof locateIssueTree, readWays?: typeof readWaysOfWorking,
 *   readHowFar?: typeof readIssueHowFar, parts?: Partial<Record<string, ChainPart>>,
 *   flow?: (op: { op: "flow", issue: string, to: string }) => OpResult,
 *   publishDeps?: import("../features/tasks/publish-check.js").PublishDeps,
 *   writeBlocked?: typeof writeBlocked, writeReview?: typeof writeReview, now?: () => string,
 *   readFacts?: (issue: string, projectDir: string) => import("../features/tasks/publish-check.js").PublishFacts }} PublishDeps */

export const PUBLISH_DESCRIPTION =
  "Publish an issue: runs every publish step in order by code (push, pull request, Codex review " +
  "of the pull request, CI wait, merge, deploy check, cleanup, as the project's way of working " +
  "and the issue's How far allow) and moves the issue on the board itself. Call it once when an " +
  "issue is at Publish. Never type the push, the pull request, the review or the merge yourself. " +
  "`retry: true` only when the owner said to try a blocked issue again.";

/** Refusals that can change by themselves (a wait or a read: time limits, no run yet, cancelled,
 * gh reads, another commit's deploy, the board's exit check, the pause, the sync hold), so they are re-run. */
const RETRYABLE = new Set(["pr-head-time-limit", "ci-time-limit", "ci-cancelled", "ci-wait-refused", "deploy-time-limit", "deploy-no-run", "deploy-cancelled", "deploy-gh-error", "deploy-unsettled", "deploy-other-commit", "exit-refused", "paused", "sync-hold"]); // prettier-ignore
const NOTHING_RUN = "Nothing was run.";
const STOP_HERE =
  "Tell the owner this once, in these words. Do not retry, do not move the issue, do not open a card."; // prettier-ignore
/** The waits the session itself may run again, without the owner's retry (#163), and its words. */
const CALL_AGAIN = new Set(["pr-head-time-limit"]);
const CALL_AGAIN_TEXT = "Call publish again when you are ready; the owner's retry is not needed.";

/** The sync hold's refusal: the hold file named. @param {string} file */
const holdRefusal = (file) =>
  `the publish tool refused: the install's sync hold is set (${file}); the owner brings the branches level and clears it first.`; // prettier-ignore
/** The owner project's hold (the workspace root for a child repo), else the project's own. @param {string} dir */
const readHold = (dir) => syncHoldFile(dir, ownerBoardDir(dir, { lenient: true }));

/** @param {string} text */
const ok = (text) => ({ content: [{ type: /** @type {const} */ ("text"), text }] });
/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** One short line per step of the run. @param {ChainResult["steps"]} steps */
const stepLines = (steps) =>
  steps.length
    ? steps.map((s) => `- ${s.name}: ${s.outcome === "skipped" ? (s.note ?? ALREADY_DONE) : s.outcome}`) // prettier-ignore
    : ["- no step ran"];

/** Where Publish exits when the whole route ran: Waiting for the proof when How far is the
 * route's last point (what lands on main: "Went live", publish.md "Next"); an earlier stop is
 * "Not allowed further" → Ready, not published.
 * @param {import("../../lib/ways-of-working.js").WaysOfWorking | null} ways
 * @param {import("../cli/how-far.js").HowFar} howFar */
export function exitOf(ways, howFar) {
  const stop = ways ? publishStop(howFar, ways) : null;
  return stop !== null && stop === stopRoute(ways).at(-1) ? "waiting-proof" : "ready-not-published"; // prettier-ignore
}

/** The real dependencies, with `deps` over them. @param {Send} send @param {PublishDeps} deps
 * @param {string} [key] the session's key (#156): the origin of the flow moves */
function withDefaults(send, deps, key) {
  const now = deps.now ?? (() => new Date().toISOString());
  return {
    projectDir: deps.projectDir ?? PROJECT_DIR,
    readPause: deps.readPause ?? readPause,
    readHold: deps.readHold ?? readHold,
    readBoard: deps.readBoard ?? readTasks,
    locate: deps.locate ?? locateIssueTree,
    readWays: deps.readWays ?? readWaysOfWorking,
    readHowFar: deps.readHowFar ?? readIssueHowFar,
    parts: deps.parts ?? makeParts({ send }),
    flow:
      deps.flow ??
      ((/** @type {{ op: "flow", issue: string, to: string }} */ op) =>
        applyTaskOp({ ...op, _by: "publish" }, now(), { session: key }, deps.publishDeps)),
    writeBlocked: deps.writeBlocked ?? writeBlocked,
    writeReview: deps.writeReview ?? writeReview,
    readFacts:
      deps.readFacts ??
      ((/** @type {string} */ issue, /** @type {string} */ dir) => gatherPublishFacts(issue, dir, deps.publishDeps)), // prettier-ignore
    now,
    send,
  };
}
/** @typedef {ReturnType<typeof withDefaults>} Deps */

/** Why nothing may run, or the issue's flow state and tree. Pure reads, nothing written.
 * @param {string | number | undefined} raw @param {Deps} d
 * @returns {string | { issue: string, state: FlowState, tree: ReturnType<typeof locateIssueTree> }} */
function preflight(raw, d) {
  const issue = canonicalIssue(raw);
  if (!issue) return `publish refused: issue must be an issue number, e.g. issue:84. ${NOTHING_RUN}`; // prettier-ignore
  const pause = d.readPause(d.projectDir);
  if (pause) return pauseRefusal("the publish tool", pause.since);
  const hold = d.readHold(d.projectDir);
  if (hold) return `${holdRefusal(hold)} ${NOTHING_RUN}`;
  const open = findOpenFlow(d.readBoard(), issue);
  const state = open && (open.flow ?? fromLegacyTitle(open.title));
  if (!state) return `publish refused: #${issue} has no open flow task. ${NOTHING_RUN}`;
  if (state.at !== "publish")
    return `publish refused: #${issue} is at ${DISPLAY_NAMES[state.at] ?? state.at}, not at Publish. ${NOTHING_RUN}`; // prettier-ignore
  return { issue, state, tree: d.locate(issue, d.projectDir) };
}

/** "Nothing changed": the recorded refusal stands on this head and the owner did not say retry.
 * @param {FlowState} state @param {string} head @param {boolean} retry @returns {string | null} */
function unchanged(state, head, retry) {
  const b = state.blocked;
  if (!b || retry || RETRYABLE.has(b.code)) return null;
  if (!sameRefusal(state, blockedKey({ head, code: b.code }))) return null;
  return `Nothing changed since the last refusal (${b.part}): ${b.text}\n${NOTHING_RUN} ${STOP_HERE}`; // prettier-ignore
}

/** Save the refusal on the flow task and broadcast the board. @param {Deps} d @param {string} issue
 * @param {{ head: string, code: string, text: string, part: string }} r @returns {string} */
function block(d, issue, r) {
  const record = { key: blockedKey(r), code: r.code, text: r.text, part: r.part, at: d.now() };
  const w = d.writeBlocked(issue, record);
  if ("error" in w) return ` (the refusal could not be saved: ${w.error})`;
  d.send({ type: "tasks", tasks: w.list });
  return "";
}

/** Keep (or with null, drop) the Publish review on the flow task and broadcast the board (#164).
 * @param {Deps} d @param {string} issue @param {ReviewRecord | null} review @returns {string} */
function keepReview(d, issue, review) {
  const w = d.writeReview(issue, review);
  if ("error" in w) return ` (the review's findings could not be kept: ${w.error})`;
  d.send({ type: "tasks", tasks: w.list });
  return "";
}

/** The answer when the review's move to Fix was refused for the fix budget and the issue now waits
 * for the owner (#164): what the review found, and that the owner's card holds the findings.
 * @param {string} issue @param {ReviewRecord} review @param {OpResult & { error: string }} r
 * @param {string} steps @returns {string} */
function budgetStop(issue, review, r, steps) {
  const { p0, p1 } = review.counts;
  const said = `STOPPED: the review found P0 ${p0} · P1 ${p1} on commit ${review.head.slice(0, 12)}. The fix budget of #${issue} is used, so it did not go back to Fix; it waits for the owner. The owner's card is open with the findings and two answers: "Merge as it is" or "One more fix round". Stop here: do not retry, do not move the issue; the owner's answer comes back to you.`; // prettier-ignore
  return [said, `(${r.error})`, r.info, steps].filter(Boolean).join("\n");
}

/** One board move, broadcast. @param {Deps} d @param {string} issue @param {string} to */
function moveTo(d, issue, to) {
  const r = d.flow({ op: "flow", issue, to });
  d.send({ type: "tasks", tasks: r.list });
  return r;
}

/** The routes of a review with readable P0/P1 findings that come before any move (#162): the
 * FINDINGS answer (the review kept, marked asked), or the rejected P0s' wait (the move to Waiting for
 * the owner, the first P0's card open, no round); else the judged
 * findings' standing for the move to Fix (null: today's way).
 * @param {Deps} d @param {string} issue @param {ReviewRecord} review @param {string} steps
 * @returns {{ answer: string } | { standing: import("./publish-tool.findings.js").Standing | null }} */
function judged(d, issue, review, steps) {
  const route = findingsRoute(review);
  if (!route) return { standing: null };
  if (route.ask) return { answer: findingsAnswer(issue, route.review, steps, keepReview(d, issue, route.review)) }; // prettier-ignore
  const p0 = route.standing.rejectedP0;
  if (p0.length) return { answer: waitForRejectedP0(issue, review, p0, moveTo(d, issue, "waiting-owner"), steps) }; // prettier-ignore
  return { standing: route.standing };
}

/** A repairable part: the issue goes to Fix. The review's findings are kept BEFORE the move, so a
 * wait the fix budget forces shows them on the owner's card (#164). A review with readable P0/P1
 * findings (#162, findingsRoute): first the FINDINGS answer, nothing moved; on the next call
 * rejected P0s wait for the owner, else only the open findings go to Fix.
 * @param {Deps} d @param {string} issue @param {ChainResult} res
 * @param {import("../features/tasks/publish-chain.js").ChainFailure} f @param {string} steps @returns {string} */
function backToFix(d, issue, res, f, steps) {
  const review = f.part === "review" ? /** @type {ReviewRecord | undefined} */ (res.ctx.review) : undefined; // prettier-ignore
  const first = review ? judged(d, issue, review, steps) : { standing: null };
  if ("answer" in first) return first.answer;
  const standing = first.standing;
  const lost = review ? keepReview(d, issue, review) : "";
  const r = moveTo(d, issue, "fix");
  if (r.error && review && findOpenFlow(r.list, issue)?.flow?.at === "waiting-owner")
    return budgetStop(issue, review, { ...r, error: r.error }, `${steps}${lost}`);
  if (r.error) return [r.error, r.info, steps].filter(Boolean).join("\n");
  const text = standing?.open.length ? fixText(standing) : `${f.text}.`;
  return `BACK TO FIX: ${f.part} — ${text} Dispatch the fix, then call publish again.\n${steps}`; // prettier-ignore
}

/** The sync hold's answer after the chain started: nothing saved, the parts done stay done.
 * @param {string} text @param {string} steps */
const held = (text, steps) =>
  `${text}\nThe parts done stay done; when the owner has cleared the hold, call publish again.\n${steps}`; // prettier-ignore

/** The answer for a chain that stopped at a part: back to Fix, the pause, the sync hold, or a
 * saved blocked record. @param {Deps} d @param {string} issue @param {string} head
 * @param {ChainResult} res @param {NonNullable<ChainResult["failed"]>} f @param {string} steps */
function stopped(d, issue, head, res, f, steps) {
  if (f.kind === "repair") return backToFix(d, issue, res, f, steps);
  if (f.code === "paused") return `${f.text}\nThe parts done stay done; after the owner's "continue", call publish again.\n${steps}`; // prettier-ignore
  if (f.code === "sync-hold") return held(f.text, steps);
  const code = f.code ?? "blocked";
  const lost = block(d, issue, { head, code, text: f.text, part: f.part });
  return `BLOCKED at ${f.part}: ${f.text}.${lost} ${CALL_AGAIN.has(code) ? CALL_AGAIN_TEXT : STOP_HERE}\n${steps}`; // prettier-ignore
}

/** The chain's result on the board, and the answer. @param {Deps} d @param {string} issue
 * @param {string} head @param {ChainResult} res @param {string} exit @returns {string} */
function settle(d, issue, head, res, exit) {
  const steps = stepLines(res.steps).join("\n");
  // The hold first: under it nothing moves on the board and no blocked record is saved, also
  // when a part failed while the hold appeared.
  const before = res.failed?.code === "paused" ? null : d.readHold(d.projectDir);
  if (before) return held(holdRefusal(before), steps);
  if (res.failed) return stopped(d, issue, head, res, res.failed, steps);
  const r = moveTo(d, issue, exit);
  const after = r.error ? d.readHold(d.projectDir) : null;
  if (after) return held(holdRefusal(after), steps);
  if (r.error) {
    const part = `move to ${DISPLAY_NAMES[exit] ?? exit}`;
    const lost = block(d, issue, { head, code: "exit-refused", text: r.error, part });
    return `BLOCKED at ${part}: ${r.error}.${lost} ${STOP_HERE}\n${steps}`;
  }
  const where = DISPLAY_NAMES[exit] ?? exit;
  return `PUBLISHED: #${issue} is now at ${where}.\n${steps}`;
}

/** The part, run only when the project is neither paused nor under the sync hold at its start;
 * a part already running finishes. @param {Deps} d @param {ChainPart} p @returns {ChainPart} */
function holdFirst(d, p) {
  return {
    ...p,
    run: (ctx) => {
      const pause = d.readPause(d.projectDir);
      if (pause) return { blocked: "paused", text: pauseRefusal("the publish tool", pause.since) };
      const hold = d.readHold(d.projectDir);
      return hold ? { blocked: "sync-hold", text: holdRefusal(hold) } : p.run(ctx);
    },
  };
}

/** The parts that run without the issue's tree: they read the main checkout only. */
const NO_TREE_PARTS = new Set(["deploy-check", "cleanup"]);

/** What a run without the tree needs: the facts, the branch, and a merged pull request (an open
 * one means the tree-needing parts, review and merge, did not all run: nothing to finish here).
 * @param {Deps} d @param {string} issue @param {WaysOfWorking | null} ways
 * @returns {{ no: string } | { f: ReturnType<Deps["readFacts"]>, branch: string }} */
function noTreeFacts(d, issue, ways) {
  let f;
  try {
    f = d.readFacts(issue, d.projectDir);
  } catch (e) {
    return { no: `; its pull request cannot be read: ${why(e)}` };
  }
  const direct = ways?.way === "push-to-main";
  const branch = direct ? (ways?.main ?? "main") : f.pr?.headRefName;
  if (!branch) return { no: `; no pull request names its branch${f.errors.length ? ` (${f.errors.join("; ")})` : ""}` }; // prettier-ignore
  if (!direct && !f.pr?.merged) return { no: `; its pull request #${f.pr?.number} is not merged` };
  return { f, branch };
}

/** The issue's tree is gone (a cleanup ran, then the final move was refused): the parts of its
 * chain that need no tree (deploy check, cleanup) run in the main checkout, with the branch and
 * pull requests the board's Publish check reads; then the final move, as after a full run. The
 * blocked key's head is the pull request's head commit (push-to-main: the commit on main).
 * @param {Deps} d @param {string} issue @param {{ error: string, main?: string }} tree
 * @param {{ ways: WaysOfWorking | null, howFar: HowFar, retry: () => void }} o
 * @returns {Promise<string>} */
async function withoutTree(d, issue, tree, { ways, howFar, retry }) {
  const refuse = (/** @type {string} */ more) => `publish refused: the work of #${issue} cannot be found: ${tree.error}${more}. ${NOTHING_RUN}`; // prettier-ignore
  if (!tree.main) return refuse("");
  const got = noTreeFacts(d, issue, ways);
  if ("no" in got) return refuse(got.no);
  const { f, branch } = got;
  const names = chainFor(ways, howFar).filter((n) => NO_TREE_PARTS.has(n));
  const parts = names.flatMap((n) => (d.parts[n] ? [holdFirst(d, d.parts[n])] : []));
  const ctx = { issue, projectDir: d.projectDir, mainDir: tree.main, worktree: tree.main, branch, pr: f.pr?.number, mainPr: f.promotion?.number, treeHead: f.mainCommit ?? undefined, ways, howFar }; // prettier-ignore
  const head = [f.pr?.headRefOid, f.mainCommit].find(Boolean) ?? "unknown";
  retry();
  return settle(d, issue, head, await runChain(parts, ctx), exitOf(ways, howFar));
}

/** retry: true clears the old refusal before the chain starts, so only the new run's outcome is
 * on the board (a pause between parts must not leave the old one standing).
 * @param {Deps} d @param {string} issue @param {FlowState} state @param {boolean} retry */
function retire(d, issue, state, retry) {
  if (!retry || !state.blocked) return;
  const w = d.writeBlocked(issue, null);
  if (!("error" in w)) d.send({ type: "tasks", tasks: w.list });
}

/** The tool's work for one call. @param {{ issue: string | number, retry?: boolean }} input @param {Deps} d
 * @returns {Promise<string>} */
export async function publish(input, d) {
  const pre = preflight(input.issue, d);
  if (typeof pre === "string") return pre;
  const { issue, state, tree } = pre;
  const same = "error" in tree ? null : unchanged(state, tree.head, input.retry === true);
  if (same) return same;
  let ways, howFar;
  try {
    ways = d.readWays(d.projectDir);
    howFar = d.readHowFar(issue, d.projectDir);
  } catch (e) {
    return `publish refused: the way of working or the How far of #${issue} cannot be read: ${why(e)}. ${NOTHING_RUN}`; // prettier-ignore
  }
  const retry = () => {
    retire(d, issue, state, input.retry === true);
  };
  if ("error" in tree) return withoutTree(d, issue, tree, { ways, howFar, retry });
  const names = chainFor(ways, howFar);
  const parts = names.flatMap((n) => (d.parts[n] ? [d.parts[n]] : []));
  if (!parts.length)
    return `publish refused: How far of #${issue} is "${String(howFar)}", which allows no publish step on this way of working. ${NOTHING_RUN}`; // prettier-ignore
  retry();
  const ctx = { issue, projectDir: d.projectDir, mainDir: tree.main, treeHead: tree.head, worktree: tree.worktree, branch: tree.branch, ways, howFar, review: state.review }; // prettier-ignore
  const res = await runChain(
    parts.map((p) => holdFirst(d, p)),
    ctx,
  );
  // A pass (or the owner's acceptance, or every finding rejected) on the head ends the kept review (#164).
  if (state.review && res.ctx.reviewed) keepReview(d, issue, null);
  const out = settle(d, issue, tree.head, res, exitOf(ways, howFar));
  const rejected = /** @type {{ verdict?: string } | undefined} */ (res.ctx.reviewed)?.verdict === "rejected" ? rejectedNote(state.review) : ""; // prettier-ignore
  return rejected ? `${out}\n${rejected}` : out;
}

/** Build the publish tool (registered by ui-server.js). @param {Send} send @param {PublishDeps} [deps]
 * @param {string} [key] the session's LiveSession.key (#156) */
export function makePublishTool(send, deps = {}, key) {
  const d = withDefaults(send, deps, key);
  return tool(
    "publish",
    PUBLISH_DESCRIPTION,
    {
      issue: z.union([z.number(), z.string()]).describe("The issue at Publish, e.g. 84."),
      retry: z
        .boolean()
        .optional()
        .describe("true only when the owner said to try a blocked issue again."),
    },
    async (input) => ok(await publish(input, d)),
    // Shown to every session, new or resumed, without a tool search (#159).
    { alwaysLoad: true },
  );
}
