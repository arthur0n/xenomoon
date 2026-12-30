// Per-message bookkeeping on the SDK stream, extracted from session.js (line cap): track
// tool_use→agent, bridge background workers onto the board, deterministically close each
// sub-agent's own tasks when it finishes, surface auto-denials, and sweep stragglers at
// turn end. The mutable maps are explicit dependencies (owned by runSession) — no closure
// state lives here.
import { runningChip, emitRunning, toolTarget } from "./stream.js";
import { SPAWN_TOOLS } from "../../lib/spawn-tools.js";
import { features } from "./feature-port.js";
import { PROJECT_DIR } from "./config.js";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/types.js").RunningAgentWire} RunningChip */
/** @typedef {(obj: OutMsg) => void} Send */

/** Bridge a backgrounded sub-agent onto the persistent board as an in_progress
 * agent task, so background work shows in the right rail (not just the running
 * strip). Only run_in_background spawns are bridged; foreground sub-agents are
 * not (they'd clutter the board). Idempotent per task_id.
 * @param {{ taskId?: string, toolUseId?: string, desc?: string }} t
 * @param {{ bgSpawns: Set<string>, bgBoard: Map<string, string>, send: Send, session?: string }} deps
 */
function bridgeStart(t, { bgSpawns, bgBoard, send, session }) {
  if (!t.taskId || !t.toolUseId || !bgSpawns.has(t.toolUseId) || bgBoard.has(t.taskId)) return;
  const title = (t.desc ?? "background task").slice(0, 200);
  const { list, id } = features().tasks.addBackgroundTask(
    title,
    "background worker",
    new Date().toISOString(),
    session,
  );
  bgBoard.set(t.taskId, id);
  send({ type: "tasks", tasks: list });
}

/** Settle a bridged background task when its worker finishes: completed → mark
 * done (auto-pruned next turn); failed/stopped → remove it.
 * @param {{ taskId?: string, status?: string }} t
 * @param {{ bgBoard: Map<string, string>, send: Send }} deps
 */
function bridgeSettle(t, { bgBoard, send }) {
  if (!t.taskId) return;
  const boardId = bgBoard.get(t.taskId);
  if (!boardId) return;
  bgBoard.delete(t.taskId);
  const now = new Date().toISOString();
  const list =
    t.status === "completed"
      ? features().tasks.applyOp({ op: "update", id: boardId, status: "done" }, now)
      : features().tasks.applyOp({ op: "remove", id: boardId }, now);
  send({ type: "tasks", tasks: list });
}

/** Close a finished, failed or stopped sub-agent's own open tasks (its scratchpad) by its id:
 * a task's agentId is the helper's agent_id, which the SDK gives as the task_id of its task
 * events (sdk.d.ts SDKAssistantMessage.agent_id), never by its type label (#270: the hook labels
 * every helper's task "background"). Also when no chip was seen for it. task_notification
 * fires for foreground AND background sub-agents, so this is deterministic — no LLM
 * cooperation needed. @param {string | undefined} taskId
 * @param {{ runningByTask: Map<string, RunningChip>, send: Send }} deps */
function settleAgentTasks(taskId, { runningByTask, send }, status = "") {
  if (!taskId) return;
  const chip = runningByTask.get(taskId);
  runningByTask.delete(taskId);
  // Background hand-back: instant banner — the Hive's next streamed token can lag by seconds.
  const note = `⇠ ${chip?.label} finished (${status}) — result handed to the Hive…`;
  if (chip?.label && chip.background && status) send({ type: "status", text: note });
  const list = features().tasks.closeOpenByAgent(undefined, taskId);
  if (list) send({ type: "tasks", tasks: list });
}

/** Turn-end backstop: close any open sub-agent task whose owner is no longer
 * running — a foreground straggler whose task_notification never arrived (e.g. a
 * hard interrupt). Live sub-agents (incl. background workers), the
 * orchestrator's own cross-turn board and every task with a helper's id are preserved
 * (the store skips those: #270, another session's helper is not in this map).
 * @param {{ runningByTask: Map<string, RunningChip>, send: Send, session?: string }} deps */
