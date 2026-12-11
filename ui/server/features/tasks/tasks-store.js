// Persistent task store — the orchestrator's working to-do list, kept in a
// local JSON file next to the project project so it survives across sessions
// (resume). Pure disk module: no per-connection state, re-read/written on each
// mutation. The MCP `tasks` tool (task-tool.js) and the user's `task_update`
// messages (session.js) both funnel through applyOp.
import { existsSync, readFileSync, renameSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { parseJSON } from "../../../lib/json.js";
import { projectTasksFile } from "../../../lib/project-paths.js";
import { ownerBoardDir } from "../../../lib/workspace.js";
import { PROJECT_DIR } from "../../core/config.js";
import { DONE, canonicalIssue, fromLegacyTitle, title as flowTitle } from "./flow-machine.js";
import {
  OWNERS,
  STATUSES,
  findOpenFlow,
  flowIssueOf,
  flowLine,
  isOpenFlow,
  makeTask,
  markObjective,
  openFlowLine,
  openObjective,
  releaseWaitersOf,
  setFlow,
} from "./flow-task.js";
import { issueStop, objectiveLines } from "./flow-objective.js";
import { gatherPublishFacts, publishVerdict } from "./publish-check.js";
import { unlandedCount, useFlowWriter } from "../library/land.js";
import { changeDirFor } from "../library/change-folder.js";
import {
  RED_LIMIT,
  markSlice,
  markSliceRed,
  sliceLine,
  sliceName,
  sliceReds,
} from "./design-record.js";
import { clampOptions, presetFields, samePreset } from "../../../lib/question-preset.js";
import { presetAnswer } from "./tasks-store.setup.js";
import {
  heldWaitCards,
  ownerWaitAnswer,
  repairWaits,
  waitCardGuard,
  waitHold,
  withWaitCard,
} from "./tasks-store.wait.js";
export { openWaitCard } from "./tasks-store.wait.js";
import { readGithubSettings } from "../../../lib/project-settings.js";
import { readSyncHold } from "../../../lib/repo-sync.js";
import { readPause } from "./pause.js";
import { pauseHoldRefusal } from "./flow-task.holds.js";
import { assertIdentityCurrent } from "../../core/gh-token.js";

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
const tasksPath = () => projectTasksFile(ownerBoardDir(PROJECT_DIR));
/** The project's own `.xenomoon` (handoffs live there, whatever board the owner answers on).
 * @returns {string} */
const tasksDir = () => path.dirname(projectTasksFile(PROJECT_DIR));
/** A child-bound session's board from before the owner board moved to the workspace root, or
 * null when it is the owner board itself. Read with the owner board until the first write
 * moves it aside, so none of its tasks is orphaned. @returns {string | null} */
const legacyPath = () => {
  const own = projectTasksFile(PROJECT_DIR);
  return own === tasksPath() ? null : own;
};

/** The task list of one board file; an absent or corrupt file is an empty list.
 * @param {string} file @returns {Task[]} */
function readBoard(file) {
  try {
    const parsed = parseJSON(readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? /** @type {Task[]} */ (parsed) : [];
  } catch {
    return [];
  }
}

/** Wipe `.xenomoon/handoffs/` — the transient builder→orchestrator report files. Called
 * once at server boot: by the time we restart, every prior-session handoff has been
 * consumed (summarized + relayed), so a blanket delete is safe and deterministic with no
 * manifest. The dir is recreated lazily on the next builder's Write. `force` no-ops when
 * the dir is absent. */
export function reapHandoffs() {
  rmSync(path.join(tasksDir(), "handoffs"), { recursive: true, force: true });
}

/** Read the persisted list: the owner board, plus the tasks of a legacy child board whose ids
 * it lacks (see `legacyPath`).
 * @returns {Task[]} */
export function readTasks() {
  const list = readBoard(tasksPath());
  const legacy = legacyPath();
  if (!legacy) return list;
  const ids = new Set(list.map((t) => t.id));
  return [...list, ...readBoard(legacy).filter((t) => !ids.has(t.id))];
}

/** Write the owner board; a legacy child board, now merged into it, is renamed aside
 * (`tasks.json.merged`, kept on disk, never read again). @param {Task[]} list */
function writeTasks(list) {
  mkdirSync(path.dirname(tasksPath()), { recursive: true });
  writeFileSync(tasksPath(), JSON.stringify(list, null, 2) + "\n");
  const legacy = legacyPath();
  if (legacy && existsSync(legacy)) renameSync(legacy, `${legacy}.merged`);
}

/** The bound project's flow rules, read at each op so a changed settings file applies without
 * a restart: `noAgentPush` from its `github` block (no block → off). A broken settings file or
 * block refuses the op (`error`), never reads as off.
 * @param {string} op @returns {{ rules: import("./flow-task.js").ProjectRules } | { error: string }} */
function projectRules(op) {
  try {
    const github = readGithubSettings(PROJECT_DIR);
    assertIdentityCurrent(github); // a token of a user the settings no longer name (#140)
    return { rules: { noAgentPush: github?.noAgentPush === true } };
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
  return { rules: { ...read.rules, stop: issueStop(list, canonicalIssue(issue)) } };
}

/** issueRules for the wait card's labels (tasks-store.wait.js waitOptions): a settings file that
 * cannot be read gives the rules of today; the move itself is then refused with the reason.
 * @param {Task[]} list @returns {import("./tasks-store.wait.js").RulesOf} */
const rulesOf = (list) => (issue) => {
  const read = issueRules(list, issue, "flow");
  return "rules" in read ? read.rules : {};
};

/** Who asked for a board mutation. `by: "owner"` is passed ONLY by the browser board handler
 * (session-client-messages.js): the owner's click is the one path allowed to remove an open
 * flow task. Every other caller passes nothing and is treated as not the owner.
 * @typedef {{ by?: "owner" }} OpOrigin */

/**
 * Apply one mutation and persist. Returns the new list (caller broadcasts it).
 * Unknown ids are ignored so a stale UI click can't throw.
 * @param {{ op: string, title?: string, owner?: string, note?: string, status?: string, id?: string, _by?: string, answer?: string, typed?: boolean, tasks?: Array<{ title?: string, owner?: string, note?: string }> }} op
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
    return `op "${op.op}" refused: ${op.id} is ${what}; only op "flow" changes it (op "flow" with to "done", from proof, closes it), and only the owner can remove an open one from the board.`;
  }
  return undefined;
}

/** Why an op on a preset question task is refused, or undefined. A preset question's answer is
 * the owner's (answeredPreset reads the newest one), so only the browser board updates or removes
 * it; an agent removing or rewriting one would make an older answer the newest.
 * @param {Task[]} list @param {{ op: string, id?: string }} op @param {OpOrigin} origin
 * @returns {string | undefined} */
function presetGuard(list, op, origin) {
  if (origin.by === "owner" || (op.op !== "update" && op.op !== "remove")) return undefined;
  const target = list.find((t) => t.id === op.id);
  if (target?.kind !== "question" || !target.preset) return undefined;
  return `op "${op.op}" refused: ${op.id} is a preset question ("${target.preset}"); it and its answer are the owner's, changed only from the board. For a new answer, ask again with the ask tool, kind "${target.preset}".`;
}

/** Why a board op is refused (flowGuard, presetGuard, waitCardGuard), or undefined.
 * @param {Task[]} list @param {Parameters<typeof applyTaskOp>[0]} op @param {OpOrigin} origin
 * @returns {string | undefined} */
const boardGuard = (list, op, origin) =>
  flowGuard(list, op, origin) ?? presetGuard(list, op, origin) ?? waitCardGuard(list, op, origin);

/**
 * Op "next": where `issue` is in the flow, whether the orchestrator may stop there and the
 * moves it may make (flowLine). No issue and an open objective with a tag: one line per issue
 * of the tag (objectiveLines), printed once by summarize under OBJECTIVE. Read-only: the caller never writes the board for it.
 * @param {Task[]} list @param {string | number | undefined} issue
 * @param {import("./flow-task.js").ProjectRules} rules
 * @returns {{ error?: string, info?: string }} */
function nextOp(list, issue, rules) {
  const lines = issue == null || issue === "" ? objectiveLines(list) : undefined;
  // The lines themselves print once, under the OBJECTIVE line of the board summary.
  if (lines)
    return { info: 'op "next": the line for each issue of the objective is under OBJECTIVE.' };
  const key = canonicalIssue(issue);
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
  if (closed) return { info: `#${key} is Done; its flow task is closed.` };
  return { info: `#${key} has no open flow; nothing was moved.` };
}

/**
 * applyOp with the refusal reason. A refused op leaves the board unchanged and is not
 * written; `error` says why (a flow budget refusal is the one exception: its forced
 * waiting state IS written). `info` is op "flow"'s and op "next"'s status line. Every board mutation
 * path (tasks tool, browser task_update) goes through here, so the flow-task guard
 * lives here and nowhere else.
 * @param {{ op: string, title?: string, owner?: string, note?: string, status?: string, id?: string, _by?: string, answer?: string, typed?: boolean, issue?: string | number, to?: string, waitsFor?: string | number, confirmed?: boolean, slice?: number, red?: boolean, tag?: unknown, tasks?: Array<{ title?: string, owner?: string, note?: string }> }} op
 * @param {string} now
 * @param {OpOrigin} [origin] default: not the owner
 * @param {import("./publish-check.js").PublishDeps} [publishDeps] the gh/git readers of the
 *   Publish → Waiting for the proof check (default: the real ones, in PROJECT_DIR)
 * @returns {{ list: Task[], error?: string, info?: string }}
 */
export function applyTaskOp(op, now, origin = {}, publishDeps) {
  // Op "flow" repairs a lost wait card itself (waitHold names the new card in its refusal).
  if (op.op === "next" || op.op === "flow") return flowOp(readTasks(), op, now, publishDeps);
  let list = readRepaired(now);
  if (op.slice != null) return sliceOp(list, op, {}, now);
  const refused = boardGuard(list, op, origin);
  if (refused) return { list, error: refused };
  if (op.op === "objective") return writeObjective(list, op, now);
  if (op.op === "add") {
    const specs = Array.isArray(op.tasks) ? op.tasks : [op];
    for (const spec of specs) {
      // `_by` (the creating agent) rides on the top-level op — inject it into
      // every spec, including each entry of a batch add, for closeOpenByAgent.
      const task = makeTask(list, { ...spec, agent: op._by }, now);
      list.push(task);
    }
  } else if (op.op === "update") {
    // The owner's answer on a wait card: recorded with the wait's end in one write (#112 R11c).
    // An answer on a preset question records only from a click on an option (#151 C5).
    const preset = ownerWaitAnswer(list, op, origin, rulesOf(list)) ?? presetAnswer(list, op);
    if (preset) return afterAnswer(preset, op.id, now, publishDeps);
    list = list.map((t) => {
      if (t.id !== op.id) return t;
      return {
        ...t,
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

/** A recorded answer (ownerWaitAnswer, presetAnswer) written; a pick on a wait card then makes
 * its move (pickMove). A refused answer writes nothing.
 * @param {{ list: Task[], error?: string, info?: string, move?: { issue: string, to: string } }} res
 * @param {string | undefined} card @param {string} now
 * @param {import("./publish-check.js").PublishDeps} [publishDeps] @returns {{ list: Task[], error?: string, info?: string }} */
function afterAnswer(res, card, now, publishDeps) {
  if (res.error) return res;
  writeTasks(res.list);
  return res.move ? pickMove(res.list, card, res.move, now, publishDeps) : res;
}

/**
 * The owner's pick on a wait card is the move (#153): op "flow" through the same path as the tool
 * (flowOp), confirmed by the pick, by the owner. The answer is already written; the outcome, the
 * status line or the refusal, is kept as the card's note, which the orchestrator's answer turn
 * reads (session-client-messages.js answerTurn). A refused move is no error of the answer.
 * @param {Task[]} list @param {string | undefined} card @param {{ issue: string, to: string }} pick
 * @param {string} now @param {import("./publish-check.js").PublishDeps} [publishDeps]
 * @returns {{ list: Task[], info?: string }} */
function pickMove(list, card, pick, now, publishDeps) {
  const op = { op: "flow", issue: pick.issue, to: pick.to, confirmed: true, _by: "owner" };
  const res = flowOp(list, op, now, publishDeps);
  const note = res.error
    ? `The pick did not move #${pick.issue}: ${res.error}`
    : `The pick moved #${pick.issue}. ${res.info ?? ""}`.trim();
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
 * (projectRules); a settings file that cannot be read refuses them.
 * @param {Task[]} list @param {Parameters<typeof applyTaskOp>[0]} op @param {string} now
 * @param {import("./publish-check.js").PublishDeps} [publishDeps] see applyTaskOp
 * @returns {{ list: Task[], error?: string, info?: string }} */
function flowOp(list, op, now, publishDeps) {
  const read = issueRules(list, op.issue, op.op);
  if ("error" in read) return { list, error: read.error };
  const rules = {
    ...read.rules,
    syncHold: readSyncHold(PROJECT_DIR)?.file ?? null,
    paused: readPause(PROJECT_DIR)?.since ?? null,
  };
  // Read-only: op "next" answers from the list and never writes it.
  if (op.op === "next") return { list, ...nextOp(list, op.issue, rules) };
  if (op.slice != null) return sliceOp(list, op, rules, now);
  // The owner's pause refuses a start or move before anything (a lost wait card) is written.
  const paused = pauseHoldRefusal(rules);
  if (paused) return { list, error: paused };
  const held = waitHold(list, op, now, rules);
  if (held?.write) writeTasks(held.list);
  if (held) return { list: held.list, error: held.error };
  const res = setFlow(list, op, now, {
    ...rules,
    publishCheck: publishCheckOf(publishDeps),
    // Build → Review waits for the stored client decisions to keep (#76); counted only for that move.
    unlandedCount: (issue) =>
      unlandedCount(issue, {
        readTasks: () => list,
        changeDirFor: (n) => changeDirFor(PROJECT_DIR, n),
      }),
  });
  // Entering Waiting for the owner (a move or a forced budget stop) opens its card in the same write.
  const carded = withWaitCard(res.list, op.issue, now, op._by, undefined, rules);
  if (carded.list !== list) writeTasks(carded.list);
  if (!carded.card) return res;
  const said = `Card ${carded.card} is open for the owner; the issue leaves the wait on the owner's answer there.`;
  return { ...res, list: carded.list, info: res.info ? `${res.info}\n${said}` : said };
}

/** The Publish → Waiting for the proof check of the project at PROJECT_DIR (#131). setFlow calls
 * it only for that move, so gh and git are read then and never for another op. Fails closed.
 * @param {import("./publish-check.js").PublishDeps | undefined} deps
 * @returns {import("./flow-task.js").PublishCheck} */
const publishCheckOf = (deps) => (issue) => {
  try {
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
  return issue
    ? releaseWaitersOf(markObjective(rest, issue, "dropped"), issue)
    : { list: rest, lines: [] };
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
  const key = canonicalIssue(issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const current = open && (open.flow ?? fromLegacyTitle(open.title));
  if (!open || !current)
    return {
      error: `#${issue} has no open flow task: start the flow of the issue first, with the tasks tool op "flow" ({op:"flow", issue:${key ?? issue}}).`,
    };
  const res = fn(current);
  if (!res.state) return { error: res.error ?? `#${key} was not changed: no state came back.` };
  const state = res.state;
  // The title follows the state (it shows "blocked: …"); a design write leaves it as it was.
  const next = list.map((t) =>
    t.id === open.id ? { ...t, flow: state, title: flowTitle(state) } : t,
  );
  writeTasks(next);
  return { state, list: next };
}

/**
 * Op "flow" with `slice`: marks slice n of the issue finished through writeFlowRecord +
 * markSlice (their refusals pass through behind the op "flow" refused: marker). Refused, with nothing written, when
 * the op is not "flow", when `to` comes too, or when `slice` is not a positive integer.
 * With `red: true` it marks the slice red instead (redSliceOp, #83).
 * @param {Task[]} list @param {{ op: string, issue?: string | number, to?: string, slice?: number, red?: boolean, _by?: string }} op
 * @param {import("./flow-task.js").ProjectRules} rules @param {string} now
 * @returns {{ list: Task[], error?: string, info?: string }} */
function sliceOp(list, op, rules, now) {
  const n = op.slice;
  if (op.op !== "flow")
    return {
      list,
      error: `op "${op.op}" refused: "slice" belongs to op "flow" only ({op:"flow", issue:84, slice:2}).`,
    };
  // Op "flow" replies carry the status line of the issue's state when it is readable.
  const line = openFlowLine(list, op.issue, rules);
  /** @param {string} error */
  const refuse = (error) => ({ list, error, ...(line ? { info: line } : {}) });
  if (op.to != null)
    return refuse(
      `op "flow" refused: one call moves the issue OR marks a slice: send them as two calls.`,
    );
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1)
    return refuse(
      `op "flow" refused: slice "${n}" is not a positive integer. Send the slice number, e.g. slice:2.`,
    );
  if (op.red != null && op.red !== true)
    return refuse(`op "flow" refused: "red" is true or absent ({op:"flow", issue:84, slice:2, red:true}).`); // prettier-ignore
  if (op.red === true) return redSliceOp(op, n, rules, now, refuse);
  const res = writeFlowRecord(op.issue ?? "", (flow) => markSlice(flow, n));
  // writeFlowRecord and markSlice speak for every caller; op "flow" marks their refusal itself.
  if ("error" in res) return refuse(`op "flow" refused: ${res.error}`);
  return {
    list: res.list,
    info: `${sliceLine(res.state, n)}\n${flowLine(res.state, false, false, rules)}`,
  };
}

/**
 * Op "flow" with `slice` and `red: true` (#83): counts a red on slice n (markSliceRed), written
 * through writeFlowRecord. The RED_LIMIT-th red of the slice then moves the issue to Waiting for
 * the owner (setFlow) and opens its wait card in that write, the card's note naming the slice.
 * @param {{ issue?: string | number, _by?: string }} op @param {number} n
 * @param {import("./flow-task.js").ProjectRules} rules @param {string} now
 * @param {(error: string) => { list: Task[], error: string }} refuse
 * @returns {{ list: Task[], error?: string, info?: string }} */
function redSliceOp(op, n, rules, now, refuse) {
  const res = writeFlowRecord(op.issue ?? "", (flow) => markSliceRed(flow, n));
  if ("error" in res) return refuse(`op "flow" refused: ${res.error}`);
  const reds = sliceReds(res.state, n);
  const name = sliceName(res.state, n);
  const head = `#${res.state.issue}: ${name} is red (its checks failed in Build): red ${reds} of ${RED_LIMIT}.`;
  if (reds < RED_LIMIT)
    return { list: res.list, info: `${head}\n${flowLine(res.state, false, false, rules)}` };
  const why = `${name[0]?.toUpperCase()}${name.slice(1)} failed its checks ${reds === 2 ? "twice" : `${reds} times`} in Build.`;
  const moved = setFlow(res.list, { issue: op.issue, to: "waiting-owner" }, now, rules);
  if (moved.error) return { list: res.list, error: `${head} ${moved.error}` };
  const carded = withWaitCard(moved.list, op.issue, now, op._by, why, rules);
  writeTasks(carded.list);
  const said = carded.card ? `\nCard ${carded.card} is open for the owner: ${why}` : "";
  return { list: carded.list, info: `${head} ${why}\n${moved.info ?? ""}${said}` };
}

export { openObjective };

/**
 * The human's OBJECTIVE for the session — the standing answer to "what are we here to do".
 * Nothing else in the framework carried it across turns (framework-audit
 * D6-objective-not-durable: each turn re-derived its goal from the freshest receipt, and
 * "close these issues" drifted into three new PRs). It is a task because the board already
 * persists across sessions, is re-read every turn, and is echoed in every tool result —
 * `summarize` prints it FIRST, so the aim re-enters context on every board call without a
 * new subsystem. At most one open: setting again REPLACES the title (same id); `status:"done"`
 * closes it — that close is the session's closure, not the last receipt. owner:"user" keeps it
 * clear of the pruner and every agent task-closer; only the human or the orchestrator ends it.
 * A `tag` (ObjectiveTag) records how the request's issues run; it is checked first (a bad one
 * refuses the whole op), a new one replaces the stored one (marks reset), and a call without
 * one keeps it.
 * @param {Task[]} list @param {{ title?: string, note?: string, status?: string, _by?: string, tag?: unknown }} op @param {string} now
 * @returns {{ list: Task[], error?: string }} */
function setObjective(list, op, now) {
  const checked = op.tag === undefined ? {} : objectiveTag(op.tag);
  if (checked.error) return { list, error: checked.error };
  const tag = checked.tag;
  const open = openObjective(list);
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
  const extra = { ...(note ? { note } : {}), ...(tag ? { tag } : {}) };
  if (open) return { list: list.map((t) => (t.id === open.id ? { ...t, title, ...extra } : t)) };
  const spec = { title, note, owner: "user", status: "in_progress", agent: op._by };
  return { list: [...list, { ...makeTask(list, { ...spec, kind: "objective" }, now), ...extra }] };
}

/** setObjective, written unless refused (a refused op writes nothing).
 * @param {Task[]} list @param {Parameters<typeof setObjective>[1]} op @param {string} now */
function writeObjective(list, op, now) {
  const res = setObjective(list, op, now);
  if (!res.error) writeTasks(res.list);
  return res;
}

/** A whole number above zero. @param {unknown} n @returns {n is number} */
const positiveInt = (n) => Number.isInteger(n) && /** @type {number} */ (n) > 0;

/** An issue number canonicalIssue reads back as itself (1e21 prints "1e+21": refused).
 * @param {unknown} n @returns {n is number} */
const issueNumber = (n) =>
  Number.isSafeInteger(n) && positiveInt(n) && canonicalIssue(n) === String(n);

/** The objective tag from op "objective"'s `tag` input, or why it is refused.
 * @param {unknown} raw @returns {{ tag?: ObjectiveTag, error?: string }} */
function objectiveTag(raw) {
  const t = /** @type {{ shape?: unknown, limit?: unknown, issues?: unknown }} */ (raw ?? {});
  const bad = !["parallel", "serial"].includes(/** @type {string} */ (t.shape))
    ? 'tag.shape must be "parallel" or "serial"'
    : !positiveInt(t.limit)
      ? "tag.limit must be a whole number of 1 or more"
      : !Array.isArray(t.issues) || t.issues.length === 0
        ? "tag.issues must list at least one issue number"
        : !t.issues.every(issueNumber)
          ? "tag.issues must hold issue numbers (whole numbers of 1 or more)"
          : new Set(t.issues).size !== t.issues.length
            ? "tag.issues lists an issue twice"
            : undefined;
  if (bad) {
    const example = '{op:"objective", tag:{shape:"parallel", limit:3, issues:[84, 85, 86]}}';
    return { error: `op "objective" refused: ${bad}. Nothing was written. Example: ${example}` };
  }
  const issues = /** @type {number[]} */ (t.issues).map((issue) => ({ issue }));
  return {
    tag: { shape: /** @type {ObjectiveTag["shape"]} */ (t.shape), limit: Number(t.limit), issues },
  };
}

/** Drop agent-owned `done` tasks at a turn boundary so the board reflects live
 * work instead of a graveyard of completed items. Keeps open tasks and every
 * user-owned to-do (those are the user's to clear) — except a CLOSED objective, which
 * is the session's finished aim, not a to-do. Returns the new list, or
 * null when nothing was pruned (so the caller can skip a redundant broadcast).
 * @returns {Task[] | null} */
export function pruneDoneTasks() {
  const list = readTasks();
  const held = heldWaitCards(list); // a card a wait still names stays (#112 R11e)
  const kept = list.filter(
    (t) => held.has(t.id) || t.status !== "done" || (t.owner !== "agent" && t.kind !== "objective"),
  );
  if (kept.length === list.length) return null;
  writeTasks(kept);
  return kept;
}

/** Add one in_progress agent task bridging a backgrounded worker onto the board;
 * returns the new list plus the created id (so the caller can settle it later).
 * Tagged `agent: "background"` so the straggler sweep never touches a live worker.
 * @param {string} title @param {string | undefined} note @param {string} now
 * @returns {{ list: Task[], id: string }} */
export function addBackgroundTask(title, note, now) {
  const list = readTasks();
  const task = makeTask(
    list,
    { title, note, status: "in_progress", owner: "agent", agent: "background" },
    now,
  );
  list.push(task);
  writeTasks(list);
  return { list, id: task.id };
}

/** Normalize a question title for idempotent matching: trim, lowercase, collapse
 * internal whitespace. The single source of truth for "same question" used by both
 * the addQuestion dedup and the inline-ask block (session.js canUseTool).
 * @param {string} s @returns {string} */
export function normalizeQ(s) {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** Find an already-open (`status !== "done"`) async question whose title matches
 * `title` (normalized). Returns the existing task, or undefined. Lets a second
 * channel coalesce onto the first instead of opening a divergent record.
 * @param {string} title @returns {Task | undefined} */
export function findOpenQuestion(title) {
  const want = normalizeQ(title);
  return readTasks().find(
    (t) => t.kind === "question" && t.status !== "done" && normalizeQ(t.title) === want,
  );
}

/** File an async question onto the board (see mcp__ui__ask / ask-tool.js) as an
 * `owner:"user"` item the user answers inline. owner:"user" keeps it clear of the
 * pruner and the sub-agent task-closers, so it survives until the user answers and
 * the orchestrator relays it — exactly the durability a fire-and-forget worker's
 * question needs. Idempotent: a re-spawned/looping worker filing the same question
 * coalesces onto the open one (refreshing its options) rather than stacking a
 * duplicate (the addPromotion pattern). A preset question (`preset`, `repo`, `issue`, see
 * ui/lib/question-preset.js) coalesces only onto an open one with the same three fields.
 * @param {string} question @param {TaskOption[] | undefined} options
 * @param {string | undefined} agent @param {string} now
 * @param {{ preset?: QuestionPreset, repo?: string, issue?: number }} [preset]
 * @returns {Task[]} */
export function addQuestion(question, options, agent, now, preset) {
  const list = readTasks();
  const fields = presetFields(preset);
  const open = list.find(
    (t) =>
      t.kind === "question" &&
      t.status !== "done" &&
      t.wait !== true && // never a wait card: only the owner's answer changes it (#112 R11)
      normalizeQ(t.title) === normalizeQ(question) &&
      samePreset(t, fields),
  );
  if (open) {
    // Duplicate of a still-open question: refresh options, don't stack a second record.
    const clamped = clampOptions(options);
    if (clamped) open.options = clamped;
    writeTasks(list);
    return list;
  }
  list.push({
    ...makeTask(
      list,
      { title: question, options, owner: "user", status: "pending", agent, kind: "question" },
      now,
    ),
    ...fields,
  });
  writeTasks(list);
  return list;
}

/** Mark `done` every open (not-done) `owner:"agent"` task, optionally scoped to
 * one creating agent. The deterministic close: callers pass the finishing agent's
 * label so only its tasks close (see closeOpenByAgent / the `complete_open` op).
 * With no `agent`, closes ALL open agent tasks (blunt fallback). Always returns
 * the new list so the caller can broadcast + summarize.
 * @param {string} [agent] @returns {Task[]} */
export function closeOpenAgentTasks(agent) {
  // An open flow task is closed only by op "flow" (setFlow), a wait card only by the owner's answer.
  const all = readTasks();
  const held = heldWaitCards(all);
  const list = all.map((t) =>
    t.owner === "agent" &&
    t.status !== "done" &&
    t.kind !== "flow" &&
    !held.has(t.id) &&
    (agent == null || t.agent === agent)
      ? { ...t, status: /** @type {Task["status"]} */ ("done") }
      : t,
  );
  writeTasks(list);
  return list;
}

/** Close a specific agent's open tasks (its scratchpad) — called when that
 * sub-agent finishes (task_notification). Same-label workers running in parallel
 * would close each other's tasks, but the orchestrator forbids backgrounding two
 * workers on the same files and foreground runs serially, so collisions don't
 * arise in practice. @param {string} agent @returns {Task[]} */
export function closeOpenByAgent(agent) {
  return closeOpenAgentTasks(agent);
}

/** Turn-end backstop: mark `done` any open `owner:"agent"` task left by a
 * sub-agent that is no longer running — i.e. a foreground straggler whose
 * task_notification never arrived (hard interrupt/abort). Skips the orchestrator's
 * own board (`agent: "main"`), live background workers (`agent: "background"`),
 * and any sub-agent still listed in `running`. Returns the new list, or null when
 * nothing changed (so the caller can skip a redundant broadcast).
 *
 * "background"-labeled tasks need the extra flag: the subagent-ui-control hook bypasses
 * canUseTool for EVERY sub-agent (foreground included), so its tasks arrive without the
 * `_by` stamp and get attributed to "background" — a hard exclusion here left those stuck
 * in_progress forever. They are swept exactly when NO background worker is live.
 * @param {Set<string>} running labels of sub-agents still in flight
 * @param {boolean} [anyBackgroundLive] a background worker is still in flight (default
 *   true = conservative: keep "background" tasks unless the caller knows none live)
 * @returns {Task[] | null} */
export function closeStragglerTasks(running, anyBackgroundLive = true) {
  const list = readTasks();
  const held = heldWaitCards(list);
  let changed = false;
  const next = list.map((t) => {
    if (
      held.has(t.id) ||
      t.owner !== "agent" ||
      t.status === "done" ||
      t.kind === "flow" ||
      t.agent == null ||
      t.agent === "main"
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
 * @param {Task[]} list @returns {string} */
export function summarize(list) {
  // The objective leads every result — the aim re-enters context on every board call.
  const aim = openObjective(list);
  // A tagged objective lists its issues under it, the same lines as op "next" with no issue.
  const lines =
    objectiveLines(list)
      ?.map((l) => `${l}\n`)
      .join("") ?? "";
  const head = aim ? `OBJECTIVE: ${aim.title}\n${lines}` : "";
  const rest = aim ? list.filter((t) => t.id !== aim.id) : list;
  const open = rest.filter((t) => t.status !== "done");
  const done = rest.length - open.length;
  const base = `${rest.length} task${rest.length === 1 ? "" : "s"} (${done} done).`;
  if (!open.length) return head + (rest.length ? `${base} All closed.` : base);
  const items = open.map((t) => `${t.id} ${t.title} [${t.status}]`).join(", ");
  return `${head}${base} OPEN: ${items}`;
}
