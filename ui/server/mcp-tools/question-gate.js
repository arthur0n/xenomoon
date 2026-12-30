// Shared gate for the question tools (mcp__ui__ask, mcp__ui__form, mcp__ui__design): a question is
// refused while its issue is not at an owner stop, or while an open pull request of it has an
// unresolved review comment without both saved verdicts (#165), or while it asks the owner a
// database yes (#269). One place gates, logs, refuses.
import { readTasks } from "../features/tasks/tasks-store.js";
import { readComments } from "../features/tasks/tasks-store.comments.js";
import { inReachOf } from "../features/tasks/tasks-store.reach.js";
import { findOpenFlow, questionGate, questionIssue, stateOf } from "../features/tasks/flow-task.js";
import { DB_ASK_RULE, isDbAskIn } from "../../lib/db-ask.js";
import { parseIssueRef } from "../../lib/issue-ref.js";
import { SETUP_RULE, offersSetupIssue } from "../../lib/setup-files.js";
import { PROJECT_DIR } from "../core/config.js";
import { readBuildOutside } from "../../lib/project-settings.js";
import { defaultRun } from "./publish-parts.io.js";
import { commentsGate } from "./pr-comments.gate.js";
import { toolIssueScope } from "./issue-ctx.js";

/** What the gate reads, injectable for tests.
 * @typedef {{ readTasks?: typeof readTasks, readComments?: typeof readComments,
 *   commentsGate?: typeof commentsGate, projectDir?: string,
 *   run?: import("./publish-parts.io.js").Run }} GateDeps */

const MOVED = "question refused: the board changed during the check; ask again.";

/**
 * Gate a question on its issue. Allowed → `undefined` (the caller goes on as before). Refused →
 * one "question-refused" log line and the tool's error result carrying the gate's message.
 * Order: the effective issue (named, else the sole open one) → questionGate → the review-comments
 * gate (GitHub read) → on a fresh board (it may have moved during the read) the effective issue
 * must be the same one, then questionGate again.
 * @param {{
 *   issue: string | number | undefined,
 *   toolName: "mcp__ui__ask" | "mcp__ui__form" | "mcp__ui__design",
 *   agent: string,
 *   question: string,
 *   log: import("../core/connection.js").LiveSession["log"],
 *   preset?: string,
 *   text?: string,
 *   texts?: string[],
 *   session?: string,
 * }} q `preset`: the preset of a preset ask (a setup preset passes); `text`: every text the owner
 *   sees (db-ask.js ownerText), read for a setup issue (#331); `texts`: each question with its own
 *   choices (db-ask.js questionTexts), checked for a schema-change yes first (#269, #333);
 *   `session`: the asking session's SDK id (#327)
 * @param {GateDeps} [deps]
 * @returns {Promise<{ content: { type: "text", text: string }[], isError: true } | undefined>}
 */
export async function refuseQuestion(q, deps = {}) {
  const tasks = deps.readTasks ?? readTasks;
  const projectDir = deps.projectDir ?? PROJECT_DIR;
  // `main`: the caller's label, stamped by canUseTool; the sub-agent grant hook sets "background".
  // `repos`: a repo key is read as every tool reads it (issue-ctx.js, #265).
  const opts = { preset: q.preset, buildOutside: readBuildOutside(projectDir), main: q.agent === "main", ...toolIssueScope() }; // prettier-ignore
  // A card never offers an issue only for CLAUDE.md, .gitignore or library entries (#331).
  if (offersSetupIssue(`${q.question}\n${q.text ?? ""}`)) return refused(q, { message: `question refused: ${SETUP_RULE} Ask instead whether the change goes into the current issue.`, why: "setup-issue" }); // prettier-ignore
  // A question that names no issue counts only this session's issues and the free ones (#327).
  const board = () => (named(q.issue) ? tasks() : inReachOf(tasks(), q.session));
  const list = board();
  const effective = questionIssue(list, q.issue, opts);
  // A schema-change yes is refused first, at every stop but Direction and Design (#269).
  if (asksDbYes(q, list, effective)) return refused(q, { message: `question refused: ${DB_ASK_RULE}`, why: "db-ask", issue: effective }); // prettier-ignore
  const first = questionGate(list, q.issue, opts);
  if (!first.ok) return refused(q, first);
  if (!effective) return undefined;
  const comments = await (deps.commentsGate ?? commentsGate)({
    issue: effective,
    projectDir,
    run: deps.run ?? defaultRun,
    readComments: deps.readComments ?? readComments,
  });
  if (!comments.ok) return refused(q, { ...comments, why: "pr-comments", issue: effective });
  const fresh = board();
  if (questionIssue(fresh, q.issue, opts) !== effective) return refused(q, { message: MOVED, why: "board-moved", issue: effective }); // prettier-ignore
  const again = questionGate(fresh, q.issue, opts);
  return again.ok ? undefined : refused(q, again);
}

/** Does the question name an issue? @param {string | number | undefined} issue */
export const named = (issue) => issue != null && String(issue).trim() !== "";

/** Where a database yes may still be part of the question: the owner's own decisions on the goal
 * and the Design (#269). */
const DB_YES_STEPS = new Set(["direction", "design"]);

/** Does the question ask the owner a schema-change yes where it is refused (#269)? Read in each
 * question with its own choices (#333). Never for a preset ask, nor for an issue at Direction or Design.
 * @param {{ texts?: string[], preset?: string }} q @param {import("../../lib/types.js").Task[]} list
 * @param {string | undefined} issue the effective issue (questionIssue) @returns {boolean} */
function asksDbYes(q, list, issue) {
  if (q.preset || !isDbAskIn(q.texts)) return false;
  const at = issue ? stateOf(findOpenFlow(list, issue))?.at : undefined;
  return !(at && DB_YES_STEPS.has(at));
}

/** The refusal: its log line and the tool's error result.
 * @param {{ issue: string | number | undefined, toolName: string, agent: string, question: string,
 *   log: import("../core/connection.js").LiveSession["log"] }} q
 * @param {{ message: string, at?: string, why?: string, issue?: string }} gate */
function refused(q, gate) {
  const issue = gate.issue ?? q.issue;
  q.log("auto", {
    type: "question-refused",
    toolName: q.toolName,
    agent: q.agent,
    // A value that is not a number is logged bounded: its first 40 characters, nothing more.
    issue: parseIssueRef(issue)?.key ?? String(issue).slice(0, 40),
    ...(gate.at ? { at: gate.at } : {}),
    ...(gate.why ? { why: gate.why } : {}),
    question: String(q.question ?? "").slice(0, 300),
  });
  return {
    content: [{ type: /** @type {const} */ ("text"), text: gate.message }],
    isError: /** @type {const} */ (true),
  };
}
