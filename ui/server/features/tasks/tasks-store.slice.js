// Op "flow" with `slice` (a slice finished, or red), moved out of tasks-store.js unchanged so the
// store stays inside the file size limit (#164). Writes through the store's one flow writer.
import { flowLine, openFlowLine, setFlow } from "./flow-task.js";
import { issueArg, issueLabel } from "../../../lib/issue-ref.js";
import {
  RED_LIMIT,
  markSlice,
  markSliceRed,
  sliceLine,
  sliceName,
  sliceReds,
} from "./design-record.js";
import { writeFlowRecord, writeTasks } from "./tasks-store.js";
import { openFlowOf, withWaitCard } from "./tasks-store.wait.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {{ list: Task[], error?: string, info?: string }} OpResult */
/** A red that used the limit: the board with it counted, its op, the card's why and the line said.
 * @typedef {{ list: Task[], op: { issue?: string | number, _by?: string, _session?: string }, why: string, head: string }} Red */

/**
 * Op "flow" with `slice`: marks slice n of the issue finished through writeFlowRecord +
 * markSlice (their refusals pass through behind the op "flow" refused: marker). Refused, with nothing written, when
 * the op is not "flow", when `to` comes too, or when `slice` is not a positive integer.
 * With `red: true` it marks the slice red instead (redSliceOp, #83).
 * @param {Task[]} list @param {{ op: string, issue?: string | number, to?: string, slice?: number, red?: boolean, _by?: string, _session?: string }} op
 * @param {import("./flow-task.js").ProjectRules} rules @param {string} now
 * @param {typeof withWaitCard} [openCard] opens the owner's card of a used red limit (toOwner); withWaitCard when absent
 * @returns {{ list: Task[], error?: string, info?: string }} */
export function sliceOp(list, op, rules, now, openCard) {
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
  const { key, state } = openFlowOf(list, op.issue);
  const owner = (/** @type {Red} */ red) => toOwner(red, rules, now, openCard);
  if (state?.route === "small") return smallRedOp(op, key ?? "", state, rules, owner, refuse);
  if (n == null)
    return refuse(`op "flow" refused: "red" goes with "slice" on an issue with a Design ({op:"flow", issue:84, slice:2, red:true}).`); // prettier-ignore
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1)
    return refuse(
      `op "flow" refused: slice "${n}" is not a positive integer. Send the slice number, e.g. slice:2.`,
    );
  if (op.red != null && op.red !== true)
    return refuse(`op "flow" refused: "red" is true or absent ({op:"flow", issue:84, slice:2, red:true}).`); // prettier-ignore
  if (op.red === true) return redSliceOp(op, n, rules, owner, refuse);
  const res = writeFlowRecord(op.issue ?? "", (flow) => markSlice(flow, n));
  // writeFlowRecord and markSlice speak for every caller; op "flow" marks their refusal itself.
  if ("error" in res) return refuse(`op "flow" refused: ${res.error}`);
  return {
    list: res.list,
    info: `${sliceLine(res.state, n)}\n${flowLine(res.state, false, false, rules)}`,
  };
}

/**
 * Op "flow" with `red: true` on the small route (#324): there are no slices, so the red is the
 * build's, sent with no slice and only at Build. It counts on the flow (`reds`); the RED_LIMIT-th
 * moves the issue to Waiting for the owner and opens its card, as a red slice does. A slice number
 * (marked or red) is refused and the refusal names the right call.
 * @param {{ issue?: string | number, slice?: number, red?: boolean, _by?: string, _session?: string }} op
 * @param {string} key @param {import("../../../lib/types.js").FlowState} state
 * @param {import("./flow-task.js").ProjectRules} rules @param {(red: Red) => OpResult} owner toOwner
 * @param {(error: string) => { list: Task[], error: string }} refuse
 * @returns {OpResult} */
