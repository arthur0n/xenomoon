// The issue of op "flow" / "next" read against the board (#265), before the op runs (tasks-store.js
// flowOp). Pure: the board comes in.
import { resolveIssue } from "../../../lib/issue-ref.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** Op "flow" / "next" with its issue found on the board by resolveIssue (#265): `12`, `#12` and the
 * board's key read as one, a number two open flows share is refused naming them, a repo key is
 * refused while they are off. No issue, or no number, goes on as given (the op's own refusal).
 * @template {{ op: string, issue?: string | number }} O
 * @param {Task[]} list @param {O} op @returns {{ op: O } | { error: string }} */
export function resolvedFlowOp(list, op) {
  if (op.issue == null || op.issue === "") return { op };
  const r = resolveIssue(op.issue, { board: list });
  if (r.ok) return { op: { ...op, issue: r.key } };
  return r.reason === "not-an-issue" ? { op } : { error: `op "${op.op}" refused: ${r.error}` };
}
