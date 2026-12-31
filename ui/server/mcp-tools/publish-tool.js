// The publish tool (#159): runs an issue's Publish chain by code (publish-chain.js over the real
// parts, publish-parts.js) and moves the board itself: the route done → its Publish exit; a part
// a step can repair → Fix (this tool owns that move); a part nothing can repair → a blocked record
// on the flow task, and the same refusal is not run again on the same head commit.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { syncHoldFile } from "../../lib/repo-sync.js";
import { landingPoint, stopRoute } from "../../lib/stop-points.js";
import { readWaysOfWorking } from "../../lib/ways-of-working.js";
import { loadWorkspace, ownerBoardDir } from "../../lib/workspace.js";
import { PROJECT_DIR } from "../core/config.js";
import { sessionNow } from "../core/session-ref.js";
import { SELF_RETRY, SELF_TRIES, blockedKey, faultLine, nextTries, sameRefusal } from "../features/tasks/flow-blocked.js"; // prettier-ignore
import { issueLabel } from "../../lib/issue-ref.js";
import { resolveToolIssue } from "./issue-ctx.js";
import { DISPLAY_NAMES, fromLegacyTitle } from "../features/tasks/flow-machine.js";
import { findOpenFlow } from "../features/tasks/flow-task.js";
import { LEFT_NOTE } from "../features/tasks/flow-task.landing.js";
import { pauseRefusal, readPause } from "../features/tasks/pause.js";
import { gatherPublishFacts, publishStop } from "../features/tasks/publish-check.js";
import { ALREADY_DONE, HALTED_TEXT, chainFor, runChain } from "../features/tasks/publish-chain.js";
import { writeBlocked } from "../features/tasks/tasks-store.blocked.js";
import { writeReview } from "../features/tasks/tasks-store.review.js";
import { applyTaskOp, readTasks } from "../features/tasks/tasks-store.js";
import { heldRefusalFor } from "../features/tasks/tasks-store.session.js";
import { recordProofStart } from "../features/tasks/tasks-store.proof-run.js";
import { proofStartText } from "../features/tasks/proof-run.js";
import { makeParts } from "./publish-parts.js";
import { makeProgress, staged } from "./publish-progress.js";
import { locateIssueTrees, treesOf } from "../cli/issue-tree.js";
import { ADOPT_RETRYABLE } from "./publish-parts.adopt.js";
import { TESTS_NOT_STARTED } from "./publish-parts.tests.js";
import { adoptDefaults, publishAdopted } from "./publish-tool.adopt.js";
import { readIssueHowFar } from "./publish-tool.ctx.js";
import { findingsAnswer, findingsRoute, fixText, rejectedNote, waitForRejectedP0 } from "./publish-tool.findings.js"; // prettier-ignore
import { publishRepos } from "./publish-tool.repos.js";
import { reviewFirst } from "./publish-tool.merged.js";
import { keepReview, moveTo, ownerStop, reviewOfRun } from "./publish-tool.stopped.js";
import { partsStop, resultTurn, runningRefusal, startedText, stopText, teeProgress } from "./publish-tool.runs.js"; // prettier-ignore
import { publishOf, startPublish, stopPublish } from "../core/publish-runs.js";
import { partsAnswer } from "../features/tasks/tasks-store.wait.parts.js";

/** @typedef {(obj: import("../../lib/types.js").OutMsg) => void} Send */
/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../lib/types.js").BlockedRecord} BlockedRecord */
/** @typedef {import("../features/tasks/publish-chain.js").ChainResult} ChainResult */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../cli/how-far.js").HowFar} HowFar */
/** @typedef {import("./publish-progress.js").Progress} Progress */
/** @typedef {import("../../lib/types.js").ReviewRecord} ReviewRecord */
/** @typedef {{ list: Task[], error?: string, info?: string }} OpResult */
/**
 * Everything the tool reads or writes; each has a real default. `flow` makes one board move
 * (default: the tasks store's op "flow", with `publishDeps` for the Publish exit check).
 * `readHold` gives the install's sync hold file that holds the project, or null.
 * @typedef {{ projectDir?: string, readPause?: typeof readPause, readBoard?: () => Task[],
 *   readHold?: (projectDir: string) => string | null,
 *   locate?: (issue: string, projectDir: string) => ReturnType<typeof locateIssueTrees> | import("../cli/issue-tree.js").RepoTree | import("../cli/issue-tree.js").NoTree,
 *   readWays?: typeof readWaysOfWorking,
 *   readHowFar?: typeof readIssueHowFar, parts?: Partial<Record<string, ChainPart>>,
 *   flow?: (op: { op: "flow", issue: string, to: string, note?: string, _parts?: { parts: number, commit: string } }) => OpResult,
 *   publishDeps?: import("../features/tasks/publish-check.js").PublishDeps,
 *   writeBlocked?: typeof writeBlocked, writeReview?: typeof writeReview, now?: () => string,
 *   progress?: (send: Send) => import("./publish-progress.js").Progress,
 *   readFacts?: (issue: string, projectDir: string) => import("../features/tasks/publish-check.js").PublishFacts,
 *   workspace?: (dir: string) => { repos: unknown[] } | null,
 *   readAdopted?: (issue: string, projectDir: string, adopted: readonly number[]) =>ReturnType<typeof import("../features/tasks/tasks-store.wait.adopt.js").adoptedPrs>,
 *   mainOf?: (projectDir: string) => string, adoptRun?: import("./publish-parts.io.js").Run,
 *   signal?: AbortSignal }} PublishDeps */
