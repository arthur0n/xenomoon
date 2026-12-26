// An issue closed on GitHub before Contract leaves the board (#215): op "flow" to "done" from
// Screening, Direction, or Waiting for the owner entered from one of them, only once the issue
// reads CLOSED on the issues repo. It is checked before the wait (tasks-store.js flowMove), and its
// open wait card closes in the same write. An early close is not a delivery.
import { DONE, closedStep, where } from "./flow-machine.js";
import { openFlowOf, openWaitCard } from "./tasks-store.wait.js";
import { issueStateOf } from "./publish-check.js";
import { issueLabel } from "../../../lib/issue-ref.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** What the early close needs before setFlow: the board with the flow marked `closedFrom`, and the
 * open wait card it closes. @typedef {{ list: Task[], card?: string }} EarlyClose */

/** Why the issue's GitHub state allows no early close, or undefined when it reads CLOSED. Fails
 * closed: a read that fails refuses too. @param {string} key @param {string} projectDir
 * @param {import("./publish-check.js").PublishDeps} [deps] @returns {string | undefined} */
function notClosed(key, projectDir, deps) {
  try {
    const { repo, state } = issueStateOf(key, projectDir, deps);
    return state === "CLOSED" ? undefined : `issue ${key} of ${repo} is ${state || "of no state"}`;
  } catch (e) {
    return `its GitHub state cannot be read: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/**
 * Op "flow" to "done" on an open flow at Screening, Direction or Waiting for the owner entered from
 * one of them (closedStep): `{ list, card }` once the issue reads CLOSED, `{ error }` naming
 * `issuekit close <N>` when it does not; undefined for every other op, which goes on as before.
 * @param {Task[]} list @param {{ issue?: string | number, to?: string }} op @param {string} projectDir
 * @param {import("./publish-check.js").PublishDeps} [deps]
 * @returns {EarlyClose | { error: string } | undefined} */
export function earlyClose(list, op, projectDir, deps) {
  if (op.to !== DONE) return undefined;
  const { key, open, state } = openFlowOf(list, op.issue);
  const step = state ? closedStep(state) : undefined;
  if (!key || !open || !state || !step) return undefined;
  const why = notClosed(key, projectDir, deps);
  if (why)
    return {
      error: `op "flow" refused: ${issueLabel(key)} is at ${where(state)}; before Contract it goes to Done only once its GitHub issue is closed, and ${why}. Close it with \`issuekit close ${key}\` (a duplicate or a won't-do), then move it to "done" again. An early close is not a delivery.`,
    };
  const card = openWaitCard(list, key)?.id;
  const flow = { ...state, closedFrom: step };
  return { list: list.map((t) => (t.id === open.id ? { ...t, flow } : t)), card };
}

/** setFlow's result of an early close: refused → the board before the mark, unchanged; done → the
 * wait card it left closed in the same write.
 * @param {Task[]} before @param {EarlyClose} early
 * @param {{ list: Task[], error?: string, info?: string }} moved
 * @returns {{ list: Task[], error?: string, info?: string }} */
export function closedEarly(before, early, moved) {
  if (moved.error || moved.list === early.list) return { ...moved, list: before };
  if (!early.card) return moved;
  const note = "Closed with its issue: the issue was closed on GitHub before Contract.";
  const list = moved.list.map((t) =>
    t.id === early.card ? { ...t, status: /** @type {Task["status"]} */ ("done"), note } : t,
  );
  return { ...moved, list, info: `${moved.info ?? ""}\nWait card ${early.card} is closed.`.trim() };
}
