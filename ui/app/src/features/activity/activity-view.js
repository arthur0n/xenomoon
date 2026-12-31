// Pure rules behind the React activity log and running strip: plain data in, plain data out, no
// DOM and no React. The
// components hold the chip/agent picks and timers and call these.
import { agentLabel, agentInitial, agentRole } from "../../core/agents.js";
import { shortenPath } from "../../core/paths.js";
import { isPublishTask } from "../../core/reducer.running.js";

/** @typedef {import("../../../../lib/types.js").LogEntry} LogEntry */
/** @typedef {import("../../core/state.js").RunningAgent} RunningAgent */
/** @typedef {{ name: string, title: string, sigil: string, role: string }} AgentTag */
/** @typedef {{ className: string, text: string | undefined, color: string | undefined }} VerbPill */
/** @typedef {{ className: string, kind: string, agents: string, who: AgentTag[], spawn: boolean,
 *   text?: string, pill?: VerbPill | null, detail?: string }} LogRowView */

/** How long the strip waits for task_notification after a stop before dropping the chip. */
export const STOP_FALLBACK_MS = 4000;
/** A chip older than this is force-dropped. */
export const MAX_CHIP_AGE_MS = 30 * 60 * 1000;

/** The agent tag of a log row (color painted by the component).
 * @param {string} name @returns {AgentTag} */
export const agentTag = (name) => ({
  name,
  title: agentLabel(name),
  sigil: agentInitial(name),
  role: agentRole(name),
});

/** The clock text, with the clock as a parameter. @param {Date} d @returns {string} */
export function timeText(d) {
  let h = d.getHours();
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `${two(h)}:${two(d.getMinutes())}:${two(d.getSeconds())} ${ampm}`;
}

/** What one log row shows. The `who` list is one tag, or for a spawn
 * the parent then the child (the component puts the " ▸ " arrow between them).
 * @param {LogEntry} entry @param {import("../../core/paths.js").PathFolders} [folders] - the
 * project and install folders @returns {LogRowView} */
export function logRowView(entry, folders) {
  const spawn = entry.kind === "spawn";
  const base = {
    className: "log-row is-new" + (entry.kind === "say" ? " say" : "") + (spawn ? " spawn" : ""),
    kind: entry.kind,
    agents: [entry.agent, entry.child].filter(Boolean).join(" "),
    who: spawn ? [agentTag(entry.agent), agentTag(entry.child ?? "")] : [agentTag(entry.agent)],
    spawn,
  };
  if (entry.kind === "say") return { ...base, text: entry.text };
  // A pill that merely restates the agent's role is noise.
  const redundant =
    typeof entry.verb === "string" &&
    entry.verb !== "" &&
    agentRole(entry.agent).toLowerCase().includes(entry.verb.toLowerCase());
  const pill = redundant
    ? null
    : { className: `verb-pill verb-${entry.kind}`, text: entry.verb, color: entry.color };
  return { ...base, pill, detail: shortenPath(entry.detail, folders) };
}

/** @typedef {(kind: string) => boolean} KindFilter */
const FILE_KINDS = ["read", "edit", "write"];
/** Exclude-list for tools on purpose: row kinds are open.
 * @type {Record<string, KindFilter>} */
const FILTERS = {
  all: () => true,
  tools: (kind) => !["say", ...FILE_KINDS].includes(kind),
  files: (kind) => FILE_KINDS.includes(kind),
};

/** The kind filter of a chip key; unknown keys fall back to all.
 * @param {string | null | undefined} key @returns {KindFilter} */
export const filterFor = (key) => FILTERS[key ?? "all"] ?? FILTERS.all ?? (() => true);

/** A row shows when the chip AND the picked agent ("" = all) accept it.
 * @param {string | null | undefined} chipKey @param {string} agent
 * @param {{ kind: string, agents: string }} row @returns {boolean} */
export function rowVisible(chipKey, agent, row) {
  if (!filterFor(chipKey)(row.kind)) return false;
  return !agent || row.agents.split(" ").includes(agent);
}

/** The agent picklist: agents seen in the log, first-seen order, agent then child per entry.
 * @param {readonly LogEntry[]} log @returns {{ value: string, label: string }[]} */
export function agentOptions(log) {
  /** @type {Set<string>} */
  const seen = new Set();
  for (const e of log) {
    for (const a of [e.agent, e.child]) if (a) seen.add(a);
  }
  return [...seen].map((value) => ({ value, label: agentRole(value) }));
}

/** Elapsed text. @param {number} seconds @returns {string} */
export function fmt(seconds) {
  const m = Math.floor(seconds / 60);
  return m ? `${m}m ${seconds % 60}s` : `${seconds}s`;
}

/** Drop chips past MAX_CHIP_AGE_MS; the same array when nothing is stale. A publish's line stays
 * as long as the server lists it (a publish may run longer, #345).
 * @param {RunningAgent[]} running @param {number} now @returns {RunningAgent[]} */
export function sweepStale(running, now) {
  const kept = running.filter((r) => isPublishTask(r.taskId) || now - r.started < MAX_CHIP_AGE_MS);
  return kept.length === running.length ? running : kept;
}

/** The stop message for a chip, or null when it is already stopping or has no task id.
 * @param {RunningAgent} r @returns {{ message: { type: "stop_task", taskId: string }, taskId: string } | null} */
export function stopRequest(r) {
  if (r.stopping || !r.taskId) return null;
  return { message: { type: "stop_task", taskId: r.taskId }, taskId: r.taskId };
}

/** Mark one chip stopping; the others keep their reference.
 * @param {RunningAgent[]} running @param {string} id @returns {RunningAgent[]} */
export const markStopping = (running, id) =>
  running.map((x) => (x.id === id ? { ...x, stopping: true } : x));

/** The fallback removal after STOP_FALLBACK_MS; the same array when the task is gone.
 * @param {RunningAgent[]} running @param {string} taskId @returns {RunningAgent[]} */
export const dropTask = (running, taskId) =>
  running.some((x) => x.taskId === taskId) ? running.filter((x) => x.taskId !== taskId) : running;

/** What a running chip shows; the description with the folders cut out (shortenPath).
 * @param {RunningAgent} r @param {import("../../core/paths.js").PathFolders} [folders]
 * @returns {{ label: string, desc: string, stopping: boolean, canStop: boolean, stopTitle: string }} */
export const chipView = (r, folders = {}) => ({
  label: isPublishTask(r.taskId) ? "Publish" : agentLabel(r.label),
  stopTitle: isPublishTask(r.taskId) ? "Stop this publish" : "Stop this background agent",
  desc: shortenPath(r.desc, folders),
  stopping: Boolean(r.stopping),
  canStop: Boolean(r.background && r.taskId && !r.stopping),
});