// `signal` (#345): the one stop of ONE publish: every chain, part, run and wait ends on it. Deps
// that carry one are made per publish (the default parts are built with it).
// `workspace` (#198): the project's workspace manifest (default `loadWorkspace`): 2+ repos, no tree → per repo.
// `readAdopted`, `mainOf`, `adoptRun` (#221, publish-tool.adopt.js): the open pull requests of an
// adopted issue (default adoptedPrs), the main checkout, and the runner of its git / gh calls.

export const PUBLISH_DESCRIPTION =
  "Publish an issue: runs every publish step in order by code (push, pull request, Codex review " +
  "of the pull request, CI wait, merge, deploy check, cleanup, as the project's way of working " +
  "and the issue's How far allow) and moves the issue on the board itself. Call it once when an " +
  "issue is at Publish. It answers STARTED at once and runs in the background; its result comes " +
  "later as its own message. Do other work meanwhile; do not call it again to look. `stop: true` " +
  "ends a running publish. Never type the push, the pull request, the review or the merge yourself. " +
  "`retry: true` only when the owner said to try a blocked issue again. The one exception is a " +
  "refused push: after 'BLOCKED at push (try 1 of 2)' repair the cause and call it again without " +
  "the owner; after 2 failed tries it answers STOPPED with one fault line: tell the owner that " +
  "line; the next call runs the push again.";

/** Refusals that can change by themselves (a wait or a read: time limits, no run yet, cancelled,
 * gh reads, another commit's deploy, the board's exit check, the pause, the sync hold), so they are re-run.
 * The `review-main-*` ones (#189) hang on the develop → main pull request, not on the issue tree's head
 * the refusal is saved against: a new call reads that pull request again. */
export const RETRYABLE = new Set(["pr-head-time-limit", "ci-time-limit", "ci-cancelled", "ci-wait-refused", "deploy-time-limit", "deploy-no-run", "deploy-cancelled", "deploy-gh-error", "deploy-history-incomplete", "deploy-unsettled", "deploy-other-commit", "exit-refused", "paused", "sync-hold", "review-main-head-moving", "review-main-unread", "review-main-fetch-refused", "review-fetch-refused", "review-main-declined", "security-review", TESTS_NOT_STARTED, ...ADOPT_RETRYABLE]); // prettier-ignore
const NOTHING_RUN = "Nothing was run.";
const STOP_HERE =
  "Tell the owner this once, in these words. Do not retry, do not move the issue, do not open a card."; // prettier-ignore
/** The waits the session itself may run again, without the owner's retry (#163, #189), and its
 * words. `security-review` (#255): after a reason is written, or later when Claude could not finish. */
const CALL_AGAIN = new Set(["pr-head-time-limit", "review-main-head-moving", "security-review", "merge-other-commit"]); // prettier-ignore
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

/** Each line of `text` under its step, after `mark`. @param {string | undefined} text @param {string} [mark] */
const under = (text, mark = "") => (text ? text.split("\n").map((l) => `\n  ${mark}${l}`).join("") : ""); // prettier-ignore
/** One short line per step of the run, what a done step did more and its warnings after it.
 * @param {ChainResult["steps"]} steps */
const stepLines = (steps) =>
  steps.length
    ? steps.map((s) => `- ${s.name}: ${s.outcome === "skipped" ? (s.note ?? ALREADY_DONE) : s.outcome + under(s.note)}${under(s.warn, "WARNING: ")}`) // prettier-ignore
    : ["- no step ran"];
/** The warnings of the run as the flow task's note, where the owner reads them (#320); undefined when
 * there are none. @param {ChainResult["steps"]} steps */
const leftNote = (steps) => {
  const left = steps.flatMap((s) => (s.warn ? s.warn.split("\n").map((l) => (s.name === "cleanup" ? l : `${s.name}: ${l}`)) : [])); // prettier-ignore
  return left.length ? `${LEFT_NOTE}${left.join("; ")}` : undefined;
};

/** Where Publish exits when the whole route ran: Waiting for the proof when How far is the
 * route's last point (`live` when the route has it, #201; else the landing point: "Went live",
 * publish.md "Next"); an earlier stop, the landing point of a route with `live` included, is
 * "Not allowed further" → Ready, not published.
 * @param {import("../../lib/ways-of-working.js").WaysOfWorking | null} ways
 * @param {import("../cli/how-far.js").HowFar} howFar */