function sweepStragglers({ runningByTask, send, session }) {
  const chips = [...runningByTask.values()];
  const list = features().tasks.closeStragglerTasks(
    new Set(chips.map((v) => v.label)),
    chips.some((v) => v.background),
    session,
  );
  if (list) send({ type: "tasks", tasks: list });
}

// tool_use_id → short human-readable target (file path / notebook / command), so a later
// permission_denied can say WHAT was denied, not just which tool — the SDK's denied
// message carries no tool_input, but the tool_use crossed this stream first. Module-level
// with a FIFO cap: ids are globally unique (no cross-session collision) and the bound
// keeps a long session from leaking.
/** @type {Map<string, string>} */
const targetByTool = new Map();
const TARGET_CAP = 500;

/** Where the agent that raised a call was started: "fg" (the main session, or a chain of
 * foreground spawns from it), "bg" (a run_in_background spawn, or anything under one), "unknown"
 * (its parent spawn was never seen). @typedef {"fg" | "bg" | "unknown"} Ancestry */

// tool_use id → Ancestry of the agent that raised it: from its assistant message's
// parent_tool_use_id (the Agent call that started it, sdk.d.ts SDKAssistantMessage). Same
// module-level FIFO bound as targetByTool, for the same reason.
/** @type {Map<string, Ancestry>} */
const ancestryByTool = new Map();

// Spawn id (an Agent/Task call, or any run_in_background call) → the Ancestry of the agent it
// starts. Kept apart from the per-call cache above: a spawn's children can outnumber that bound,
// and a child must still read its parent's ancestry. Spawns are few, so the bound is wide; an
// evicted spawn reads "unknown", which the design gate refuses (fails closed).
/** @type {Map<string, Ancestry>} */
const spawnAncestry = new Map();
const SPAWN_CAP = 10000;

// The spawn marks outlive a server restart (#214): an agent resumed with SendMessage after one
// still reads its parent's mark. Saved to <project>/.xenomoon/spawn-marks.json (newest MARKS_CAP,
// written only here: an agent's edit of it is refused, ui/lib/project-paths.js) and read once,
// before the first read or write of the map: saved marks first, new ones over them. A bad file is
// ignored, so a parent it held reads "unknown" (fails closed).
const MARKS_FILE = path.join(PROJECT_DIR, ".xenomoon", "spawn-marks.json");
const MARKS_CAP = 2000;
/** @type {ReadonlySet<string>} */
const ANCESTRIES = new Set(["fg", "bg", "unknown"]);
let marksLoaded = false;

/** The saved marks, or none when the file is missing or bad. @returns {[string, Ancestry][]} */
function readSavedMarks() {
  try {
    const raw = /** @type {unknown} */ (JSON.parse(readFileSync(MARKS_FILE, "utf8")));
    if (!Array.isArray(raw)) return [];
    /** @type {[string, Ancestry][]} */
    const marks = [];
    for (const e of /** @type {unknown[]} */ (raw)) {
      if (!Array.isArray(e) || e.length !== 2) continue;
      /** @type {unknown[]} */
      const pair = e;
      const [id, a] = pair;
      if (typeof id === "string" && typeof a === "string" && ANCESTRIES.has(a))
        marks.push([id, /** @type {Ancestry} */ (a)]);
    }
    return marks;
  } catch {
    return [];
  }
}

/** Read the saved marks into the map once: saved first, any mark already in memory over them. */
function loadMarks() {
  if (marksLoaded) return;
  marksLoaded = true;
  const current = [...spawnAncestry];
  spawnAncestry.clear();
  for (const [id, a] of [...readSavedMarks(), ...current]) {
    spawnAncestry.delete(id);
    spawnAncestry.set(id, a);
  }
  while (spawnAncestry.size > SPAWN_CAP) evictOldest(spawnAncestry, SPAWN_CAP);
}

