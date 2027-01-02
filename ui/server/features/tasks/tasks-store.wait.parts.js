// The parts card (#345): a security review with more than 50 parts to run (reused ones left out)
// asks the owner first, on its own card, from Publish: "Review all N parts" or "Do not review now".
// The ask and the pick live on the open flow (`partsAsk`, with the commit it was asked for): a yes
// holds for that commit only, a new commit asks again. Both picks go back to Publish, the only
// move a wait from Publish has, with the answer kept there (flow-machine.js dropCardAnswers): on
// "no" the publish side moves the issue on to Ready, not published (PARTS_NO_TO), as it does after
// a declined develop → main merge. Pure: the publish side opens the card (withPartsAsk) and reads
// the answer (partsAnswer).
import { findOpenFlow, issueKeyOf } from "./flow-task.js";
import { issueLabel } from "../../../lib/issue-ref.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
/** What the card asks: the parts to run and the full commit; `said` once the owner picked.
 * @typedef {{ parts: number, commit: string, said?: "yes" | "no" }} PartsAsk */
/** A flow that may carry the parts card. @typedef {WaitFlow & { partsAsk?: PartsAsk }} PartsFlow */

/** The `to` of "Review all N parts" and "Do not review now" (partsPick maps each to its move). */
export const PARTS_YES = "parts-yes";
export const PARTS_NO = "parts-no";

const W = "waiting-owner";
const FROM = "publish";
/** The why of the parts card (as WAIT_WHY of the other cards the server opens). */
export const PARTS_WHY =
  "The security review has more than its limit of parts to run: the owner decides whether it runs.";
/** Where the publish side sends the issue after "Do not review now". */
export const PARTS_NO_TO = "ready-not-published";

/** The ask of a wait of `state` from Publish, or undefined. @param {PartsFlow | undefined} state */
const askOf = (state) => (state?.at === W && state.from === FROM ? state.partsAsk : undefined);

/** The two options of a parts card, each with its upside and downside, or undefined when `state` is
 * no such wait. @param {PartsFlow} state @returns {import("./tasks-store.wait.js").WaitOption[] | undefined} */
export function partsOptions(state) {
  const ask = askOf(state);
  if (!ask) return undefined;
  return [
    { to: PARTS_YES, label: `Review all ${ask.parts} parts`, meaning: `every part is reviewed now. Holds for commit ${ask.commit.slice(0, 12)} only`, upside: "The whole change is checked, and the push can go on after it.", downside: "It can take hours and uses a large share of your plan." }, // prettier-ignore
    { to: PARTS_NO, label: "Do not review now", meaning: "no review runs; the issue goes to Ready, not published", upside: "No time and no plan use goes into the review now.", downside: "Nothing is pushed until the review is done." }, // prettier-ignore
  ];
}

/** The title and the shown text of a parts card, or undefined when `state` is no such wait.
 * @param {string} key @param {PartsFlow} state
 * @returns {{ title: string, fields: { findings: string } } | undefined} */
export function partsCard(key, state) {
  const ask = askOf(state);
  if (!ask) return undefined;
  return {
    title: `${issueLabel(key)}: review all ${ask.parts} parts?`,
    fields: { findings: `Parts to review: ${ask.parts} (parts reviewed before are not counted)\nCommit: ${ask.commit}` }, // prettier-ignore
  };
}

/** The owner's pick on a parts card: the list with the pick kept on the wait and the move back to
 * Publish; undefined for any other pick or wait.
 * @param {Task[]} list @param {{ issue: string, to: string }} pick
 * @returns {{ list: Task[], to: string } | undefined} */
export function partsPick(list, pick) {
  if (pick.to !== PARTS_YES && pick.to !== PARTS_NO) return undefined;
  const key = issueKeyOf(pick.issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const state = /** @type {PartsFlow | undefined} */ (open?.flow);
  const ask = askOf(state);
  if (!open || !state || !ask) return undefined;
  const yes = pick.to === PARTS_YES;
  const flow = { ...state, partsAsk: { ...ask, said: yes ? "yes" : "no" } };
  return { list: list.map((t) => (t.id === open.id ? { ...t, flow } : t)), to: FROM }; // prettier-ignore
}

/** The list with the card's ask on the open flow of `issue` when it now waits for the owner from
 * Publish; else the same list. @param {Task[]} list @param {string | number} issue
 * @param {{ parts: number, commit: string }} ask @returns {Task[]} */
export function withPartsAsk(list, issue, ask) {
  const key = issueKeyOf(issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const state = /** @type {PartsFlow | undefined} */ (open?.flow);
  if (!open || state?.at !== W || state.from !== FROM) return list;
  const flow = { ...state, partsAsk: { parts: ask.parts, commit: ask.commit } };
  return list.map((t) => (t.id === open.id ? { ...t, flow } : t));
}

/** What the owner said about reviewing `commit` of `issue` in all its parts: "yes", "no", or "not
 * asked" (no pick yet, or a pick for another commit: a yes holds for its commit only).
 * @param {Task[]} list @param {string | number} issue @param {string} commit
 * @returns {"yes" | "no" | "not asked"} */
export function partsAnswer(list, issue, commit) {
  const key = issueKeyOf(issue);
  const state = /** @type {PartsFlow | undefined} */ (key ? findOpenFlow(list, key)?.flow : undefined); // prettier-ignore
  const ask = state?.partsAsk;
  return ask?.said && ask.commit === commit ? ask.said : "not asked";
}
