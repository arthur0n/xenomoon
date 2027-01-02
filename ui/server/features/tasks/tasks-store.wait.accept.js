// The wait card of known problems (#240): an agent at Fix asks the owner to accept problems it
// names in the card's why (the tasks tool's op "flow" to waiting-owner with `accept: true`). The
// card shows two options, "Go on at Fix" (the return to Fix: the agent fixes them, no round is
// counted) and "Accept" (not fixed: back at Fix by the return, then Fix → Commit, no round
// counted). The mark `acceptKnown` lives on the wait only; every move drops it (flow-machine.js
// enter). A wait with no mark (a missing thing, a used fix budget) shows no Accept. Pure.
import { DISPLAY_NAMES, move } from "./flow-machine.js";
import { findOpenFlow, issueKeyOf } from "./flow-task.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { MAX_WHY } from "../../../lib/card-context.js";
import { ACCEPT_LABEL } from "../../../lib/wait-labels.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */

/** The `to` of "Accept" on a known-problems card: the store maps it to Fix → Commit (acceptPick). */
export const ACCEPT_KNOWN = "accept-known";

const W = "waiting-owner";

/** Whether `state` is a wait from Fix marked by the agent as known problems to accept.
 * @param {WaitFlow} state */
const isAcceptWait = (state) => state.at === W && state.from === "fix" && state.acceptKnown === true; // prettier-ignore

/** The two options of a known-problems card, or undefined when `state` is no such wait.
 * @param {WaitFlow} state @returns {import("./tasks-store.wait.js").WaitOption[] | undefined} */
export function acceptOptions(state) {
  if (!isAcceptWait(state)) return undefined;
  return [
    { to: "fix", label: "Go on at Fix", meaning: "the agent fixes these problems, also at fix round three; no new round is counted", upside: "The known problems are fixed before the work goes on.", downside: "It takes more time, and a fix can bring new problems." }, // prettier-ignore
    { to: ACCEPT_KNOWN, label: ACCEPT_LABEL, meaning: "these problems are not fixed; the work goes on to Commit as it is", upside: "The work goes on now, with no more time spent on fixing.", downside: "The known problems stay in the code until somebody fixes them later." }, // prettier-ignore
  ];
}

/** The title of a known-problems card, or undefined when `state` is no such wait. Its why is the
 * agent's (`waitWhy`): the problems it names. @param {string} key @param {WaitFlow} state
 * @returns {{ title: string, fields: {} } | undefined} */
export function acceptCard(key, state) {
  if (!isAcceptWait(state)) return undefined;
  const step = DISPLAY_NAMES.fix;
  return { title: `${issueLabel(key)} stopped at ${step} with known problems. Fix them or accept them?`, fields: {} }; // prettier-ignore
}

/** The owner's pick of "Accept" (tasks-store.wait.js pickBase): the list with the flow back at Fix
 * by the wait's return (not counted) and the move to Commit (not counted); undefined for any other
 * pick or when the issue's open flow is no known-problems wait.
 * @param {Task[]} list @param {{ issue: string, to: string }} pick
 * @returns {{ list: Task[], to: string } | undefined} */
export function acceptPick(list, pick) {
  if (pick.to !== ACCEPT_KNOWN) return undefined;
  const key = issueKeyOf(pick.issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const state = /** @type {WaitFlow | undefined} */ (open?.flow);
  const back = state && isAcceptWait(state) ? move(state, "fix").state : undefined;
  if (!open || !back) return undefined;
  return { list: list.map((t) => (t.id === open.id ? { ...t, flow: back } : t)), to: "commit" };
}

/**
 * The `accept` of op "flow" (#240), checked before the move: undefined without one; refused
 * unless it is `true` on a move from Fix to Waiting for the owner, without `package` or `adopt`,
 * with a why of at most MAX_WHY characters (the problems the card names).
 * @param {Task[]} list
 * @param {{ issue?: string | number, to?: string, why?: string, accept?: unknown, package?: unknown, adopt?: unknown, records?: unknown }} op
 * @returns {{ error: string } | undefined}
 */
export function acceptRefusal(list, op) {
  if (op.accept === undefined) return undefined;
  const key = issueKeyOf(op.issue);
  const at = key ? findOpenFlow(list, key)?.flow?.at : undefined;
  const head = `op "flow" refused: \`accept\``;
  if (op.accept !== true || op.to !== W || at !== "fix")
    return { error: `${head} is \`true\` only on a move from Fix to "${W}" (${issueLabel(key ?? String(op.issue))} is at ${at ?? "no open flow"}); nothing changed.` }; // prettier-ignore
  if (op.package !== undefined || op.adopt !== undefined || op.records !== undefined)
    return { error: `${head} goes neither with \`package\`, \`adopt\` nor \`records\`; nothing changed.` }; // prettier-ignore
  const why = (op.why ?? "").trim().length;
  if (why > MAX_WHY)
    return { error: `${head}: the \`why\` naming the problems has ${why} characters (at most ${MAX_WHY}); nothing changed.` }; // prettier-ignore
  return undefined;
}

/** The list with the mark kept on the open flow of `issue` when it now waits for the owner from
 * Fix (the move of op "flow" made), so its card offers Accept; else the same list.
 * @param {Task[]} list @param {string | number | undefined} issue @returns {Task[]} */
export function withAcceptKnown(list, issue) {
  const key = issueKeyOf(issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const state = open?.flow;
  if (!open || state?.at !== W || state.from !== "fix") return list;
  return list.map((t) => (t.id === open.id ? { ...t, flow: { ...state, acceptKnown: true } } : t));
}
