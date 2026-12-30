// One issue, one session (#271): the refusal of a tool call on an issue another live session holds,
// read on the board with the session registry. The tasks store (op "flow", op "next") and the publish
// tool ask it before anything runs; the owner's card answers and the server's own calls never do.
// Each session keeps its own goal (#271): callerGoal reads it, putGoal writes it. A session is named
// by its SDK session id (#327), so a reopened chat gets its goal back; a goal of another session,
// open or closed, is never the caller's; only a goal of no session is shared.
import { getLive, isLiveId } from "../../core/registry.js";
import { heldByOther, heldRefusal, isOpenGoal, issueKeyOf, makeTask, openObjective } from "./flow-task.js"; // prettier-ignore

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").ObjectiveTag} ObjectiveTag */

/** Is the session with this SDK id open now (the registry)? @param {string} id */
export const liveSession = (id) => isLiveId(id);

/** A goal's session counts as there whether or not its chat is open (#327): openObjective's
 * shared goal is then a goal of no session. */
const kept = () => true;

/** Each session keeps its own goal (#271): the goal of session `session` on the board, else the
 * shared one (no session, flow-task.js openObjective). No session: the shared one.
 * @param {Task[]} list @param {string} [session] @returns {Task | undefined} */
export const callerGoal = (list, session) => openObjective(list, session, kept);

/** `list` with every open shared goal (no session) closed, except goal `keep`: the goal a session
 * sets replaces the shared ones, never another session's (#271, #327).
 * @param {Task[]} list @param {string | undefined} keep its id @returns {Task[]} */
export const closeSharedGoals = (list, keep) =>
  list.map((t) =>
    isOpenGoal(t) && t.id !== keep && !t.session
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

/** Why an agent's op "update" or "remove" of goal `op.id` is refused because another session keeps
 * it (#271; open or closed, #327), or undefined: the owner (`by: "owner"`), a call with no session,
 * the goal's own session and a goal of no session pass.
 * @param {Task[]} list @param {{ op: string, id?: string }} op
 * @param {{ by?: "owner", session?: string }} origin @returns {string | undefined} */
export function goalRefusal(list, op, origin) {
  if (origin.by === "owner" || !origin.session || (op.op !== "update" && op.op !== "remove"))
    return undefined;
  const goal = list.find((t) => t.id === op.id);
  const holder = goal?.kind === "objective" ? goal.session : undefined;
  if (!holder || holder === origin.session) return undefined;
  const line = getLive(holder)?.lastLine;
  const now = liveSession(holder) ? ", which works on it now" : ", whose chat is closed";
  return `op "${op.op}" refused: ${op.id} is the goal of session ${holder}${line ? ` ("${line.slice(0, 80)}")` : ""}${now}. A session changes only its own goal, with op "objective".`; // prettier-ignore
}

/** Why `what` on issue `issue` is refused for session `session` because another live session holds
 * it (heldByOther), or undefined; no session (a call of the server's own) is never refused.
 * @param {Task[]} list @param {string | number | undefined} issue
 * @param {string | undefined} session @param {string} what @returns {string | undefined} */
export function heldRefusalFor(list, issue, session, what) {
  if (!session) return undefined;
  const key = issueKeyOf(issue);
  const holder = heldByOther(list, key, session, liveSession);
  return holder && key ? heldRefusal(what, key, holder, getLive(holder)?.lastLine) : undefined;
}