/** Save the newest MARKS_CAP marks (temp file + rename). A failed write is ignored: the marks
 * then only live in memory, as before #214. */
function saveMarks() {
  const tmp = `${MARKS_FILE}.${process.pid}.tmp`;
  try {
    mkdirSync(path.dirname(MARKS_FILE), { recursive: true });
    writeFileSync(tmp, JSON.stringify([...spawnAncestry].slice(-MARKS_CAP)));
    renameSync(tmp, MARKS_FILE);
  } catch {
    // best effort
  }
}

/** Drop the oldest entry of an insertion-ordered Map/Set once it passes its cap.
 * @param {Map<string, unknown> | Set<string>} store */
function evictOldest(store, cap = TARGET_CAP) {
  if (store.size <= cap) return;
  const oldest = store.keys().next().value;
  if (oldest !== undefined) store.delete(oldest);
}

/** The ancestry of the agent that raised this tool call (read by the permission layer);
 * "unknown" for a call this stream never saw. @param {string} toolUseId @returns {Ancestry} */
export function ancestryOf(toolUseId) {
  return ancestryByTool.get(toolUseId) ?? "unknown";
}

/** Whether the agent that raised this tool call was started in the background.
 * @param {string} toolUseId */
export function isBackgroundTool(toolUseId) {
  return ancestryOf(toolUseId) === "bg";
}

/** The ancestry of an agent started by `parent`. No parent is the main session itself ("fg") only
 * when the message names no sub-agent type; a sub-agent's message without a parent is "unknown".
 * @param {string | null | undefined} parent @param {string | undefined} subagentType
 * @returns {Ancestry} */
function parentAncestry(parent, subagentType) {
  if (!parent) return subagentType ? "unknown" : "fg";
  return spawnAncestry.get(parent) ?? ancestryByTool.get(parent) ?? "unknown";
}

/** Remember a tool_use's denial-display target (path first, else the command).
 * @param {string} id
 * @param {{ file_path?: string, notebook_path?: string, command?: string } | undefined} inp */
function rememberTarget(id, inp) {
  const target = toolTarget(inp);
  if (!target) return;
  targetByTool.set(id, target.slice(0, 160));
  evictOldest(targetByTool);
}

/** Record each tool_use → the agent that raised it (so canUseTool can label
 * concurrent approvals), its denial-display target, whether that agent runs in the
 * background, and note which spawns are backgrounded.
 * @param {import("@anthropic-ai/claude-agent-sdk").SDKAssistantMessage} message
 * @param {{ agentByTool: Map<string, string>, bgSpawns: Set<string> }} deps */
function trackToolUses(message, { agentByTool, bgSpawns }) {
  loadMarks();
  const label = message.subagent_type ?? "main";
  const parent = message.parent_tool_use_id;
  const ancestry = parentAncestry(parent, message.subagent_type);
  for (const b of message.message?.content ?? []) {
    if (b.type === "tool_use" && b.id) {
      agentByTool.set(b.id, label);
      ancestryByTool.set(b.id, ancestry);
      evictOldest(ancestryByTool);
      const inp =
        /** @type {{ run_in_background?: boolean, file_path?: string, notebook_path?: string, command?: string } | undefined} */ (
          b.input
        );
      if (inp?.run_in_background || SPAWN_TOOLS.has(b.name)) {
        spawnAncestry.set(b.id, inp?.run_in_background ? "bg" : ancestry);
        evictOldest(spawnAncestry, SPAWN_CAP);
        saveMarks();
      }
      if (inp?.run_in_background) bgSpawns.add(b.id);
      rememberTarget(b.id, inp);
    }
  }
}