function smallRedOp(op, key, state, rules, owner, refuse) {
  const label = issueLabel(key);
  const call = `{op:"flow", issue:${issueArg(key)}, red:true}`;
  if (op.slice != null)
    return refuse(`op "flow" refused: ${label} is on the small route and has no slices. A failed build is sent with no slice: ${call}; a green build moves on to Review.`); // prettier-ignore
  if (op.red !== true) return refuse(`op "flow" refused: "red" is true or absent (${call}).`);
  if (state.at !== "build")
    return refuse(`op "flow" refused: ${label} is at "${state.at}", not "build": a red is sent only at Build.`); // prettier-ignore
  const res = writeFlowRecord(key, (flow) => ({ state: { ...flow, reds: (flow.reds ?? 0) + 1 } }));
  if ("error" in res) return refuse(`op "flow" refused: ${res.error}`);
  const reds = res.state.reds ?? 1;
  const head = `${label}: the build is red (its checks failed): red ${reds} of ${RED_LIMIT}.`;
  if (reds < RED_LIMIT)
    return { list: res.list, info: `${head} Fix it once.\n${flowLine(res.state, false, false, rules)}` }; // prettier-ignore
  const why = `The build failed its checks ${reds === 2 ? "twice" : `${reds} times`}.`;
  return owner({ list: res.list, op: { ...op, issue: key }, why, head });
}

/** The move to Waiting for the owner with its card, in one write, after a red that used the limit.
 * The wait is saved only with its card (#350): when the card is refused nothing is written here and
 * the refusal goes back to the agent. The red itself was saved before, so the issue stays at Build
 * with its reds counted, and the next red tries the card again.
 * @param {Red} red @param {import("./flow-task.js").ProjectRules} rules @param {string} now
 * @param {typeof withWaitCard} [openCard] @returns {OpResult} */
function toOwner({ list, op, why, head }, rules, now, openCard = withWaitCard) {
  const moved = setFlow(list, { issue: op.issue, to: "waiting-owner", why }, now, rules);
  if (moved.error) return { list, error: `${head} ${moved.error}` };
  const carded = openCard(moved.list, op.issue, now, op._by, why, rules, op._session);
  if (!carded.card)
    return { list, error: `op "flow" refused: ${head} The owner's card did not open: ${carded.refusal ?? "no card was made."} The red is counted and the issue stays at Build; the next red tries the card again.` }; // prettier-ignore
  writeTasks(carded.list);
  const said = `\nCard ${carded.card} is open for the owner: ${why}`;
  return { list: carded.list, info: `${head} ${why}\n${moved.info ?? ""}${said}` };
}

/**
 * Op "flow" with `slice` and `red: true` (#83): counts a red on slice n (markSliceRed), written
 * through writeFlowRecord. The RED_LIMIT-th red of the slice then moves the issue to Waiting for
 * the owner (setFlow) and opens its wait card in that write, the card's note naming the slice.
 * @param {{ issue?: string | number, _by?: string, _session?: string }} op @param {number} n
 * @param {import("./flow-task.js").ProjectRules} rules @param {(red: Red) => OpResult} owner toOwner
 * @param {(error: string) => { list: Task[], error: string }} refuse
 * @returns {OpResult} */
function redSliceOp(op, n, rules, owner, refuse) {
  const res = writeFlowRecord(op.issue ?? "", (flow) => markSliceRed(flow, n));
  if ("error" in res) return refuse(`op "flow" refused: ${res.error}`);
  const reds = sliceReds(res.state, n);
  const name = sliceName(res.state, n);
  const head = `${issueLabel(res.state.issue)}: ${name} is red (its checks failed in Build): red ${reds} of ${RED_LIMIT}.`;
  if (reds < RED_LIMIT)
    return { list: res.list, info: `${head}\n${flowLine(res.state, false, false, rules)}` };
  const why = `${name[0]?.toUpperCase()}${name.slice(1)} failed its checks ${reds === 2 ? "twice" : `${reds} times`} in Build.`;
  return owner({ list: res.list, op, why, head });
}
