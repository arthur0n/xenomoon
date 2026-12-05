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
import { DONE, canonicalIssue, fromLegacyTitle } from "./flow-machine.js";
import {
  OWNERS,
  STATUSES,
  findOpenFlow,
  flowIssueOf,
  flowLine,
  isOpenFlow,
  makeTask,
  openFlowLine,
  setFlow,
} from "./flow-task.js";
import { markSlice, sliceLine } from "./design-record.js";
import { clampOptions, presetFields, samePreset } from "../../../lib/question-preset.js";
import {
  SETUP_QUESTIONS,
  proposeWays,
  readWaysOfWorking,
  writeWaysOfWorking,
} from "../../../lib/ways-of-working.js";
import { projectBranchFacts } from "../../../lib/git-branches.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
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

/** Who asked for a board mutation. `by: "owner"` is passed ONLY by the browser board handler
 * (session-client-messages.js): the owner's click is the one path allowed to remove an open
 * flow task. Every other caller passes nothing and is treated as not the owner.
 * @typedef {{ by?: "owner" }} OpOrigin */

/**
 * Apply one mutation and persist. Returns the new list (caller broadcasts it).
 * Unknown ids are ignored so a stale UI click can't throw.
 * @param {{ op: string, title?: string, owner?: string, note?: string, status?: string, id?: string, _by?: string, answer?: string, tasks?: Array<{ title?: string, owner?: string, note?: string }> }} op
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

/**
 * Op "next": where `issue` is in the flow, whether the orchestrator may stop there and the
 * moves it may make (flowLine). Read-only: the caller never writes the board for it.
 * @param {Task[]} list @param {string | number | undefined} issue
 * @returns {{ error?: string, info?: string }} */