/** Surface an SDK headless/auto-deny to the browser. When a backgrounded
 * (headless) sub-agent calls a tool that needs an interactive decision, the SDK
 * can't reach our canUseTool approver and auto-denies — see SDKPermissionDeniedMessage,
 * decision_reason_type "asyncAgent". Without this it dies as a silent is_error
 * deep in a sub-agent transcript; here it becomes a visible activity-log row (and
 * a banner for background denials) so the friction is identifiable, not silent.
 * @param {import("@anthropic-ai/claude-agent-sdk").SDKPermissionDeniedMessage} message
 * @param {{ agentByTool: Map<string, string>, send: Send }} deps */
function surfaceDenial(message, { agentByTool, send }) {
  // A backgrounded worker's tool_use may not be in agentByTool (it runs detached,
  // so its assistant messages don't all cross the parent stream) — fall back to a
  // "background" label rather than mislabeling the denial as the orchestrator.
  const background = message.decision_reason_type === "asyncAgent";
  const agent = agentByTool.get(message.tool_use_id) ?? (background ? "background" : "main");
  send({
    type: "permission_denied",
    toolName: message.tool_name,
    agent,
    // WHAT was denied (file path / command), when its tool_use crossed this stream —
    // a detached background worker's may not have, so the field is best-effort.
    target: targetByTool.get(message.tool_use_id),
    reason: message.decision_reason_type,
    background,
  });
}

/** Per-message bookkeeping on the SDK stream: track tool_use→agent, bridge
 * background workers onto the board, deterministically close each sub-agent's own
 * tasks when it finishes, surface auto-denials, and sweep stragglers at turn end.
 * @param {import("@anthropic-ai/claude-agent-sdk").SDKMessage} message
 * @param {{ agentByTool: Map<string, string>, bgSpawns: Set<string>, bgBoard: Map<string, string>, runningByTask: Map<string, RunningChip>, send: Send, session?: () => string | null }} deps
 *   `session`: the session's SDK id (#327): a bridged worker's task is its own, and the sweep
 *   closes only its own stragglers
 */
export function trackMessage(message, deps) {
  const { agentByTool, bgSpawns, bgBoard, runningByTask, send } = deps;
  const session = deps.session?.() ?? undefined;
  if (message.type === "assistant") {
    trackToolUses(message, { agentByTool, bgSpawns });
  } else if (message.type === "system" && message.subtype === "task_started") {
    // Record this sub-agent as live (label + display fields): settleAgentTasks closes its
    // tasks on notification, and the running snapshot carries it to the strip.
    if (message.task_id) {
      runningByTask.set(message.task_id, runningChip(message, bgSpawns));
      emitRunning(runningByTask, send);
    }
    bridgeStart(
      { taskId: message.task_id, toolUseId: message.tool_use_id, desc: message.description },
      { bgSpawns, bgBoard, send, session },
    );
  } else if (message.type === "system" && message.subtype === "task_notification") {
    bridgeSettle({ taskId: message.task_id, status: message.status }, { bgBoard, send });
    settleAgentTasks(message.task_id, { runningByTask, send }, message.status);
    emitRunning(runningByTask, send);
  } else if (message.type === "system" && message.subtype === "permission_denied") {
    surfaceDenial(message, { agentByTool, send });
  } else if (message.type === "result") {
    sweepStragglers({ runningByTask, send, session });
  }
}

/** Session-teardown settle: when the SDK stream ends or errors (the whole CLI
 * subprocess — and thus every in-flight background worker — is gone), remove each
 * bridged background board task and close each still-running sub-agent's tasks by its id, so
 * the board doesn't keep a dead worker as in_progress forever.
 * @param {{ bgBoard: Map<string, string>, runningByTask: Map<string, RunningChip>, send: Send }} deps */
export function settleAllBackground({ bgBoard, runningByTask, send }) {
  for (const taskId of [...bgBoard.keys()]) {
    bridgeSettle({ taskId, status: "stopped" }, { bgBoard, send });
  }
  for (const taskId of [...runningByTask.keys()]) {
    settleAgentTasks(taskId, { runningByTask, send });
  }
}
