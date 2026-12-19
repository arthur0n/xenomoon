// @ts-check
/** @typedef {import("./types.js").Task} Task */

/** An ASYNC TODO (#216): a real to-do for the owner, filed on the board with no kind. It raises
 * an alert and never blocks the agents. A question, the objective and a flow task are not one.
 * @param {Pick<Task, "owner" | "kind">} t @returns {boolean} */
export const isAsyncTodo = (t) => t.owner === "user" && !t.kind;
