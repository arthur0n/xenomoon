// A session holds its own tasks (#327): the store's side of ui/lib/task-reach.js. A session is
// named by its SDK session id; open means in the registry by that id (isLiveId). Pure list code
// beside the store (tasks-store.js), which reads and writes the board.
import { isLiveId } from "../../core/registry.js";
import { inReach } from "../../../lib/task-reach.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** Is `t` in reach of session `session` (inReach, with the registry's open sessions).
 * @param {Task} t @param {string | undefined} session @returns {boolean} */
export const reachable = (t, session) => inReach(t, session, isLiveId);

/** The tasks of `list` in reach of `session`. @param {Task[]} list @param {string | undefined} session */
export const inReachOf = (list, session) => list.filter((t) => reachable(t, session));

/** Does a session's clean-up (close-all, the straggler sweep, the done-task prune) leave `t` alone:
 * a persistent task, or one out of the session's reach (#327).
 * @param {Task} t @param {string | undefined} session @returns {boolean} */
export const leftAlone = (t, session) => t.persistent === true || !reachable(t, session);

/** Does the done-task prune of `session` drop `t`: a done agent task or a closed goal, not left
 * alone (leftAlone). A user-owned to-do stays: the owner clears it.
 * @param {Task} t @param {string | undefined} session @returns {boolean} */
export const prunable = (t, session) =>
  t.status === "done" && (t.owner === "agent" || t.kind === "objective") && !leftAlone(t, session);

/** Why an agent's op "update" or "remove" of task `op.id` is refused, or undefined: a task of
 * another session (out of reach), or the removal of a persistent task (it may only finish it).
 * The owner and a call with no session pass. A goal has its own check (goalRefusal).
 * @param {Task[]} list @param {{ op: string, id?: string }} op
 * @param {{ by?: "owner", session?: string }} origin @returns {string | undefined} */
export function reachRefusal(list, op, origin) {
  if (origin.by === "owner" || !origin.session || (op.op !== "update" && op.op !== "remove"))
    return undefined;
  const t = list.find((x) => x.id === op.id);
  if (!t || t.kind === "objective") return undefined;
  if (!reachable(t, origin.session))
    return `op "${op.op}" refused: ${t.id} is a task of another session; a session changes and closes only its own tasks and the persistent ones.`; // prettier-ignore
  if (op.op === "remove" && t.persistent)
    return `op "remove" refused: ${t.id} is persistent; an agent may finish it ({op:"update", id:"${t.id}", status:"done"}), only the owner removes it or takes its pin off.`; // prettier-ignore
  return undefined;
}

/** The owner's pin (`persistent` true) or unpin (false) of a task (#327): pinned, every session
 * sees it; unpinned, it goes back to its session, else to `fallback` (the session whose page or
 * agent unpinned it). A goal, a question and a flow are never pinned.
 * @param {Task} t @param {boolean | undefined} persistent @param {string | undefined} fallback
 * @returns {Task} */
export function withPin(t, persistent, fallback) {
  if (persistent === undefined || t.kind) return t;
  if (persistent) return { ...t, persistent: true };
  const { persistent: _drop, ...rest } = t;
  const session = rest.session ?? fallback;
  return session ? { ...rest, session } : rest;
}

/** What a session-id rewrite gives for one id: the same id (kept), another id (moved), or
 * undefined (the mark is dropped). @typedef {(id: string) => string | undefined} IdMap */

/** `obj` with its `key` field, when it holds a session id, rewritten by `map`; the same object
 * when nothing changes. @template {object} O @param {O} obj @param {string} key @param {IdMap} map
 * @returns {O} */
function remapField(obj, key, map) {
  const rec = /** @type {Record<string, unknown>} */ (obj);
  const id = rec[key];
  if (typeof id !== "string") return obj;
  const next = map(id);
  if (next === id) return obj;
  const { [key]: _old, ...rest } = rec;
  return /** @type {O} */ (next === undefined ? rest : { ...rest, [key]: next });
}

/** `t` with every session id the board stores rewritten by `map` (#327); the same object when
 * nothing changes. The one list of those places: a task's or goal's `session`, a question's
 * `askedBy`, a flow's holder (`flow.session`), the session an Other answer on its wait went to
 * (`flow.wait.other.session`) and the session that last started its proof (`flow.proofRun.session`).
 * @param {Task} t @param {IdMap} map @returns {Task} */
export function remapSessions(t, map) {
  const next = remapField(remapField(t, "session", map), "askedBy", map);
  const f = t.flow;
  if (!f) return next;
  let flow = remapField(f, "session", map);
  const other = f.wait?.other;
  const movedOther = other && remapField(other, "session", map);
  if (f.wait && movedOther && movedOther !== other) flow = { ...flow, wait: { ...f.wait, other: movedOther } }; // prettier-ignore
  const run = f.proofRun && remapField(f.proofRun, "session", map);
  if (run && run !== f.proofRun) flow = { ...flow, proofRun: run };
  return flow === f ? next : { ...next, flow };
}

/** `list` rewritten by remapSessions, and whether anything changed.
 * @param {Task[]} list @param {IdMap} map @returns {{ list: Task[], changed: boolean }} */
function remapList(list, map) {
  let changed = false;
  const next = list.map((t) => {
    const r = remapSessions(t, map);
    if (r !== t) changed = true;
    return r;
  });
  return { list: next, changed };
}

/** `list` with every mark of a session that `drop` names removed: that session's tasks, goal,
 * questions and issues become shared. @param {Task[]} list @param {(s: string) => boolean} drop
 * @returns {{ list: Task[], changed: boolean }} */
export const forgetSessions = (list, drop) => remapList(list, (s) => (drop(s) ? undefined : s));

/** `list` with every mark of session `from` moved to `to` (#327): the SDK named a resumed chat
 * with a new id, and its tasks, goal, questions, issues, answered waits and proof runs stay with it.
 * @param {Task[]} list @param {string} from @param {string} to
 * @returns {{ list: Task[], changed: boolean }} */
export const moveSessionMarks = (list, from, to) => remapList(list, (s) => (s === from ? to : s));

/** `list` after chat `id` was deleted (#327): its agent tasks and its goal go, never a persistent
 * task, a to-do of the owner, an issue or a card; what stays of it becomes shared (forgetSessions).
 * @param {Task[]} list @param {string} id @returns {{ list: Task[], changed: boolean }} */
export function dropChatTasks(list, id) {
  const mine = (/** @type {Task} */ t) =>
    t.session === id &&
    !t.persistent &&
    (t.kind === "objective" || (!t.kind && t.owner === "agent"));
  const kept = list.filter((t) => !mine(t));
  const forgot = forgetSessions(kept, (s) => s === id);
  return { list: forgot.list, changed: forgot.changed || kept.length !== list.length };
}