function nextOp(list, issue) {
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
    return { info: flowLine(state, false, false) };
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
 * @param {{ op: string, title?: string, owner?: string, note?: string, status?: string, id?: string, _by?: string, answer?: string, issue?: string | number, to?: string, slice?: number, tasks?: Array<{ title?: string, owner?: string, note?: string }> }} op
 * @param {string} now
 * @param {OpOrigin} [origin] default: not the owner
 * @returns {{ list: Task[], error?: string, info?: string }}
 */
export function applyTaskOp(op, now, origin = {}) {
  let list = readTasks();
  // Read-only: op "next" answers from the list and never writes it.
  if (op.op === "next") return { list, ...nextOp(list, op.issue) };
  if (op.slice != null) return sliceOp(list, op);
  if (op.op === "flow") {
    const res = setFlow(list, op, now);
    if (res.list !== list) writeTasks(res.list);
    return res;
  }
  const refused = flowGuard(list, op, origin) ?? presetGuard(list, op, origin);
  if (refused) return { list, error: refused };
  if (op.op === "objective") {
    list = setObjective(list, op, now);
  } else if (op.op === "add") {
    const specs = Array.isArray(op.tasks) ? op.tasks : [op];
    for (const spec of specs) {
      // `_by` (the creating agent) rides on the top-level op — inject it into
      // every spec, including each entry of a batch add, for closeOpenByAgent.
      const task = makeTask(list, { ...spec, agent: op._by }, now);
      list.push(task);
    }
  } else if (op.op === "update") {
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
    if (op.answer != null) {
      const res = recordSetupAnswer(list, op.id);
      writeTasks(res.list);
      return res;
    }
  } else if (op.op === "remove") {
    list = list.filter((t) => t.id !== op.id);
  }
  writeTasks(list);
  return { list };
}

/** @typedef {"way" | "go-live"} SetupPreset */

/** The setup option an answer names (its exact label), or undefined.
 * @param {SetupPreset} preset @param {string | undefined} answer */
const setupOption = (preset, answer) =>
  SETUP_QUESTIONS[preset].options.find((o) => o.label === answer);

/** The newest answered question task of a setup preset (latest `created`; on a tie, the later
 * one in the list). @param {Task[]} list @param {SetupPreset} preset @returns {Task | undefined} */
function newestAnswered(list, preset) {
  /** @type {Task | undefined} */
  let best;
  for (const t of list) {
    if (t.kind !== "question" || t.preset !== preset || t.answer == null) continue;
    if (!best || String(t.created) >= String(best.created)) best = t;
  }
  return best;
}

/** What answering a setup question does to the waysOfWorking block, as one line (undefined:
 * nothing to say yet). Writes the block through its one writer once both setup questions have a
 * valid newest answer; an existing block is never overwritten here.
 * @param {Task[]} list @param {SetupPreset} preset @param {string | undefined} answer
 * @returns {string | undefined} */
function setupOutcome(list, preset, answer) {
  if (!setupOption(preset, answer)) {
    const labels = SETUP_QUESTIONS[preset].options.map((o) => `"${o.label}"`).join(", ");
    return `Not recorded: the answer is not one of the options (${labels}). Ask again with the ask tool, kind "${preset}", and pick an option button.`;
  }
  const existing = readWaysOfWorking(PROJECT_DIR);
  if (existing)
    return `Not recorded: the project already records its way of working (${existing.way}, go live "${existing.goLive}"); it is kept.`;
  const way = setupOption("way", newestAnswered(list, "way")?.answer)?.id;
  const goLive = setupOption("go-live", newestAnswered(list, "go-live")?.answer)?.id;
  if (!way || !goLive) return undefined;
  let facts;
  try {
    facts = projectBranchFacts(PROJECT_DIR);
  } catch (e) {
    return `Not recorded: ${e instanceof Error ? e.message : String(e)}`;
  }
  const { branch, branches, why } = facts;
  if (!branch) return `Not recorded: ${why}.`;
  const block = proposeWays({ way, branch, deployWorkflows: [], branches, goLive });
  if (!block || !writeWaysOfWorking(PROJECT_DIR, block))
    return `Not recorded: way "${way}" with main \`${branch}\` is not a valid block (branch names: letters, digits and / . _ - only; develop not main), or .xenomoon/settings.json could not be written.`;
  return `Recorded: way of working "${block.way}", main \`${block.main}\`${block.develop ? `, develop \`${block.develop}\`` : ""}, go live "${block.goLive}" → .xenomoon/settings.json.`;
}

/** After an answer: a `way` or `go-live` preset task records into the waysOfWorking block (see
 * setupOutcome); the outcome goes on the task's note (the board shows it) and to the log.
 * @param {Task[]} list @param {string | undefined} id @returns {{ list: Task[], info?: string }} */
function recordSetupAnswer(list, id) {
  const task = list.find((t) => t.id === id);
  const preset = task?.preset;
  if (task?.kind !== "question" || (preset !== "way" && preset !== "go-live")) return { list };
  const info = setupOutcome(list, preset, task.answer);
  // No outcome yet: drop an earlier answer's outcome, so the note never reports a stale one.
  const { note: _stale, ...rest } = task;
  if (!info) return { list: list.map((t) => (t === task ? rest : t)) };
  console.log(`tasks: ${task.id} (${preset}) — ${info}`);
  return { list: list.map((t) => (t === task ? { ...rest, note: info.slice(0, 500) } : t)), info };
}

/**
 * The one writer of `flow.design` and `flow.attack`: reads the list, hands the FlowState of
 * the issue's OPEN flow task to `fn` (a design-record.js function), and on `{ state }` writes
 * that task back with `flow: state`, every other field untouched. On `{ error }`, or when the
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
  const next = list.map((t) => (t.id === open.id ? { ...t, flow: state } : t));
  writeTasks(next);
  return { state, list: next };
}

/**
 * Op "flow" with `slice`: marks slice n of the issue finished through writeFlowRecord +
 * markSlice (their refusals pass through behind the op "flow" refused: marker). Refused, with nothing written, when
 * the op is not "flow", when `to` comes too, or when `slice` is not a positive integer.
 * @param {Task[]} list @param {{ op: string, issue?: string | number, to?: string, slice?: number }} op
 * @returns {{ list: Task[], error?: string, info?: string }} */
function sliceOp(list, op) {
  const n = op.slice;
  if (op.op !== "flow")
    return {
      list,
      error: `op "${op.op}" refused: "slice" belongs to op "flow" only ({op:"flow", issue:84, slice:2}).`,
    };
  // Op "flow" replies carry the status line of the issue's state when it is readable.
  const line = openFlowLine(list, op.issue);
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
  const res = writeFlowRecord(op.issue ?? "", (flow) => markSlice(flow, n));
  // writeFlowRecord and markSlice speak for every caller; op "flow" marks their refusal itself.
  if ("error" in res) return refuse(`op "flow" refused: ${res.error}`);
  return {
    list: res.list,
    info: `${sliceLine(res.state, n)}\n${flowLine(res.state, false, false)}`,
  };
}

/** The one open objective, if the session has one. @param {Task[]} list @returns {Task | undefined} */
export const openObjective = (list) =>
  list.find((t) => t.kind === "objective" && t.status !== "done");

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
 * @param {Task[]} list @param {{ title?: string, note?: string, status?: string, _by?: string }} op @param {string} now
 * @returns {Task[]} */
function setObjective(list, op, now) {
  const open = openObjective(list);
  if (op.status === "done") {
    return open ? list.map((t) => (t.id === open.id ? { ...t, status: "done" } : t)) : list;
  }
  const title = op.title != null ? String(op.title).slice(0, 200) : open?.title;
  if (!title) return list;
  const note = op.note != null ? String(op.note).slice(0, 500) : open?.note;
  if (open)
    return list.map((t) => (t.id === open.id ? { ...t, title, ...(note ? { note } : {}) } : t));
  return [
    ...list,
    makeTask(
      list,
      { title, note, owner: "user", status: "in_progress", agent: op._by, kind: "objective" },
      now,
    ),
  ];
}

/** Drop agent-owned `done` tasks at a turn boundary so the board reflects live
 * work instead of a graveyard of completed items. Keeps open tasks and every
 * user-owned to-do (those are the user's to clear) — except a CLOSED objective, which
 * is the session's finished aim, not a to-do. Returns the new list, or
 * null when nothing was pruned (so the caller can skip a redundant broadcast).
 * @returns {Task[] | null} */
export function pruneDoneTasks() {
  const list = readTasks();
  const kept = list.filter(
    (t) => t.status !== "done" || (t.owner !== "agent" && t.kind !== "objective"),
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
  // An open flow task is closed only by op "flow" (setFlow), never by a run's close-out.
  const list = readTasks().map((t) =>
    t.owner === "agent" &&
    t.status !== "done" &&
    t.kind !== "flow" &&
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
  let changed = false;
  const next = list.map((t) => {
    if (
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
  const head = aim ? `OBJECTIVE: ${aim.title}\n` : "";
  const rest = aim ? list.filter((t) => t.id !== aim.id) : list;
  const open = rest.filter((t) => t.status !== "done");
  const done = rest.length - open.length;
  const base = `${rest.length} task${rest.length === 1 ? "" : "s"} (${done} done).`;
  if (!open.length) return head + (rest.length ? `${base} All closed.` : base);
  const items = open.map((t) => `${t.id} ${t.title} [${t.status}]`).join(", ");
  return `${head}${base} OPEN: ${items}`;
}