export function exitOf(ways, howFar) {
  const stop = ways ? publishStop(howFar, ways) : null;
  return stop !== null && stop === stopRoute(ways).at(-1) ? "waiting-proof" : "ready-not-published"; // prettier-ignore
}

/** The exit text's sentence when How far is the landing point of a route with `live` (#201). */
export const NEXT_DEPLOY_TEXT =
  "The change is on main and goes out with the next scheduled deploy.";

/** NEXT_DEPLOY_TEXT with its leading space for that case, else "".
 * @param {import("../../lib/ways-of-working.js").WaysOfWorking | null} ways
 * @param {import("../cli/how-far.js").HowFar} howFar */
function exitNote(ways, howFar) {
  if (!ways || !stopRoute(ways).includes("live")) return "";
  return publishStop(howFar, ways) === landingPoint(ways) ? ` ${NEXT_DEPLOY_TEXT}` : "";
}

/** The Publish exit into Waiting for the proof is the proof's first start (#241): the run is
 * written with this session's key, and the board after that write is the move's list.
 * @param {OpResult} res @param {{ issue: string, to: string }} op @param {string | undefined} key
 * @param {string} now @param {typeof recordProofStart} [record] @returns {OpResult} */
export function withProofStart(res, op, key, now, record = recordProofStart) {
  if (res.error || op.to !== "waiting-proof") return res;
  if (findOpenFlow(res.list, op.issue)?.flow?.at !== "waiting-proof") return res;
  const w = record(op.issue, key, now);
  return "error" in w ? res : { ...res, list: w.list };
}

/** The real dependencies, with `deps` over them. @param {Send} send @param {PublishDeps} deps
 * @param {import("../core/session-ref.js").SessionRef} [ref] the session's SDK id or its reader
 *   (#156, #327): the origin of the flow moves */
function withDefaults(send, deps, ref) {
  const now = deps.now ?? (() => new Date().toISOString());
  const key = () => sessionNow(ref); // read at each call: a new session gets its id later
  const projectDir = deps.projectDir ?? PROJECT_DIR;
  const pauseOf = deps.readPause ?? readPause;
  const readBoard = deps.readBoard ?? readTasks;
  /** The check before a push or merge goes out (#345): the pause and the board, read again there. */
  const out = {
    paused: () => {
      const p = pauseOf(projectDir);
      return p ? pauseRefusal("the publish tool", p.since) : null;
    },
    atPublish: (/** @type {{ issue: string | number }} */ c) => findOpenFlow(readBoard(), String(c.issue))?.flow?.at === "publish", // prettier-ignore
    partsAnswer: (/** @type {{ issue: string | number }} */ c, /** @type {string} */ commit) => partsAnswer(readBoard(), String(c.issue), commit), // prettier-ignore
  };
  return {
    projectDir,
    readPause: pauseOf,
    readHold: deps.readHold ?? readHold,
    readBoard,
    locate: deps.locate ?? locateIssueTrees,
    readWays: deps.readWays ?? readWaysOfWorking,
    readHowFar: deps.readHowFar ?? readIssueHowFar,
    parts: deps.parts ?? makeParts({ send, signal: deps.signal, out }),
    signal: deps.signal,
    flow:
      deps.flow ??
      ((/** @type {{ op: "flow", issue: string, to: string }} */ op) =>
        withProofStart(applyTaskOp({ ...op, _by: "publish" }, now(), { session: key() }, deps.publishDeps), op, key(), now())), // prettier-ignore
    writeBlocked: deps.writeBlocked ?? writeBlocked,
    writeReview: deps.writeReview ?? writeReview,
    readFacts:
      deps.readFacts ??
      ((/** @type {string} */ issue, /** @type {string} */ dir) => gatherPublishFacts(issue, dir, deps.publishDeps)), // prettier-ignore
    progress: deps.progress ?? ((/** @type {Send} */ s) => makeProgress({ send: s })),
    workspace: deps.workspace,
    ...adoptDefaults(deps),
    now,
    send,
    session: key,
  };
}
/** @typedef {ReturnType<typeof withDefaults>} Deps */

/** Why nothing may run, or the issue's flow state. Pure reads, nothing written.
 * @param {string | number | undefined} raw @param {Deps} d
 * @returns {string | { issue: string, state: FlowState }} */
