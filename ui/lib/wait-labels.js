// The labels of wait-card options that the server reads back from the owner's answer: one home,
// shared by the card (ui/server/features/tasks) and the answer turn (ui/server/core).

/** The label of "Accept" on a known-problems card (#240, tasks-store.wait.accept.js); the answer
 * turn reads it (session-client-messages.js answerTurn). */
export const ACCEPT_LABEL = "Accept";

/** The prefixes of a move option's label (tasks-store.wait.js moveOption): "Go on at <step>" for
 * the return, "Back to <step>" for a move that drops something, "Go to <step>" for any other. */
export const MOVE_LABEL = /** @type {const} */ ({
  goOn: "Go on at",
  backTo: "Back to",
  goTo: "Go to",
});

/** Is `label` the label of a move option (a pick that only moves the issue, #269)?
 * @param {unknown} label @returns {boolean} */
export const isMoveLabel = (label) =>
  typeof label === "string" && Object.values(MOVE_LABEL).some((p) => label.startsWith(`${p} `));
