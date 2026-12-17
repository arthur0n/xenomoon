// The blocked record of an issue's flow (#159): a Publish failure nothing can repair, kept on the
// FlowState so the same refused action is not run again unchanged and the board can show it.
// Pure: no disk. The store write is tasks-store.blocked.js; a move to another step drops it
// (flow-machine.js enter()).

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").BlockedRecord} BlockedRecord */

/** What was tried: the head commit and the refusal code, one string; with `repo` (the workspace
 * child, #198) it is named first, so the same refusal of the same head in another repo differs.
 * @param {{ head: string, code: string, repo?: string }} tried @returns {string} */
export function blockedKey({ head, code, repo }) {
  return repo ? `${repo}:${head}:${code}` : `${head}:${code}`;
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

/** The refusals the agent runs again itself, without the owner's retry (#177): the push refused
 * by git or issuekit (`push-refused`), or push-check printed no push line (`push-unread`). */
export const SELF_RETRY = new Set(["push-refused", "push-unread"]);
/** The tries the agent makes itself before it stops and tells the owner (#177). */
export const SELF_TRIES = 2;

/** The try number of a new refusal `code` in `repo` after the record `old`: a self-retry refusal
 * after a self-retry record of the same repo (#198; both without one is the same) counts on (a
 * missing `tries` is 1); anything else is try 1.
 * @param {BlockedRecord | null | undefined} old @param {string} code @param {string} [repo]
 * @returns {number} */
export function nextTries(old, code, repo) {
  if (!old || old.repo !== repo || !SELF_RETRY.has(code) || !SELF_RETRY.has(old.code)) return 1;
  return (old.tries ?? 1) + 1;
}

/** True when the record is a self-retry refusal still under SELF_TRIES tries: the agent's own work.
 * @param {BlockedRecord | null | undefined} record @returns {boolean} */
export function selfRetryPending(record) {
  return !!record && SELF_RETRY.has(record.code) && (record.tries ?? 1) < SELF_TRIES;
}

/** The one line of a refusal text that names the fault (#177): the first "•" line; else the first
 * git rejection line "! [...]"; else the first "error:" or "fatal:" line; else the first non-empty
 * line not starting "To "; else "the push failed". At most 200 characters.
 * @param {string} text @returns {string} */
export function faultLine(text) {
  const lines = text.split("\n").map((l) => l.trim());
  const line =
    lines.find((l) => l.startsWith("•")) ??
    lines.find((l) => /^! \[/.test(l)) ??
    lines.find((l) => /^(error:|fatal:)/.test(l)) ??
    lines.find((l) => l && !l.startsWith("To ")) ??
    "the push failed";
  return line.slice(0, 200);
}

/** "blocked: <text>" for a blocked state, else "".
 * @param {FlowState | undefined} state @returns {string} */
export function blockedLine(state) {
  return state?.blocked ? `blocked: ${state.blocked.text}` : "";
}
