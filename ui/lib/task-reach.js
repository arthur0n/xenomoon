// Who sees a task of the board (#327): one rule for the agent's list (the tasks tool) and the
// owner's page (TasksPanel). A session is named by its SDK session id. Pure, no imports.
//
// A session sees its own tasks, the shared ones and the issues no other open session works on.
// Shared: a persistent task (the owner's pin), a row waiting for the next issue (#331), the weekly
// card (#326), and a task of no known session (a board from before #327). Another session's
// tasks, goal and questions stay out of reach, also while that chat is closed: they come back
// with it. An issue is held only while its session is open (#271).

/** @typedef {import("./types.js").Task} Task */

/** The session a task belongs to: a question's asker, a flow's holder, else its `session`.
 * @param {Task} t @returns {string | undefined} */
export const sessionOfTask = (t) =>
  t.kind === "question" ? t.askedBy : t.kind === "flow" ? t.flow?.session : t.session;

/** Is `t` shared by every session: pinned, a waiting row, the weekly card, or of no session.
 * @param {Task} t @returns {boolean} */
export const isSharedTask = (t) =>
  t.persistent === true || !!t.nextIssue || !!t.weekly || !sessionOfTask(t);

/** Is `t` in reach of session `me` (its SDK id): shared, its own, or an issue whose holder is not
 * open (`isOpen`). No session: every task (a call of the server's own).
 * @param {Task} t @param {string | null | undefined} me
 * @param {(id: string) => boolean} isOpen @returns {boolean} */
export function inReach(t, me, isOpen) {
  if (!me || isSharedTask(t)) return true;
  const owner = /** @type {string} */ (sessionOfTask(t));
  return owner === me || (t.kind === "flow" && !isOpen(owner));
}

/** Does the owner's page of session `me` show `t`: what is in reach (inReach), and every open card
 * and to-do waiting for him, from any session.
 * @param {Task} t @param {string | null | undefined} me
 * @param {(id: string) => boolean} isOpen @returns {boolean} */
export function pageShows(t, me, isOpen) {
  if (inReach(t, me, isOpen)) return true;
  return t.owner === "user" && t.status !== "done" && t.kind !== "objective" && t.kind !== "flow";
}
