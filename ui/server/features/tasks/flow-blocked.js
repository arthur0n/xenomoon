// The blocked record of an issue's flow (#159): a Publish failure nothing can repair, kept on the
// FlowState so the same refused action is not run again unchanged and the board can show it.
// Pure: no disk. The store write is tasks-store.blocked.js; a move to another step drops it
// (flow-machine.js enter()).

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").BlockedRecord} BlockedRecord */

/** What was tried: the head commit and the refusal code, one string.
 * @param {{ head: string, code: string }} tried @returns {string} */
export function blockedKey({ head, code }) {
  return `${head}:${code}`;
}

/** The state with `record` as its blocked record (any earlier one replaced).
 * @param {FlowState} state @param {BlockedRecord} record @returns {FlowState} */
export function withBlocked(state, record) {
  return { ...state, blocked: { ...record } };
}

/** The state without a blocked record.
 * @param {FlowState} state @returns {FlowState} */
export function withoutBlocked(state) {
  const next = { ...state };
  delete next.blocked;
  return next;
}

/** True when the state is blocked on exactly this key (nothing changed since the refusal).
 * @param {FlowState | undefined} state @param {string} key @returns {boolean} */
export function sameRefusal(state, key) {
  return state?.blocked?.key === key;
}

/** "blocked: <text>" for a blocked state, else "".
 * @param {FlowState | undefined} state @returns {string} */
export function blockedLine(state) {
  return state?.blocked ? `blocked: ${state.blocked.text}` : "";
}
