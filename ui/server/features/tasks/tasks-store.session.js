// One issue, one session (#271): the refusal of a tool call on an issue another live session holds,
// read on the board with the session registry. The tasks store (op "flow", op "next") and the publish
// tool ask it before anything runs; the owner's card answers and the server's own calls never do.
// Each session keeps its own goal (#271): callerGoal reads it, putGoal writes it.
import { findByKey } from "../../core/registry.js";
import { heldByOther, heldRefusal, isOpenGoal, issueKeyOf, makeTask, openObjective } from "./flow-task.js"; // prettier-ignore

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").ObjectiveTag} ObjectiveTag */

/** Is the session with this key still there (the registry)? @param {string} key */
export const liveSession = (key) => findByKey(key) !== undefined;

/** Each session keeps its own goal (#271): the goal of session `session` on the board, else the
 * shared one (no session, or a session that is gone; flow-task.js openObjective). No session: the
 * shared one. @param {Task[]} list @param {string} [session] @returns {Task | undefined} */
export const callerGoal = (list, session) => openObjective(list, session, liveSession);

/** `list` with every open goal closed that no live session keeps, except goal `keep`: the goal a
 * session sets replaces the shared ones, never another live session's (#271).
 * @param {Task[]} list @param {string | undefined} keep its id @returns {Task[]} */
export const closeSharedGoals = (list, keep) =>
  list.map((t) =>
    isOpenGoal(t) && t.id !== keep && (!t.session || !liveSession(t.session))
      ? { ...t, status: /** @type {Task["status"]} */ ("done") }
      : t,
  );

/** The board with goal `g` put in place for its session (tasks-store.js setObjective): `open` (the
 * caller's goal or the shared one, callerGoal) gets its fields, else a new goal is added; the other
 * shared goals close (closeSharedGoals). Nothing written.
 * @param {Task[]} list @param {Task | undefined} open
 * @param {{ title: string, note?: string, tag?: ObjectiveTag, session?: string, agent?: string }} g
 * @param {string} now @returns {Task[]} */
export function putGoal(list, open, g, now) {
  const { title, note, tag, session } = g;
  const extra = { ...(note ? { note } : {}), ...(tag ? { tag } : {}), ...(session ? { session } : {}) }; // prettier-ignore
  const rest = closeSharedGoals(list, open?.id);
  if (open) return rest.map((t) => (t.id === open.id ? { ...t, title, ...extra } : t));
  const spec = { title, note, owner: "user", status: "in_progress", agent: g.agent };
  return [...rest, { ...makeTask(rest, { ...spec, kind: "objective" }, now), ...extra }];
}

/** Why an agent's op "update" or "remove" of goal `op.id` is refused because another live session
 * keeps it (#271), or undefined: the owner (`by: "owner"`), a call with no session, the goal's own
 * session and a goal with no live session pass as before.
 * @param {Task[]} list @param {{ op: string, id?: string }} op
 * @param {{ by?: "owner", session?: string }} origin @returns {string | undefined} */
export function goalRefusal(list, op, origin) {
  if (origin.by === "owner" || !origin.session || (op.op !== "update" && op.op !== "remove"))
    return undefined;
  const goal = list.find((t) => t.id === op.id);
  const holder = goal?.kind === "objective" ? goal.session : undefined;
  if (!holder || holder === origin.session || !liveSession(holder)) return undefined;
  const line = findByKey(holder)?.lastLine;
  return `op "${op.op}" refused: ${op.id} is the goal of session ${holder}${line ? ` ("${line.slice(0, 80)}")` : ""}, which works on it now. A session changes only its own goal, with op "objective".`; // prettier-ignore
}

/** Why `what` on issue `issue` is refused for session `session` because another live session holds
 * it (heldByOther), or undefined; no session (a call of the server's own) is never refused.
 * @param {Task[]} list @param {string | number | undefined} issue
 * @param {string | undefined} session @param {string} what @returns {string | undefined} */
export function heldRefusalFor(list, issue, session, what) {
  if (!session) return undefined;
  const key = issueKeyOf(issue);
  const holder = heldByOther(list, key, session, liveSession);
  return holder && key ? heldRefusal(what, key, holder, findByKey(holder)?.lastLine) : undefined;
}