function preflight(raw, d) {
  const board = d.readBoard();
  const r = resolveToolIssue(raw, board);
  if (!r.ok && r.reason === "not-an-issue") return `publish refused: issue must be an issue number, e.g. issue:84. ${NOTHING_RUN}`; // prettier-ignore
  const pause = d.readPause(d.projectDir);
  if (pause) return pauseRefusal("the publish tool", pause.since);
  const hold = d.readHold(d.projectDir);
  if (hold) return `${holdRefusal(hold)} ${NOTHING_RUN}`;
  if (!r.ok) return `publish refused: ${r.error} ${NOTHING_RUN}`;
  const issue = r.key;
  const open = r.task;
  const state = open && (open.flow ?? fromLegacyTitle(open.title));
  if (!state) return `publish refused: ${issueLabel(issue)} has no open flow task. ${NOTHING_RUN}`;
  // One publish per issue, from any chat (#345): said before whose issue it is.
  const running = publishOf(issue);
  if (running) return runningRefusal(issue, running, d.session() ?? null);
  // Another live session's issue: nothing runs (#271).
  const held = heldRefusalFor(board, issue, d.session(), "publish");
  if (held) return `${held} ${NOTHING_RUN}`;
  if (state.at !== "publish")
    return `publish refused: ${issueLabel(issue)} is at ${DISPLAY_NAMES[state.at] ?? state.at}, not at Publish. ${NOTHING_RUN}`; // prettier-ignore
  return { issue, state };
}

/** "Nothing changed": the recorded refusal stands on this head of `repo` (#198; absent: the
 * project's one repo) and the owner did not say retry. A self-retry refusal (SELF_RETRY, #177)
 * never stands: the agent's next call runs it again.
 * @param {FlowState} state @param {string} head @param {boolean} retry @param {string} [repo]
 * @returns {string | null} */
export function unchanged(state, head, retry, repo) {
  const b = state.blocked;
  if (!b || retry || b.repo !== repo || RETRYABLE.has(b.code) || SELF_RETRY.has(b.code)) return null; // prettier-ignore
  if (!sameRefusal(state, blockedKey({ head, code: b.code, repo }))) return null;
  return `Nothing changed since the last refusal (${b.part}): ${b.text}\n${NOTHING_RUN} ${STOP_HERE}`; // prettier-ignore
}

/** Save the refusal on the flow task and broadcast the board; a self-retry refusal carries its
 * try number after `prior`, the record still standing (#177), when it is of the same repo (#198).
 * @param {Deps} d @param {string} issue
 * @param {{ head: string, code: string, text: string, part: string, repo?: string }} r
 * @param {BlockedRecord | undefined} prior @returns {{ lost: string, tries: number }} */
function block(d, issue, r, prior) {
  const tries = nextTries(prior, r.code, r.repo);
  const record = { key: blockedKey(r), code: r.code, text: r.text, part: r.part, at: d.now(), ...(SELF_RETRY.has(r.code) ? { tries } : {}), ...(r.repo ? { repo: r.repo } : {}) }; // prettier-ignore
  const w = d.writeBlocked(issue, record);
  if ("error" in w) return { lost: ` (the refusal could not be saved: ${w.error})`, tries };
  d.send({ type: "tasks", tasks: w.list });
  return { lost: "", tries };
}

/** Drop the blocked record and broadcast the board. @param {Deps} d @param {string} issue */
function clearBlocked(d, issue) {
  const w = d.writeBlocked(issue, null);
  if (!("error" in w)) d.send({ type: "tasks", tasks: w.list });
}

/** A push part that ran fine, or found the push already done, clears an old push record (#177) of
 * its own repo (#198: another repo's refusal and tries stand), so a later part's stop neither keeps
 * it nor counts on from it. Gives the record still standing.
 * @param {Deps} d @param {string} issue @param {BlockedRecord | undefined} prior @param {ChainResult} res
 * @param {string} [repo] */
function pushSettled(d, issue, prior, res, repo) {
  if (prior?.part !== "push" || prior.repo !== repo) return prior;
  if (!res.steps.some((s) => s.name === "push" && s.outcome !== "failed")) return prior;
  // Only the record this call saw: another call may have saved its own refusal meanwhile.
  const now = findOpenFlow(d.readBoard(), issue)?.flow?.blocked;
  if (now?.key === prior.key && now.at === prior.at) clearBlocked(d, issue);
  return undefined;
}

/** The answer when the review's move to Fix was refused for the fix budget and the issue now waits
 * for the owner (#164): what the review found, and that the owner's card holds the findings.
 * @param {string} issue @param {ReviewRecord} review @param {OpResult & { error: string }} r
 * @param {string} steps @returns {string} */
