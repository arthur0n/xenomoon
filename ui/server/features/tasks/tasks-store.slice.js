// Op "flow" with `slice` (a slice finished, or red), moved out of tasks-store.js unchanged so the
// store stays inside the file size limit (#164). Writes through the store's one flow writer.
import { flowLine, openFlowLine, setFlow } from "./flow-task.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import {
  RED_LIMIT,
  markSlice,
  markSliceRed,
  sliceLine,
  sliceName,
  sliceReds,
} from "./design-record.js";
import { writeFlowRecord, writeTasks } from "./tasks-store.js";
import { withWaitCard } from "./tasks-store.wait.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/**
 * Op "flow" with `slice`: marks slice n of the issue finished through writeFlowRecord +
 * markSlice (their refusals pass through behind the op "flow" refused: marker). Refused, with nothing written, when
 * the op is not "flow", when `to` comes too, or when `slice` is not a positive integer.
 * With `red: true` it marks the slice red instead (redSliceOp, #83).
 * @param {Task[]} list @param {{ op: string, issue?: string | number, to?: string, slice?: number, red?: boolean, _by?: string, _session?: string }} op
 * @param {import("./flow-task.js").ProjectRules} rules @param {string} now
 * @returns {{ list: Task[], error?: string, info?: string }} */
export function sliceOp(list, op, rules, now) {
  const n = op.slice;
  if (op.op !== "flow")
    return {
      list,
      error: `op "${op.op}" refused: "slice" belongs to op "flow" only ({op:"flow", issue:84, slice:2}).`,
    };
  // Op "flow" replies carry the status line of the issue's state when it is readable.
  const line = openFlowLine(list, op.issue, rules);
  /** @param {string} error */
  const refuse = (error) => ({ list, error, ...(line ? { info: line } : {}) });
  if (op.to != null)
    return refuse(
      `op "flow" refused: one call moves the issue OR marks a slice: send them as two calls.`,
    );
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1)
    return refuse(
      `op "flow" refused: slice "${n}" is not a positive integer. Send the slice number, e.g. slice:2.`,
    );
  if (op.red != null && op.red !== true)
    return refuse(`op "flow" refused: "red" is true or absent ({op:"flow", issue:84, slice:2, red:true}).`); // prettier-ignore
  if (op.red === true) return redSliceOp(op, n, rules, now, refuse);
  const res = writeFlowRecord(op.issue ?? "", (flow) => markSlice(flow, n));
  // writeFlowRecord and markSlice speak for every caller; op "flow" marks their refusal itself.
  if ("error" in res) return refuse(`op "flow" refused: ${res.error}`);
  return {
    list: res.list,
    info: `${sliceLine(res.state, n)}\n${flowLine(res.state, false, false, rules)}`,
  };
}

/**
 * Op "flow" with `slice` and `red: true` (#83): counts a red on slice n (markSliceRed), written
 * through writeFlowRecord. The RED_LIMIT-th red of the slice then moves the issue to Waiting for
 * the owner (setFlow) and opens its wait card in that write, the card's note naming the slice.
 * @param {{ issue?: string | number, _by?: string, _session?: string }} op @param {number} n
 * @param {import("./flow-task.js").ProjectRules} rules @param {string} now
 * @param {(error: string) => { list: Task[], error: string }} refuse
 * @returns {{ list: Task[], error?: string, info?: string }} */
function redSliceOp(op, n, rules, now, refuse) {
  const res = writeFlowRecord(op.issue ?? "", (flow) => markSliceRed(flow, n));
  if ("error" in res) return refuse(`op "flow" refused: ${res.error}`);
  const reds = sliceReds(res.state, n);
  const name = sliceName(res.state, n);
  const head = `${issueLabel(res.state.issue)}: ${name} is red (its checks failed in Build): red ${reds} of ${RED_LIMIT}.`;
  if (reds < RED_LIMIT)
    return { list: res.list, info: `${head}\n${flowLine(res.state, false, false, rules)}` };
  const why = `${name[0]?.toUpperCase()}${name.slice(1)} failed its checks ${reds === 2 ? "twice" : `${reds} times`} in Build.`;
  const moved = setFlow(res.list, { issue: op.issue, to: "waiting-owner", why }, now, rules);
  if (moved.error) return { list: res.list, error: `${head} ${moved.error}` };
  const carded = withWaitCard(moved.list, op.issue, now, op._by, why, rules, op._session);
  writeTasks(carded.list);
  const said = carded.card ? `\nCard ${carded.card} is open for the owner: ${why}` : "";
  return { list: carded.list, info: `${head} ${why}\n${moved.info ?? ""}${said}` };
}
