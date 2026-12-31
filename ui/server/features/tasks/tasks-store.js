// Persistent task store — the orchestrator's working to-do list, kept in a
// local JSON file next to the project project so it survives across sessions
// (resume). Pure disk module: no per-connection state, re-read/written on each
// mutation. The MCP `tasks` tool (task-tool.js) and the user's `task_update`
// messages (session.js) both funnel through applyOp.
import { existsSync, renameSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { writeAtomic } from "../../../lib/install-config.js";
import { projectTasksFile } from "../../../lib/project-paths.js";
import { boardFiles, readProjectBoard, readProjectBoardChecked } from "../../../lib/board-read.js";
import { PROJECT_DIR } from "../../core/config.js";
import { DONE, fromLegacyTitle, title as flowTitle } from "./flow-machine.js";
import {
  OWNERS,
  STATUSES,
  findOpenFlow,
  flowIssueOf,
  flowLine,
  isCallersTask,
  isOpenFlow,
  issueKeyOf,
  makeTask,
  markObjective,
  openObjective,
  releaseWaitersOf,
  setFlow,
} from "./flow-task.js";
import { issueStop, objectiveLines } from "./flow-objective.js";
import { savedAtContract, savedOnRelease } from "./tasks-store.howfar.js";
import { keepMarkedOut } from "./more-work.js";
import { gatherPublishFacts, publishVerdict } from "./publish-check.js";
import { adoptedVerdict } from "./publish-check.adopted.js";
import { unlandedCount, useFlowWriter } from "../library/land.js";
import { changeDirFor, repoChangeFolders } from "../library/change-folder.js";
import { sliceOp } from "./tasks-store.slice.js";
import { fileQuestion, openQuestionIn, presetGuard } from "./tasks-store.question.js";
export { normalizeQ } from "./tasks-store.question.js";
import { ownerAnswer } from "./tasks-store.answer.js";
import {
  dbWaitRefusal,
  heldWaitCards,
  openFlowOf,
  pickBase,
  repairWaits,
  waitCardGuard,
  waitHold,
  withWaitCard,
} from "./tasks-store.wait.js";
export { openWaitCard } from "./tasks-store.wait.js";
import { adoptWrite } from "./tasks-store.wait.adopt.js";
import { acceptRefusal } from "./tasks-store.wait.accept.js";
import { cardAsks } from "./tasks-store.asks.js";
import { readBuildOutside, readGithubSettings } from "../../../lib/project-settings.js";
import { currentOutsideCheck, heldMissingAtRef, recordsMissingAtRef } from "./tasks-store.outside.js"; // prettier-ignore
import { recheckSyncHold } from "../../../lib/repo-sync.js";
import { readPause } from "./pause.js";
import { closedEarly, earlyClose } from "./tasks-store.early.js";
import { recordRefusal } from "./tasks-store.cause.js";
import { doneExit, doneLine, flowMoveHold, reopenPlacement, withReopenNote } from "./tasks-store.reopen.js"; // prettier-ignore
import { assertIdentityCurrent } from "../../core/gh-token.js";
import { callerGoal, goalRefusal, heldRefusalFor, putGoal } from "./tasks-store.session.js";
export { heldRefusalFor };
import { isAsyncTodo } from "../../../lib/async-todo.js";
import { issueArg, issueLabel } from "../../../lib/issue-ref.js";
import { ownListRepoNames } from "../../../lib/github-context.js";
import { projectIssueCtx, resolvedFlowOp, tagIssue } from "./tasks-store.issue.js";
import { renamedMove } from "./tasks-store.rename.js";
import { boardWritten, heldWrite, stagedBoard } from "./tasks-store.stage.js";
import { restartOp } from "./tasks-store.remove.js";
import { nextIssueRefusal } from "./next-issue.js";
import { addTasks } from "./tasks-store.add.js";
import { leftAlone, prunable, reachable, reachRefusal, withPin } from "./tasks-store.reach.js";

// A land records what it wrote on the flow through this file's one flow writer (#76).
useFlowWriter(writeFlowRecord);

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").ObjectiveTag} ObjectiveTag */
/** @typedef {import("../../../lib/types.js").TaskOption} TaskOption */
/** @typedef {import("../../../lib/types.js").QuestionPreset} QuestionPreset */

/** The board the owner answers on: the workspace root's when PROJECT_DIR is a workspace child
 * (`ownerBoardDir`, the resolver the contract read and the edit gates share), else the project's.
 * @returns {string} */
const tasksPath = () => boardFiles(PROJECT_DIR).owner;
/** The project's own `.xenomoon` (handoffs live there, whatever board the owner answers on).
 * @returns {string} */
const tasksDir = () => path.dirname(projectTasksFile(PROJECT_DIR));
/** A child-bound session's board from before the owner board moved to the workspace root, or
 * null when it is the owner board itself. Read with the owner board until the first write
 * moves it aside, so none of its tasks is orphaned. @returns {string | null} */
const legacyPath = () => boardFiles(PROJECT_DIR).legacy;

/** Wipe `.xenomoon/handoffs/` — the transient builder→orchestrator report files. Called
 * once at server boot: by the time we restart, every prior-session handoff has been
 * consumed (summarized + relayed), so a blanket delete is safe and deterministic with no
 * manifest. The dir is recreated lazily on the next builder's Write. `force` no-ops when
 * the dir is absent. */
export function reapHandoffs() {
  rmSync(path.join(tasksDir(), "handoffs"), { recursive: true, force: true });
}

/** Read the persisted list: the owner board, plus the tasks of a legacy child board whose ids
 * it lacks (see `legacyPath`). A staged board (tasks-store.stage.js, #283) is read instead.
 * @returns {Task[]} */
export function readTasks() {
  return stagedBoard() ?? readProjectBoard(PROJECT_DIR);
}

/** readTasks that tells an unreadable board apart from an empty one (#192): `{ ok: false }` when
 * the owner board or the legacy board is there but cannot be read, or holds an entry that is not an
 * object; an absent file is empty.
 * @returns {{ ok: true, tasks: Task[] } | { ok: false }} */
export function readTasksChecked() {
  return readProjectBoardChecked(PROJECT_DIR);
}

/** Write the owner board in one rename (writeAtomic: a reader sees the old or the new board, never
 * a torn one, #192); a legacy child board, now merged into it, is renamed aside
 * (`tasks.json.merged`, kept on disk, never read again). Throws when the write fails. While a
 * board is staged (#283) it is kept in memory instead. @param {Task[]} list */
export function writeTasks(list) {
  if (heldWrite(list)) return;
  mkdirSync(path.dirname(tasksPath()), { recursive: true });
  const written = writeAtomic(tasksPath(), JSON.stringify(list, null, 2) + "\n");
  if ("error" in written) throw new Error(written.error);
  const legacy = legacyPath();
  if (legacy && existsSync(legacy)) renameSync(legacy, `${legacy}.merged`);
  boardWritten(list);
}

/** The bound project's flow rules, read at each op so a changed settings file applies without
 * a restart: `noAgentPush` from its `github` block (no block → off). A broken settings file or
 * block refuses the op (`error`), never reads as off.
 * @param {string} op @returns {{ rules: import("./flow-task.js").ProjectRules } | { error: string }} */
function projectRules(op) {
  try {
    const github = readGithubSettings(PROJECT_DIR);
    assertIdentityCurrent(github); // a token of a user the settings no longer name (#140)
    return {
      rules: { noAgentPush: github?.noAgentPush === true, buildOutside: readBuildOutside(PROJECT_DIR) }, // prettier-ignore
    };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return { error: `op "${op}" refused: the project settings cannot be read: ${why}` };
  }
}

/** The rules of the moves of `issue`: the project's (projectRules) and the issue's How far stop
 * (#151; none → null, the rules of today). @param {Task[]} list @param {string | number | undefined} issue
 * @param {string} op @returns {{ rules: import("./flow-task.js").ProjectRules } | { error: string }} */
function issueRules(list, issue, op) {
  const read = projectRules(op);
  if ("error" in read) return read;
  return { rules: { ...read.rules, stop: issueStop(list, issueKeyOf(issue)) } };
}

/** issueRules for the wait card's labels (tasks-store.wait.js waitOptions): a settings file that
 * cannot be read gives the rules of today; the move itself is then refused with the reason.
 * @param {Task[]} list @returns {import("./tasks-store.wait.js").RulesOf} */
export const rulesOf = (list) => (issue) => {
  const read = issueRules(list, issue, "flow");
  return "rules" in read ? read.rules : {};
};

/** Who asked for a board mutation. `by: "owner"` is passed ONLY by the browser board handler
 * (session-client-messages.js): the owner's click is the one path allowed to remove an open
 * flow task. Every other caller passes nothing and is treated as not the owner. `session`: the key
 * of the live session whose tool call or page message caused the op (#156), kept as `askedBy` on
 * a wait card the op opens; absent when no session caused it.
 * @typedef {{ by?: "owner", session?: string }} OpOrigin */

/**
 * Apply one mutation and persist. Returns the new list (caller broadcasts it).
 * Unknown ids are ignored so a stale UI click can't throw.
 * @param {{ op: string, title?: string, owner?: string, note?: string, status?: string, id?: string, _by?: string, answer?: string, typed?: boolean, tasks?: Array<{ title?: string, owner?: string, note?: string, issue?: string | number }> }} op
 * @param {string} now ISO timestamp (the caller stamps it — keeps this testable)
 * @param {OpOrigin} [origin] default: not the owner
 * @returns {Task[]}
 */
export function applyOp(op, now, origin = {}) {
  return applyTaskOp(op, now, origin).list;
}

/** Why a generic op on a flow task is refused, or undefined. Nobody updates a flow task, open
 * or done (a done one reopened would duplicate its issue). Only the owner (browser board)
 * removes an open one; a done one is a finished row anyone may drop.
 * @param {Task[]} list @param {{ op: string, id?: string }} op @param {OpOrigin} origin
 * @returns {string | undefined} */
function flowGuard(list, op, origin) {
  const target = list.find((t) => t.id === op.id);
  if (
    (op.op === "update" && target?.kind === "flow") ||
    (op.op === "remove" && origin.by !== "owner" && isOpenFlow(target))
  ) {
    const what = isOpenFlow(target) ? "an open flow task" : "a flow task";
    return `op "${op.op}" refused: ${op.id} is ${what}; only op "flow" changes it (op "flow" with to "done" closes it: from proof, or before Contract once its GitHub issue is closed, which is no delivery; from done its one exit is to "proof-failed", once the newest proof comment says failed), and only the owner can remove an open one from the board: when he asks, file the removal card (the ask tool, kind "remove-issues", issues:[<N>, ...]); his Yes on it removes them.`;
  }
  return undefined;
}

/** Why an add is refused for a new ASYNC TODO (#216: a real to-do of the owner, never a question)
 * whose title ends in "?", or undefined. Each spec is read as makeTask would file it; the "?" is
 * read on the title as given, before makeTask's "#N: " prefix and 200-character cut (#211).
 * @param {Task[]} list @param {Parameters<typeof applyTaskOp>[0]} op @returns {string | undefined} */
function todoGuard(list, op) {
  if (op.op !== "add") return undefined;
  const specs = Array.isArray(op.tasks) ? op.tasks : [op];
  const asked = specs.find(
    (s) =>
      isAsyncTodo(makeTask(list, s, "")) &&
      String(s.title ?? "")
        .trim()
        .endsWith("?"),
  );
  if (!asked) return undefined;
  return `op "add" refused: "${asked.title}" is a question, and an owner task is an ASYNC TODO, a real to-do only. A question goes through the ask tool; a to-do is written as an action ("Upload the logo").`;
}

/** Why a board op is refused (flowGuard, presetGuard, waitCardGuard, goalRefusal, todoGuard), or undefined.
 * @param {Task[]} list @param {Parameters<typeof applyTaskOp>[0]} op @param {OpOrigin} origin
 * @returns {string | undefined} */
const boardGuard = (list, op, origin) =>
  flowGuard(list, op, origin) ??
  presetGuard(list, op, origin) ??
  waitCardGuard(list, op, origin) ??
  goalRefusal(list, op, origin) ??
  reachRefusal(list, op, origin) ??
  nextIssueRefusal(op) ??
  todoGuard(list, op);

/**
 * Op "next": where `issue` is in the flow, whether the orchestrator may stop there and the
 * moves it may make (flowLine). No issue and an open objective with a tag: one line per issue
 * of the tag (objectiveLines), printed once by summarize under OBJECTIVE. Read-only: the caller never writes the board for it.
 * @param {Task[]} list @param {string | number | undefined} issue
 * @param {import("./flow-task.js").ProjectRules & { session?: string }} rules
 * @returns {{ error?: string, info?: string }} */
function nextOp(list, issue, rules) {
  // The caller's goal (#271): `rules.session`.
  const lines = issue == null || issue === "" ? objectiveLines(list, undefined, rules.session) : undefined; // prettier-ignore
  // The lines themselves print once, under the OBJECTIVE line of the board summary.
  if (lines)
    return { info: 'op "next": the line for each issue of the objective is under OBJECTIVE.' };
  const key = issueKeyOf(issue);
  if (!key)
    return {
      error: `op "next" refused: issue "${issue}" is not a number. Send {op:"next", issue:84}.`,
    };
  const open = findOpenFlow(list, key);
  if (open) {
    const state = open.flow ?? fromLegacyTitle(open.title);
    if (!state)
      return {
        error: `op "next" refused: the open flow task ${open.id} "${open.title}" cannot be read as a flow state; the owner must remove it.`,
      };
    return { info: flowLine(state, false, false, rules) };
  }
  const closed = list.find(
    (t) =>
      t.kind === "flow" &&
      flowIssueOf(t) === key &&
      (t.flow ?? fromLegacyTitle(t.title))?.at === DONE,
  );
  if (closed) return { info: doneLine(key) }; // and its one exit, to Proof failed (#232)
  return { info: `${issueLabel(key)} has no open flow; nothing was moved.` };
}

/**
 * applyOp with the refusal reason. A refused op leaves the board unchanged and is not
 * written; `error` says why (a flow budget refusal is the one exception: its forced
 * waiting state IS written). `info` is op "flow"'s and op "next"'s status line. Every board mutation
 * path (tasks tool, browser task_update) goes through here, so the flow-task guard
 * lives here and nowhere else.
 * @param {{ op: string, title?: string, owner?: string, note?: string, status?: string, id?: string, _by?: string, _agentId?: string, _session?: string, persistent?: boolean, _route?: string, _request?: string, answer?: string, typed?: boolean, issue?: string | number, repo?: string, to?: string, waitsFor?: string | number, confirmed?: boolean, why?: string, slice?: number, red?: boolean, package?: unknown, adopt?: unknown, accept?: unknown, records?: unknown, _parts?: { parts: number, commit: string }, tag?: unknown, nextIssue?: import("./next-issue.js").NextIssueInput, tasks?: Array<{ title?: string, owner?: string, note?: string, issue?: string | number }> }} op
 *   `_session` is the store's own (from `origin.session`): a value the caller put there is replaced
 * @param {string} now
 * @param {OpOrigin} [origin] default: not the owner, no session
 * @param {import("./publish-check.js").PublishDeps} [publishDeps] the gh/git readers of the
 *   Publish → Waiting for the proof check (default: the real ones, in PROJECT_DIR)
 * @returns {{ list: Task[], error?: string, info?: string, accept?: import("./tasks-store.wait.js").AcceptPick, removal?: import("./tasks-store.remove.js").RemovalOutcome, weekly?: string, issue?: string | number }}
 *   `removal`: what the owner's answer on a removal card did (#296); `weekly`: the weekly card
 *   whose button asked to file its ticked findings (#326)
 */
export function applyTaskOp(op, now, origin = {}, publishDeps) {
  // Op "flow" repairs a lost wait card itself (waitHold names the new card in its refusal); the
  // session that caused the move rides on the op to the wait card it opens (#156).
  if (op.op === "next" || op.op === "flow")
    return flowOp(readTasks(), { ...op, _session: origin.session }, now, publishDeps);
  // A removed issue starts again from zero only by op "restart", on the owner's word (#296).
  if (op.op === "restart") return restartOp(readTasks(), op, (l, o) => flowOp(l, { ...o, _session: origin.session }, now, publishDeps)); // prettier-ignore
  let list = readRepaired(now);
  if (op.slice != null) return sliceOp(list, op, {}, now);
  const refused = boardGuard(list, op, origin);
  if (refused) return { list, error: refused };
  if (op.op === "objective") return writeObjective(list, op, now, origin.session);
  if (op.op === "add") addTasks(list, op, now, origin.session);
  else if (op.op === "update") {
    // The owner's answer on a wait card: recorded with the wait's end in one write (#112 R11c).
    // An answer on a preset question records only from a click on an option (#151 C5). The
    // owner's typed words on any question are Other: the card closes with `other` (#288).
    const preset = ownerAnswer(list, op, origin, rulesOf(list), now);
    if (preset) return afterAnswer(list, preset, op.id, now, publishDeps, origin.session);
    list = list.map((t) => {
      if (t.id !== op.id) return t;
      return {
        ...withPin(t, op.persistent, origin.session), // the owner's pin (#327)
        ...(op.title != null ? { title: String(op.title).slice(0, 200) } : {}),
        ...(op.note != null ? { note: String(op.note).slice(0, 500) } : {}),
        ...(op.status != null && STATUSES.has(op.status)
          ? { status: /** @type {Task["status"]} */ (op.status) }
          : {}),
        ...(op.owner != null && OWNERS.has(op.owner)
          ? { owner: /** @type {Task["owner"]} */ (op.owner) }
          : {}),
        // Answering an async question resolves it: record the answer and mark it
        // done (so the board stops nagging; the orchestrator reads it next turn).
        ...(op.answer != null
          ? {
              answer: String(op.answer).slice(0, 1000),
              status: /** @type {Task["status"]} */ ("done"),
            }
          : {}),
      };
    });
  } else if (op.op === "remove") {
    const removed = removeTask(list, op.id);
    writeTasks(removed.list);
    return removed.lines.length
      ? { list: removed.list, info: removed.lines.join("\n") }
      : { list: removed.list };
  }
  writeTasks(list);
  return { list };
}

/** A recorded answer (ownerWaitAnswer, presetAnswer) written; a pick on a wait card is written
 * only with its move (pickMove). A refused answer writes nothing, and so does the pick of "Merge
 * as it is": its `accept` goes back to the caller, which merges and answers the card (#164, row 3).
 * @param {Task[]} before the board before the answer
 * @param {{ list: Task[], error?: string, info?: string, move?: { issue: string, to: string }, accept?: import("./tasks-store.wait.js").AcceptPick, removal?: import("./tasks-store.remove.js").RemovalOutcome }} res
 * @param {string | undefined} card @param {string} now
 * @param {import("./publish-check.js").PublishDeps} [publishDeps] @param {string} [session] see pickMove
 * @returns {{ list: Task[], error?: string, info?: string, accept?: import("./tasks-store.wait.js").AcceptPick, removal?: import("./tasks-store.remove.js").RemovalOutcome }} */
function afterAnswer(before, res, card, now, publishDeps, session) {
  if (res.error || res.accept) return res;
  if (res.move) return pickMove(before, res.list, card, res.move, now, publishDeps, session, res.info); // prettier-ignore
  writeTasks(res.list);
  return res;
}

/**
 * The owner's pick on a wait card is the move (#153): op "flow" through the same path as the tool
 * (flowOp), confirmed by the pick, by the owner. The card's answer, the wait's end, the grant of
 * "One more fix round" (#164, pickBase) and the move are written together or not at all: a move
 * refused with nothing written (a hold, a rule) leaves the board as `before`,
 * the card open, and comes back as `error` (the owner's status line). The outcome is kept as the
 * card's note, which the orchestrator's answer turn reads (session-client-messages.js answerTurn).
 * A budget refusal that forced a new wait was written by flowOp and stays.
 * @param {Task[]} before @param {Task[]} list the board with the answer recorded
 * @param {string | undefined} card @param {{ issue: string, to: string }} pick
 * @param {string} now @param {import("./publish-check.js").PublishDeps} [publishDeps]
 * @param {string} [session] the key of the page's session (#156): a wait the move opens asks it
 * @param {string} [said] what the pick tells once its move is made (a rejected P0's last card, #162:
 *   the Fix text or the return to Publish), in the card's note
 * @returns {{ list: Task[], error?: string, info?: string }} */
function pickMove(before, list, card, pick, now, publishDeps, session, said) {
  const { list: picked, to } = pickBase(list, pick);
  // The adopt pick writes How far first (#221): a failed write moves nothing, the card stays open.
  const written = adoptWrite(picked, pick.issue, now, PROJECT_DIR, publishDeps);
  const label = issueLabel(pick.issue);
  if ("error" in written) return { list: before, error: `The pick did not move ${label}; the card stays open: ${written.error}` }; // prettier-ignore
  const base = written.list;
  const op = { op: "flow", issue: pick.issue, to, confirmed: true, _by: "owner", _session: session }; // prettier-ignore
  const res = flowOp(base, op, now, publishDeps, true);
  if (res.error && res.list === base)
    return { list: before, error: `The pick did not move ${label}; the card stays open: ${res.error}` }; // prettier-ignore
  const note = res.error
    ? `The pick did not move ${label}: ${res.error}`
    : `The pick moved ${label}. ${said ? `${said}\n` : ""}${res.info ?? ""}`.trim();
  const next = res.list.map((t) => (t.id === card ? { ...t, note: note.slice(0, 500) } : t));
  writeTasks(next);
  return { list: next, info: note };
}

/** The board, with a fresh card written for a wait whose card was lost (#112 R11e).
 * @param {string} now @returns {Task[]} */
function readRepaired(now) {
  const list = readTasks();
  const repaired = repairWaits(list, now, rulesOf(list));
  if (repaired.cards.length) writeTasks(repaired.list);
  return repaired.list;
}

/** Op "next" and op "flow" (a move, or a slice mark) under the bound project's rules
 * (projectRules); a settings file that cannot be read refuses them. Its issue is read first
 * (resolvedFlowOp, #265).
 * @param {Task[]} list @param {Parameters<typeof applyTaskOp>[0]} given @param {string} now
 * @param {import("./publish-check.js").PublishDeps} [publishDeps] see applyTaskOp
 * @param {boolean} [ownerPick] the owner's pick on a card (pickMove): the pause does not refuse it
 * @returns {{ list: Task[], error?: string, info?: string, issue?: string | number }} */
function flowOp(list, given, now, publishDeps, ownerPick) {
  const found = resolvedFlowOp(list, given, projectIssueCtx(PROJECT_DIR));
  if ("error" in found) return { list, error: found.error };
  // The repo given renames a number-only flow (#283): the op runs again on the renamed board,
  // staged; only an accepted one is stored (renamedMove).
  if (found.rename)
    return renamedMove(list, given, { ...found, rename: found.rename }, ownerPick, { run: (l, o) => flowOp(l, o, now, publishDeps, ownerPick), write: writeTasks }); // prettier-ignore
  const op = found.op;
  // The owner's pick and a move of the server's own (no session) skip the hold and set nothing (#271).
  const session = ownerPick ? undefined : op._session;
  const held = heldRefusalFor(list, op.issue, session, `op "${op.op}"`);
  if (held) return { list, error: held };
  const read = flowRules(list, op, ownerPick);
  if ("error" in read) return { list, error: read.error };
  const rules = { ...read.rules, session };
  // Read-only: op "next" answers from the list and never writes it.
  if (op.op === "next") return { list, ...nextOp(list, op.issue, rules) };
  // `accept` (#240) is checked once, before a slice mark, an early close, a repair or any write.
  const accept = acceptRefusal(list, op);
  if (accept) return { list, error: accept.error };
  // A red with no slice is the small route's failed build (#324, tasks-store.slice.js).
  if (op.slice != null || op.red === true) return sliceOp(list, op, rules, now);
  const res = flowMove(list, op, now, rules, publishDeps);
  if (res.list !== list) writeTasks(res.list);
  return { ...res, issue: op.issue }; // the key the move resolved (#331: its waiting rows)
}

/** The rules of op `op` on `issue` (issueRules) with the install's sync hold and the owner's pause.
 * The pause holds the agents, never the owner: the owner's own pick on a card (`ownerPick`, set
 * only by the server's pick path, never by a tool input) moves the issue under it; what the
 * agents do next still waits for the owner's "continue".
 * @param {Task[]} list @param {{ op: string, issue?: string | number }} op
 * @param {boolean} [ownerPick]
 * @returns {{ rules: import("./flow-task.js").ProjectRules } | { error: string }} */
function flowRules(list, op, ownerPick) {
  const read = issueRules(list, op.issue, op.op);
  if ("error" in read) return read;
  const syncHold = recheckSyncHold(PROJECT_DIR)?.file ?? null;
  const paused = ownerPick ? null : (readPause(PROJECT_DIR)?.since ?? null);
  return { rules: { ...read.rules, syncHold, paused } };
}

/** The owner's move of `issue` to `to` on `list` as op "flow" makes it (flowOp), nothing written:
 * the acceptance of a Publish review asks it before it posts and records with it (#164).
 * @param {Task[]} list @param {string} issue @param {string} to @param {string} now
 * @returns {{ list: Task[], error?: string, info?: string }} */
export function ownerMove(list, issue, to, now) {
  const op = { op: "flow", issue, to, confirmed: true, _by: "owner" };
  const read = flowRules(list, op, true);
  return "error" in read ? { list, error: read.error } : flowMove(list, op, now, read.rules);
}

/** The move of op "flow" under `rules`, nothing written (flowOp writes the list when it changed):
 * the owner's pause, the wait, then setFlow, and the wait card a move into the wait opens.
 * @param {Task[]} list @param {Parameters<typeof applyTaskOp>[0]} op @param {string} now
 * @param {import("./flow-task.js").FlowOpts} rules with `session`, the agent's session the move stamps (#271)
 * @param {import("./publish-check.js").PublishDeps} [publishDeps]
 * @returns {{ list: Task[], error?: string, info?: string }} */
function flowMove(list, op, now, rules, publishDeps) {
  // The owner's pause and the sync hold refuse a start or move before anything (a lost wait card,
  // Done's exit, a reopen on GitHub) is read or written.
  const hold = flowMoveHold(list, op, rules) ?? dbWaitRefusal(op);
  if (hold) return { list, error: hold };
  // Done's one exit, to Proof failed, on a failed proof (#232).
  const exit = doneExit(list, op, now, rules, PROJECT_DIR, publishDeps);
  if (exit) return exit;
  // An issue closed on GitHub before Contract (#215): checked before the wait, which it ends.
  const early = earlyClose(list, op, PROJECT_DIR, publishDeps);
  if (early && "error" in early) return { list, error: early.error };
  // Its Done releases the issues waiting for it; one back at Contract saves its stop (#278).
  if (early) return closedEarly(list, early, savedAtContract(early.list, setFlow(early.list, op, now, rules), op.issue)); // prettier-ignore
  const held = waitHold(list, op, now, rules);
  if (held) return { list: held.list, error: held.error };
  // Contract → Proof on the owner's pick needs a real Proof line in the contract (#219); a bug
  // leaves Triage for Direction only once its Triage record says the cause is found (#319).
  const noRecord = recordRefusal(list, op, PROJECT_DIR, publishDeps);
  if (noRecord) return { list, error: noRecord };
  const asks = cardAsks(list, op, publishDeps);
  // A move into Contract read its How far stop there, before any reopen on GitHub (#278).
  if ("error" in asks) return { list, error: asks.error };
  // A closed issue placed at a step is reopened on GitHub first (#232); its own step: nothing moves.
  const reopen = reopenPlacement(list, op, rules, PROJECT_DIR, publishDeps);
  if (reopen.stop) return reopen.stop;
  const set = setFlow(list, op, now, {
    ...rules,
    publishCheck: publishCheckOf(publishDeps, list),
    // Build → Review waits for the stored client decisions to keep (#76); counted only for that move.
    unlandedCount: (issue) =>
      unlandedCount(issue, {
        readTasks: () => list,
        changeDirFor: (n) => changeDirFor(PROJECT_DIR, n),
        repoFolders: (n) => repoChangeFolders(PROJECT_DIR, n), // each record against its repo (#198)
      }),
    // A move into Proof by an outside landing and an outside Proof → Done (#191).
    outsideCheck: currentOutsideCheck(),
    missingAtRef: (s) => (rules.buildOutside ? recordsMissingAtRef(s) : heldMissingAtRef(s)), // #294
  });
  // A move into Contract saves the issue's How far stop on its flow (#278).
  const moved = savedAtContract(list, set, op.issue, asks.entry);
  const res = withReopenNote(moved.error ? moved : { ...moved, list: asks.keep(moved.list) }, reopen.note); // prettier-ignore
  // Entering Waiting for the owner (a move or a forced budget stop) opens its card in the same write.
  const carded = withWaitCard(res.list, op.issue, now, op._by, undefined, rules, op._session);
  // A plain wait with no `why` and no reason of the server's own: refused, nothing kept (#230).
  if (carded.refusal)
    return { list, error: `op "flow" refused: ${carded.refusal} Send the why with the move: {op:"flow", issue:${issueArg(op.issue)}, to:"waiting-owner", why:"<why the owner is asked now>"}.` }; // prettier-ignore
  if (!carded.card) return res;
  const said = `Card ${carded.card} is open for the owner; the issue leaves the wait on the owner's answer there.`;
  return { ...res, list: carded.list, info: res.info ? `${res.info}\n${said}` : said };
}

/** The Publish → Waiting for the proof check of the project at PROJECT_DIR (#131). setFlow calls
 * it only for that move, so gh and git are read then and never for another op. Fails closed.
 * An adopted flow (#221, the `adopted` list on the board `list`) is checked on the pull requests
 * of that list only, each merged or closed (publish-check.adopted.js adoptedVerdict).
 * @param {import("./publish-check.js").PublishDeps | undefined} deps @param {Task[]} list
 * @returns {import("./flow-task.js").PublishCheck} */
const publishCheckOf = (deps, list) => (issue) => {
  try {
    const adopted = openFlowOf(list, issue).state?.adopted;
    if (adopted) return adoptedVerdict(issue, PROJECT_DIR, adopted, deps);
    return publishVerdict(gatherPublishFacts(issue, PROJECT_DIR, deps));
  } catch (e) {
    return {
      ready: false,
      missing: `cannot read the publish facts: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
};

/** The list without task `id`. Removing an OPEN flow task (only the owner can, flowGuard)
 * marks its issue "dropped" on the objective's tag and releases the issues waiting for it
 * (releaseWaitersOf, #153), in the same write; `lines` names each one released. A Done flow task
 * released its waiters when it landed, so removing or pruning it releases nothing.
 * @param {Task[]} list @param {string | undefined} id @returns {{ list: Task[], lines: string[] }} */
function removeTask(list, id) {
  const target = list.find((t) => t.id === id);
  const rest = list.filter((t) => t.id !== id);
  const issue = target && isOpenFlow(target) ? flowIssueOf(target) : undefined;
  if (!issue) return { list: rest, lines: [] };
  const freed = releaseWaitersOf(markObjective(rest, issue, "dropped"), issue);
  return { ...freed, list: savedOnRelease(list, freed.list) }; // a return to Contract saves its stop (#278)
}

/**
 * The one writer of `flow.design` and `flow.attack`: reads the list, hands the FlowState of
 * the issue's OPEN flow task to `fn` (a design-record.js function), and on `{ state }` writes
 * that task back with `flow: state` and the title of that state, every other field untouched. On `{ error }`, or when the
 * issue has no open flow task, nothing is written.
 * @param {string | number} issue @param {(flow: FlowState) => { state?: FlowState, error?: string }} fn
 * @returns {{ state: FlowState, list: Task[] } | { error: string }} */
export function writeFlowRecord(issue, fn) {
  const list = readTasks();
  const key = issueKeyOf(issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const current = open && (open.flow ?? fromLegacyTitle(open.title));
  if (!open || !current)
    return {
      error: `${issueLabel(issue)} has no open flow task: start the flow of the issue first, with the tasks tool op "flow" ({op:"flow", issue:${issueArg(key ?? issue)}}).`,
    };
  const res = fn(current);
  if (!res.state)
    return { error: res.error ?? `${issueLabel(issue)} was not changed: no state came back.` };
  const state = res.state;
  // The title follows the state (it shows "blocked: …"); a design write leaves it as it was.
  const next = list.map((t) =>
    t.id === open.id ? { ...t, flow: state, title: flowTitle(state) } : t,
  );
  writeTasks(next);
  return { state, list: next };
}

export { openObjective };

/**
 * The human's OBJECTIVE for the session — the standing answer to "what are we here to do".
 * Nothing else in the framework carried it across turns (framework-audit
 * D6-objective-not-durable: each turn re-derived its goal from the freshest receipt, and
 * "close these issues" drifted into three new PRs). It is a task because the board already
 * persists across sessions, is re-read every turn, and is echoed in every tool result —
 * `summarize` prints it FIRST, so the aim re-enters context on every board call without a
 * new subsystem. At most one open per session (#271): the caller's goal, else the shared one (no
 * live session, tasks-store.session.js callerGoal), is the one set; setting again REPLACES the title
 * (same id), takes it for the caller (`session`) and closes the other shared goals; another live
 * session's goal is never touched. `status:"done"` closes the caller's (else the shared one) — that
 * close is the session's closure, not the last receipt. owner:"user" keeps it
 * clear of the pruner and every agent task-closer; only the human or the orchestrator ends it.
 * A `tag` (ObjectiveTag) records how the request's issues run; it is checked first (a bad one
 * refuses the whole op), a new one replaces the stored one (the issues it marked done or dropped
 * stay out of the new one, more-work.js keepMarkedOut, #244), and a call without
 * one keeps it.
 * @param {Task[]} list @param {{ title?: string, note?: string, status?: string, _by?: string, tag?: unknown }} op @param {string} now
 * @param {string} [session] the caller's key (OpOrigin.session); none: the shared goal
 * @returns {{ list: Task[], error?: string }} */
function setObjective(list, op, now, session) {
  const checked = op.tag === undefined ? {} : objectiveTag(op.tag);
  if (checked.error) return { list, error: checked.error };
  const open = callerGoal(list, session);
  const tag = keepMarkedOut(checked.tag, list, session);
  if (op.status === "done") {
    return {
      list: open ? list.map((t) => (t.id === open.id ? { ...t, status: "done" } : t)) : list,
    };
  }
  const title = op.title != null ? String(op.title).slice(0, 200) : open?.title;
  if (!title && tag) {
    const example = '{op:"objective", title:"close #84 #85", tag:{...}}';
    return {
      list,
      error: `op "objective" refused: a tag needs a title, and there is no open objective. Nothing was written. Send the title with the tag: ${example}`,
    };
  }
  if (!title) return { list };
  const note = op.note != null ? String(op.note).slice(0, 500) : open?.note;
  return { list: putGoal(list, open, { title, note, tag, session, agent: op._by }, now) };
}

/** setObjective, written unless refused (a refused op writes nothing).
 * @param {Task[]} list @param {Parameters<typeof setObjective>[1]} op @param {string} now
 * @param {string} [session] see setObjective */
function writeObjective(list, op, now, session) {
  const res = setObjective(list, op, now, session);
  if (!res.error) writeTasks(res.list);
  return res;
}

/** A whole number above zero. @param {unknown} n @returns {n is number} */
const positiveInt = (n) => Number.isInteger(n) && /** @type {number} */ (n) > 0;

/** The objective tag from op "objective"'s `tag` input, or why it is refused. An entry is read by
 * tagIssue (#265: a repo key stays text, only where the project takes it).
 * @param {unknown} raw @returns {{ tag?: ObjectiveTag, error?: string }} */
function objectiveTag(raw) {
  const t = /** @type {{ shape?: unknown, limit?: unknown, issues?: unknown }} */ (raw ?? {});
  const repos = () => ownListRepoNames(PROJECT_DIR);
  const read = Array.isArray(t.issues) ? t.issues.map((i) => tagIssue(i, { repos })) : [];
  const bad = !["parallel", "serial"].includes(/** @type {string} */ (t.shape))
    ? 'tag.shape must be "parallel" or "serial"'
    : !positiveInt(t.limit)
      ? "tag.limit must be a whole number of 1 or more"
      : !Array.isArray(t.issues) || t.issues.length === 0
        ? "tag.issues must list at least one issue number"
        : !read.every((n) => n !== undefined)
          ? "tag.issues must hold issue numbers (whole numbers of 1 or more)"
          : new Set(read).size !== read.length
            ? "tag.issues lists an issue twice"
            : undefined;
  if (bad) {
    const example = '{op:"objective", tag:{shape:"parallel", limit:3, issues:[84, 85, 86]}}';
    return { error: `op "objective" refused: ${bad}. Nothing was written. Example: ${example}` };
  }
  const issues = /** @type {(number | string)[]} */ (read).map((issue) => ({ issue }));
  return {
    tag: { shape: /** @type {ObjectiveTag["shape"]} */ (t.shape), limit: Number(t.limit), issues },
  };
}

/** Drop agent-owned `done` tasks at a turn boundary so the board reflects live
 * work instead of a graveyard of completed items. Keeps open tasks and every
 * user-owned to-do (those are the user's to clear) — except a CLOSED objective, which
 * is the session's finished aim, not a to-do. Returns the new list, or
 * null when nothing was pruned (so the caller can skip a redundant broadcast). With `session`
 * (#327): only the tasks in its reach go, never a persistent one (the owner clears those).
 * @param {string} [session] @returns {Task[] | null} */
export function pruneDoneTasks(session) {
  const list = readTasks();
  const held = heldWaitCards(list); // a card a wait still names stays (#112 R11e)
  const kept = list.filter((t) => held.has(t.id) || !prunable(t, session));
  if (kept.length === list.length) return null;
  writeTasks(kept);
  return kept;
}

/** Add one in_progress agent task bridging a backgrounded worker onto the board;
 * returns the new list plus the created id (so the caller can settle it later).
 * Tagged `agent: "background"` so the straggler sweep never touches a live worker.
 * It belongs to the session that started the worker (`session`, #327).
 * @param {string} title @param {string | undefined} note @param {string} now
 * @param {string} [session] @returns {{ list: Task[], id: string }} */
export function addBackgroundTask(title, note, now, session) {
  const list = readTasks();
  const task = makeTask(
    list,
    { title, note, status: "in_progress", owner: "agent", agent: "background" },
    now,
  );
  list.push(session ? { ...task, session } : task);
  writeTasks(list);
  return { list, id: task.id };
}

/** Find an already-open (`status !== "done"`) async question whose title matches
 * `title` (normalized). Returns the existing task, or undefined. Lets a second
 * channel coalesce onto the first instead of opening a divergent record.
 * @param {string} title @returns {Task | undefined} */
export function findOpenQuestion(title) {
  return openQuestionIn(readTasks(), title);
}

/** File an async question onto the board (see mcp__ui__ask / ask-tool.js) as an
 * `owner:"user"` item the user answers inline. owner:"user" keeps it clear of the
 * pruner and the sub-agent task-closers, so it survives until the user answers and
 * the orchestrator relays it — exactly the durability a fire-and-forget worker's
 * question needs. Idempotent: a re-spawned/looping worker filing the same question
 * coalesces onto the open one (refreshing its options) rather than stacking a
 * duplicate (the addPromotion pattern). A preset question (`preset`, `repo`, `issue`, see
 * ui/lib/question-preset.js) coalesces only onto an open one with the same three fields. A
 * question without its why or an option meaning is refused (#230): nothing is written and the
 * refusal comes back (tasks-store.question.js fileQuestion).
 * @param {import("./tasks-store.question.js").QuestionSpec} q
 * @returns {{ list: Task[], refusal?: string }} */
export function addQuestion(q) {
  const list = readTasks();
  const refusal = fileQuestion(list, q);
  if (refusal) return { list, refusal };
  writeTasks(list);
  return { list };
}

/** Mark `done` every open (not-done) `owner:"agent"` task, optionally scoped to
 * one creating agent. The deterministic close: callers pass the finishing agent's
 * label so only its tasks close (see closeOpenByAgent / the `complete_open` op).
 * With no `agent`, closes ALL open agent tasks (blunt fallback). With `agentId` (a helper's
 * op complete_open, #262), only the tasks with that label AND that id: a task with no id stays.
 * With `session` (#327), only the tasks in its reach, never a persistent one.
 * Always writes and returns the new list so the caller can broadcast + summarize.
 * @param {string} [agent] @param {string} [agentId] @param {string} [session] @returns {Task[]} */
export function closeOpenAgentTasks(agent, agentId, session) {
  const { list } = closeOpen(agent, agentId, session);
  writeTasks(list);
  return list;
}

/** closeOpenAgentTasks's close, not written: `changed` false = no task closed.
 * @param {string} [agent] @param {string} [agentId] @param {string} [session]
 * @returns {{ list: Task[], changed: boolean }} */
function closeOpen(agent, agentId, session) {
  // An open flow task is closed only by op "flow" (setFlow), a wait card only by the owner's answer.
  const all = readTasks();
  const held = heldWaitCards(all);
  let changed = false;
  const list = all.map((t) => {
    // A waiting row (#331) is no agent's: it stays until it is in an issue's contract.
    if (!isCallersTask(t, agent, agentId) || t.status === "done" || t.kind === "flow" || held.has(t.id) || t.nextIssue) return t; // prettier-ignore
    // Another session's task and a persistent one stay open (#327).
    if (leftAlone(t, session)) return t;
    changed = true;
    return { ...t, status: /** @type {Task["status"]} */ ("done") };
  });
  return { list, changed };
}

/** Close a specific agent's open tasks (its scratchpad) — called when that
 * sub-agent finishes (task_notification) or its session closes. With `agentId` (the helper's
 * own id = the SDK task_id of its task events, #270) it closes the tasks with that id only,
 * whatever their label: the grant hook labels every helper's task "background". With no id it
 * closes by label and always writes, as closeOpenAgentTasks. A wait card and an open flow task
 * stay. By id it returns the new list, or null when no task closed: nothing is written then, so
 * the caller sends no board.
 * @param {string | undefined} agent @param {string} [agentId] @returns {Task[] | null} */
export function closeOpenByAgent(agent, agentId) {
  if (!agentId) return closeOpenAgentTasks(agent);
  const { list, changed } = closeOpen(undefined, agentId);
  if (!changed) return null;
  writeTasks(list);
  return list;
}

/** Turn-end backstop: mark `done` any open `owner:"agent"` task left by a
 * sub-agent that is no longer running — i.e. a foreground straggler whose
 * task_notification never arrived (hard interrupt/abort). Skips the orchestrator's
 * own board (`agent: "main"`), live background workers (`agent: "background"`),
 * and any sub-agent still listed in `running`. It also skips every task with an `agentId`
 * (#270): that helper's own end or its session's close closes it by id, and a helper running
 * in another session is not in this session's `running`. Returns the new list, or null when
 * nothing changed (so the caller can skip a redundant broadcast).
 *
 * "background"-labeled tasks need the extra flag: the subagent-ui-control hook bypasses
 * canUseTool for EVERY sub-agent (foreground included), so its tasks arrive without the
 * `_by` stamp and get attributed to "background" — a hard exclusion here left those stuck
 * in_progress forever. They are swept exactly when NO background worker is live.
 * @param {Set<string>} running labels of sub-agents still in flight
 * @param {boolean} [anyBackgroundLive] a background worker is still in flight (default
 *   true = conservative: keep "background" tasks unless the caller knows none live)
 * @param {string} [session] the sweeping session (#327): another session's tasks and a persistent one stay
 * @returns {Task[] | null} */
export function closeStragglerTasks(running, anyBackgroundLive = true, session) {
  const list = readTasks();
  const held = heldWaitCards(list);
  let changed = false;
  const next = list.map((t) => {
    if (
      held.has(t.id) ||
      leftAlone(t, session) ||
      t.owner !== "agent" ||
      t.status === "done" ||
      t.kind === "flow" ||
      t.agent == null ||
      t.agent === "main" ||
      t.agentId != null
    )
      return t;
    const straggler = t.agent === "background" ? !anyBackgroundLive : !running.has(t.agent);
    if (!straggler) return t;
    changed = true;
    return { ...t, status: /** @type {Task["status"]} */ ("done") };
  });
  if (!changed) return null;
  writeTasks(next);
  return next;
}

/** One-line summary for the tool result. Always names the still-open tasks so the
 * agent can tell at a glance whether its work is closed (not just a count).
 * @param {Task[]} list @param {string} [session] the caller's: its goal leads (#271, callerGoal),
 *   and only the tasks in its reach are listed (#327, tasks-store.reach.js)
 * @returns {string} */
export function summarize(list, session) {
  // The objective leads every result — the aim re-enters context on every board call.
  const aim = callerGoal(list, session);
  // A tagged objective lists its issues under it, the same lines as op "next" with no issue.
  const lines =
    objectiveLines(list, undefined, session)
      ?.map((l) => `${l}\n`)
      .join("") ?? "";
  const head = aim ? `OBJECTIVE: ${aim.title}\n${lines}` : "";
  const rest = list.filter((t) => t.id !== aim?.id && reachable(t, session));
  const open = rest.filter((t) => t.status !== "done");
  const done = rest.length - open.length;
  const base = `${rest.length} task${rest.length === 1 ? "" : "s"} (${done} done).`;
  if (!open.length) return head + (rest.length ? `${base} All closed.` : base);
  const items = open.map((t) => `${t.id} ${t.title} [${t.status}]`).join(", ");
  return `${head}${base} OPEN: ${items}`;
}