function budgetStop(issue, review, r, steps) {
  const { p0, p1 } = review.counts;
  const said = `STOPPED: the review found P0 ${p0} · P1 ${p1} on commit ${review.head.slice(0, 12)}. The fix budget of ${issueLabel(issue)} is used, so it did not go back to Fix; it waits for the owner. The owner's card is open with the findings and two answers: "Merge as it is" or "One more fix round". Stop here: do not retry, do not move the issue; the owner's answer comes back to you.`; // prettier-ignore
  return [said, `(${r.error})`, r.info, steps].filter(Boolean).join("\n");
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
  const review = f.part === "review" ? reviewOfRun(res) : undefined;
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

/** The stop's answer (#345), or null: nothing saved, the issue stays at Publish; also for a failure
 * outside the chain the stop caused (an adopted pull request's fetch or temporary folder).
 * @param {Deps} d @param {NonNullable<ChainResult["failed"]>} f @param {string} steps */
function haltedAnswer(d, f, steps) {
  if (f.kind === "halted") return `${f.text}\n${steps}`;
  return d.signal?.aborted ? `${HALTED_TEXT}\n${f.part}: ${f.text}\n${steps}` : null;
}

/** The answer for a chain that stopped at a part: the owner's card of a develop → main review
 * (#189, ownerStop), back to Fix, the pause, the sync hold, or a saved blocked record.
 * @param {Deps} d @param {string} issue @param {string} head
 * @param {ChainResult} res @param {NonNullable<ChainResult["failed"]>} f @param {string} steps
 * @param {BlockedRecord | undefined} prior the record still standing before this stop */
function stopped(d, issue, head, res, f, steps, prior) {
  const owner = f.kind === "stopped" ? ownerStop(d, issue, res, steps) : null;
  if (owner) return owner;
  const stop = haltedAnswer(d, f, steps);
  if (stop) return stop;
  const parts = partsStop(d, issue, f, steps); // the parts card (#345)
  if (parts) return parts;
  if (f.kind === "repair") return backToFix(d, issue, res, f, steps);
  if (f.code === "paused") return `${f.text}\nThe parts done stay done; after the owner's "continue", call publish again.\n${steps}`; // prettier-ignore
  if (f.code === "sync-hold") return held(f.text, steps);
  const code = f.code ?? "blocked";
  const repo = /** @type {string | undefined} */ (res.ctx.child);
  const { lost, tries } = block(d, issue, { head, code, text: f.text, part: f.part, ...(repo ? { repo } : {}) }, prior); // prettier-ignore
  if (SELF_RETRY.has(code) && tries < SELF_TRIES)
    return `BLOCKED at ${f.part} (try ${tries} of ${SELF_TRIES}): ${f.text}.${lost} Repair the cause it names, then call publish again; the owner's retry is not needed.\n${steps}`; // prettier-ignore
  if (SELF_RETRY.has(code))
    return `STOPPED at ${f.part} after ${tries} failed tries: ${faultLine(f.text)}.${lost} Tell the owner this one line. The next publish call runs the push again.\n${steps}`; // prettier-ignore
  return `BLOCKED at ${f.part}: ${f.text}.${lost} ${CALL_AGAIN.has(code) ? CALL_AGAIN_TEXT : STOP_HERE}\n${steps}`; // prettier-ignore
}

/** The chain's result on the board, and the answer. @param {Deps} d @param {string} issue
 * @param {string} head @param {ChainResult} res @param {string} exit
 * @param {BlockedRecord | undefined} prior the record still standing after the run
 * @param {string} [note] said after the exit (exitNote) @param {string} [repo] whose head (#198)
 * @returns {string} */
export function settle(d, issue, head, res, exit, prior, note = "", repo) {
  const steps = stepLines(res.steps).join("\n");
  // The hold first: under it nothing moves on the board and no blocked record is saved, also
  // when a part failed while the hold appeared.
  const before = res.failed?.code === "paused" ? null : d.readHold(d.projectDir);
  if (before) return held(holdRefusal(before), steps);
  if (res.failed) return stopped(d, issue, head, res, res.failed, steps, prior);
  const r = moveTo(d, issue, exit, leftNote(res.steps));
  const after = r.error ? d.readHold(d.projectDir) : null;
  if (after) return held(holdRefusal(after), steps);
  if (r.error) {
    const part = `move to ${DISPLAY_NAMES[exit] ?? exit}`;
    const { lost } = block(d, issue, { head, code: "exit-refused", text: r.error, part, ...(repo ? { repo } : {}) }, prior); // prettier-ignore
    return `BLOCKED at ${part}: ${r.error}.${lost} ${STOP_HERE}\n${steps}`;
  }
  const where = DISPLAY_NAMES[exit] ?? exit;
  return `PUBLISHED: ${issueLabel(issue)} is now at ${where}.${note}\n${steps}${proofStartLine(r.list, issue, exit)}`; // prettier-ignore
}

/** The answer's last lines (#241): the words that start the proof, only when the issue really
 * reached Waiting for the proof on the board after the move; "" otherwise.
 * @param {Task[] | undefined} list @param {string} issue @param {string} exit @returns {string} */
function proofStartLine(list, issue, exit) {
  const landed = findOpenFlow(list ?? [], issue)?.flow;
  return exit === "waiting-proof" && landed?.at === exit ? `\n${proofStartText(landed)}` : "";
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

/** The no-tree parts the way and How far allow, each run only outside the pause and the hold.
 * @param {Deps} d @param {WaysOfWorking | null} ways @param {HowFar} howFar @returns {ChainPart[]} */
function bareParts(d, ways, howFar) {
  const names = chainFor(ways, howFar).filter((n) => NO_TREE_PARTS.has(n));
  return names.flatMap((n) => (d.parts[n] ? [holdFirst(d, staged(d.parts[n]))] : []));
}

/** A run with no tree (#348): the review of the merged pull request first (reviewFirst, unless one
 * passed on its commit), then the no-tree `parts`; a review that did not pass ends the run there.
 * @param {Deps} d @param {ChainPart[]} parts @param {import("./publish-parts.io.js").PublishCtx} ctx
 * @returns {Promise<ChainResult>} */
async function bareRun(d, parts, ctx) {
  const first = await reviewFirst(d, (p) => holdFirst(d, staged(p)), ctx, chainFor(ctx.ways, /** @type {HowFar} */ (ctx.howFar))); // prettier-ignore
  if (first?.failed) return first;
  const res = await runChain(parts, { ...ctx, ...first?.ctx }, d.signal);
  return first ? { ...res, steps: [...first.steps, ...res.steps] } : res;
}

/** True at a workspace of 2+ repos (#198); a manifest that cannot be read is not one here (the
 * locator already said why). @param {Deps} d */
function manyRepos(d) {
  try {
    return ((d.workspace ?? loadWorkspace)(d.projectDir)?.repos.length ?? 0) > 1;
  } catch {
    return false;
  }
}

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
 * blocked key's head is the pull request's head commit (push-to-main: the commit on main); the
 * same refusal on it with nothing changed is not run again, as with the tree (#190).
 * @param {Deps} d @param {string} issue @param {import("../cli/issue-tree.js").NoTree} tree
 * @param {{ ways: WaysOfWorking | null, howFar: HowFar, retry: () => void, state: FlowState, again: boolean, progress?: Progress }} o
 * @returns {Promise<string>} */
async function withoutTree(d, issue, tree, { ways, howFar, retry, state, again, progress }) {
  const refuse = (/** @type {string} */ more) => `publish refused: the work of ${issueLabel(issue)} cannot be found: ${tree.error}${more}. ${NOTHING_RUN}`; // prettier-ignore
  // #283: a refusal of the locator (home not known, two worktrees) stops here: nothing runs, no cleanup.
  if (tree.stop) return refuse("");
  // #198: at 2+ repos the repos with no tree any more run their no-tree parts (publish-tool.repos.js).
  if (!tree.main && manyRepos(d)) return publishRepos([], { issue, state, again, howFar, progress }, d, kitOf(retry), tree.error); // prettier-ignore
  if (!tree.main) return refuse("");
  const got = noTreeFacts(d, issue, ways);
  if ("no" in got) return refuse(got.no);
  const { f, branch } = got;
  const parts = bareParts(d, ways, howFar);
  const ctx = { issue, projectDir: d.projectDir, mainDir: tree.main, worktree: tree.main, branch, pr: f.pr?.number, head: f.pr?.headRefOid ? f.pr.headRefOid.toLowerCase() : undefined, mainPr: f.promotion?.number, treeHead: f.mainCommit ?? undefined, ways, howFar, review: state.review, progress }; // prettier-ignore
  const head = [f.pr?.headRefOid, f.mainCommit].find(Boolean) ?? "unknown";
  const same = unchanged(state, head, again);
  if (same) return same;
  retry();
  const [res, exit, note] = await landed(d, await bareRun(d, parts, ctx), ways, howFar);
  return settle(d, issue, head, res, exit, again ? undefined : state.blocked, note);
}

/** The run's exit, with the issue's deploy verdict when How far is the landing point of a route
 * with `live` (exitNote set) and the run went through (#201): asked through the `deploy-landed`
 * part (publish-parts.js; no deploy started, nothing waited on). Deployed → Waiting for the
 * proof; a failed deploy of the issue's landing commit → back to Fix (a repair); a failed deploy
 * of another commit → Ready, not published, saying it; not deployed yet or a gh error → Ready,
 * not published with NEXT_DEPLOY_TEXT, as without the verdict. No `deploy-landed` part: no verdict.
 * @param {Deps} d @param {ChainResult} res @param {WaysOfWorking | null} ways @param {HowFar} howFar
 * @returns {Promise<[ChainResult, string, string]>} */
export async function landed(d, res, ways, howFar) {
  const exit = exitOf(ways, howFar);
  const note = exitNote(ways, howFar);
  const p = d.parts["deploy-landed"];
  if (!note || res.failed || !p) return [res, exit, note];
  const r = await staged(p).run(res.ctx);
  const step = (/** @type {ChainResult["steps"][number]} */ s) => ({ ...res, steps: [...res.steps, s] }); // prettier-ignore
  if ("ok" in r) return [step({ name: p.name, outcome: "done" }), "waiting-proof", ""];
  if ("repair" in r) return [{ ...step({ name: p.name, outcome: "failed" }), ok: false, failed: { part: p.name, kind: "repair", code: null, text: r.text } }, exit, note]; // prettier-ignore
  const said = "blocked" in r && r.blocked === "deploy-other-commit" ? ` ${r.text}.` : "";
  return [step({ name: p.name, outcome: "skipped", note: r.text }), exit, `${said}${note}`];
}

/** retry: true clears the old refusal before the chain starts, so only the new run's outcome is
 * on the board (a pause between parts must not leave the old one standing).
 * @param {Deps} d @param {string} issue @param {FlowState} state @param {boolean} retry */
function retire(d, issue, state, retry) {
  if (retry && state.blocked) clearBlocked(d, issue);
}

/** The tool's work for one call; each part that runs names its stage to `progress` (#200).
 * @param {{ issue: string | number, retry?: boolean }} input @param {Deps} d
 * @param {Progress} [progress] @returns {Promise<string>} */
export async function publish(input, d, progress) {
  const pre = preflight(input.issue, d);
  if (typeof pre === "string") return pre;
  return publishFrom(pre, input, d, progress);
}

/** The work after the preflight. @param {{ issue: string, state: FlowState }} pre
 * @param {{ retry?: boolean }} input @param {Deps} d @param {Progress} [progress] @returns {Promise<string>} */
function publishFrom(pre, input, d, progress) {
  const { issue, state } = pre;
  const again = input.retry === true;
  // An adopted issue (#221): its open pull requests, read before any work-folder lookup.
  const adopted = state.adopted;
  if (Array.isArray(adopted)) return publishAdopted(d, { issue, state, adopted, again, progress }, adoptKitOf(again, issue, state, d)); // prettier-ignore
  return publishWork(issue, state, again, d, progress);
}

/** The publish of the issue's own work: its tree (or trees, #198) looked up, then the chain.
 * @param {string} issue @param {FlowState} state @param {boolean} again @param {Deps} d
 * @param {Progress} [progress] @returns {Promise<string>} */
async function publishWork(issue, state, again, d, progress) {
  const trees = treesOf(d.locate(issue, d.projectDir));
  const tree = "error" in trees ? trees : trees[0];
  const one = "error" in trees || !trees.some((t) => t.repo);
  const same = one && tree && !("error" in tree) ? unchanged(state, tree.head, again) : null;
  if (same) return same;
  let ways, howFar;
  try {
    ways = d.readWays(d.projectDir);
    howFar = d.readHowFar(issue, d.projectDir);
  } catch (e) {
    return `publish refused: the way of working or the How far of ${issueLabel(issue)} cannot be read: ${why(e)}. ${NOTHING_RUN}`; // prettier-ignore
  }
  const retry = () => {
    retire(d, issue, state, again);
  };
  if ("error" in trees) return withoutTree(d, issue, trees, { ways, howFar, retry, state, again, progress }); // prettier-ignore
  const o = { issue, state, again, howFar, progress };
  if (!one) return publishRepos(trees, o, d, kitOf(retry));
  const t = /** @type {import("../cli/issue-tree.js").RepoTree} */ (tree);
  const parts = partsOf(d, issue, ways, howFar);
  if (typeof parts === "string") return parts;
  retry();
  const r = await runTree(d, o, t, parts, ways, again ? undefined : state.blocked);
  const out = settle(d, issue, t.head, r.end, r.exit, r.prior, r.note);
  return r.rejected ? `${out}\n${r.rejected}` : out;
}

/** What publish-tool.repos.js runs with (#198). @param {() => void} retry */
const kitOf = (retry) => ({ unchanged, partsOf, retry, runTree, settle, bareParts, bareRun, landed }); // prettier-ignore

/** What publish-tool.adopt.js runs with (#221). @param {boolean} again @param {string} issue
 * @param {FlowState} state @param {Deps} d */
const adoptKitOf = (again, issue, state, d) => ({
  unchanged,
  retry: () => {
    retire(d, issue, state, again);
  },
  guard: (/** @type {Deps} */ dd, /** @type {ChainPart} */ p) => holdFirst(dd, staged(p)),
  settle,
  landed,
});

/** The parts of the chain the way and How far allow, or the refusal when they allow none.
 * @param {Deps} d @param {string} issue @param {WaysOfWorking | null} ways @param {HowFar} howFar
 * @returns {ChainPart[] | string} */
function partsOf(d, issue, ways, howFar) {
  const parts = chainFor(ways, howFar).flatMap((n) => (d.parts[n] ? [d.parts[n]] : []));
  if (parts.length) return parts;
  return `publish refused: How far of ${issueLabel(issue)} is "${String(howFar)}", which allows no publish step on this way of working. ${NOTHING_RUN}`; // prettier-ignore
}

/** One tree's chain (#198: `tree.repo` names the workspace child, carried as `ctx.child`): the run,
 * the kept review of its own repo ended on a pass, its own push record settled, its exit.
 * @param {Deps} d @param {{ issue: string, state: FlowState, howFar: HowFar, progress?: Progress }} o
 * @param {import("../cli/issue-tree.js").RepoTree} tree @param {ChainPart[]} parts
 * @param {WaysOfWorking | null} ways @param {BlockedRecord | undefined} prior the record standing
 * @returns {Promise<{ end: ChainResult, exit: string, note: string, prior: BlockedRecord | undefined, rejected: string }>} */
async function runTree(d, o, tree, parts, ways, prior) {
  const { issue, state, howFar, progress } = o;
  const child = tree.repo ? { child: tree.repo } : {};
  const ctx = { issue, projectDir: d.projectDir, mainDir: tree.main, treeHead: tree.head, worktree: tree.worktree, branch: tree.branch, ...child, ways, howFar, review: state.review, progress }; // prettier-ignore
  const res = await runChain(
    parts.map((p) => holdFirst(d, staged(p))),
    ctx,
    d.signal,
  );
  // A pass (or the owner's acceptance, or every finding rejected) on the head ends the kept review (#164).
  const own = state.review?.repo === tree.repo;
  if (state.review && own && res.ctx.reviewed) keepReview(d, issue, null);
  const after = pushSettled(d, issue, prior, res, tree.repo);
  const [end, exit, note] = await landed(d, res, ways, howFar);
  const rejected = own && /** @type {{ verdict?: string } | undefined} */ (res.ctx.reviewed)?.verdict === "rejected" ? rejectedNote(state.review) : ""; // prettier-ignore
  return { end, exit, note, prior: after, rejected };
}

/**
 * One call in the background (#345): a refusal at once; else the issue goes on the list of running
 * publishes before any await, and the run goes on under its stop signal (`rerun` makes the deps of
 * that run, its parts with the signal). Its end (a crash too) takes it off the list, then its
 * result reaches the chat through `push`. Returns the call's answer and the run's end.
 * @param {{ issue: string | number, retry?: boolean }} input @param {Deps} d
 * @param {(signal: AbortSignal) => Deps} rerun @param {import("./publish-tool.runs.js").Push} [push]
 * @returns {{ answer: string, ended: Promise<void> }} */
export function startInBackground(input, d, rerun, push) {
  const pre = preflight(input.issue, d);
  if (typeof pre === "string") return { answer: pre, ended: Promise.resolve() };
  const h = startPublish(pre.issue, d.session() ?? "");
  if ("running" in h) return { answer: runningRefusal(pre.issue, h.running, d.session() ?? null), ended: Promise.resolve() }; // prettier-ignore
  const run = rerun(h.signal);
  const progress = teeProgress(run.progress(run.send), h);
  const ended = (async () => {
    /** @type {string} */ let text;
    try {
      text = await publishFrom(pre, input, run, progress);
    } catch (e) {
      text = `publish of ${issueLabel(pre.issue)} failed: ${why(e)}. What ran is in the steps; nothing more runs. Tell the owner this line.`; // prettier-ignore
    } finally {
      progress.done();
      h.end();
    }
    try {
      push?.(resultTurn(pre.issue, text));
    } catch {
      /* the chat is gone: nothing to deliver to */
    }
  })();
  return { answer: startedText(pre.issue), ended };
}

/** `stop: true`: the issue's running publish stops (#345). @param {string | number | undefined} raw
 * @param {Deps} d */
function stopCall(raw, d) {
  const r = resolveToolIssue(raw, d.readBoard());
  if (!r.ok) return `publish stop refused: ${r.reason === "not-an-issue" ? "issue must be an issue number, e.g. issue:84" : r.error}. Nothing was stopped.`; // prettier-ignore
  const issue = r["key"];
  return stopText(issue, stopPublish(issue));
}

/** Build the publish tool (registered by ui-server.js). @param {Send} send @param {PublishDeps} [deps]
 * @param {import("../core/session-ref.js").SessionRef} [key] the session's SDK id or its reader (#156, #327)
 * @param {import("./publish-tool.runs.js").Push} [push] the session's inbox: how the result comes back (#345) */
export function makePublishTool(send, deps = {}, key, push) {
  const d = withDefaults(send, deps, key);
  const rerun = (/** @type {AbortSignal} */ signal) => withDefaults(send, { ...deps, signal }, key);
  return tool(
    "publish",
    PUBLISH_DESCRIPTION,
    {
      issue: z.union([z.number(), z.string()]).describe("The issue at Publish, e.g. 84."),
      retry: z
        .boolean()
        .optional()
        .describe("true only when the owner said to try a blocked issue again."),
      stop: z.boolean().optional().describe("true to stop the issue's running publish."),
    },
    // The answer at once; the result later as its own message (#345). One live line per run (#200).
    (input) => Promise.resolve(ok(input.stop === true ? stopCall(input.issue, d) : startInBackground(input, d, rerun, push).answer)), // prettier-ignore
    // Shown to every session, new or resumed, without a tool search (#159).
    { alwaysLoad: true },
  );
}
