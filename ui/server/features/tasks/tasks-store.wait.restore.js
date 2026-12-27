// The wait card back after Other (#288 slice 2). Other on a wait card closes the card and answers
// the wait (tasks-store.wait.js otherClose); the words go to one session (`wait.other.session`).
// When that session's turn is over, that session ended, or the server starts, a wait still answered
// by Other, whose issue did not move and that no open card names, gets its wait card again, with his
// words shown on it. No agent is started and no turn is sent: only the board changes.
import { readTasks, rulesOf, writeTasks } from "./tasks-store.js";
import { withWaitCard } from "./tasks-store.wait.js";
import { flowIssueOf, isOpenFlow, issueKeyOf } from "./flow-task.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
/** Is the turn of the session with this key over (its key; undefined when the words went to none).
 * @typedef {(session: string | undefined) => boolean} TurnOver */

/** The why of a card brought back after Other, when the wait keeps none of its own. */
export const OTHER_BACK_WHY = "The owner answered Other, and the agent has not acted on his words yet."; // prettier-ignore

/** Does an open question card name issue `key` (by issue, any question: a new card the agent opened)?
 * @param {Task[]} list @param {string} key */
const openCardNames = (list, key) =>
  list.some((t) => t.kind === "question" && t.status !== "done" && issueKeyOf(t.issue) === key);

/** The list with the wait card opened again for every issue still in Waiting for the owner whose
 * wait was answered by Other (`wait.other`), whose words went to a session whose turn is `over`,
 * and that no open card names. The card is a normal wait card (the wait unanswered), its note
 * showing his words. `cards` names the cards opened (none: the same list).
 * @param {Task[]} list @param {string} now @param {import("./tasks-store.wait.js").RulesOf} rules
 * @param {TurnOver} over @returns {{ list: Task[], cards: string[] }} */
export function restoreOtherWaits(list, now, rules, over) {
  let next = list;
  /** @type {string[]} */
  const cards = [];
  for (const t of list.filter(isOpenFlow)) {
    const state = /** @type {WaitFlow | undefined} */ (t.flow);
    const other = state?.at === "waiting-owner" && state.wait?.answered ? state.wait.other : undefined; // prettier-ignore
    const key = flowIssueOf(t);
    if (!state || !other || !key || !over(other.session) || openCardNames(next, key)) continue;
    const { wait: _w, ...waiting } = state;
    const cleared = next.map((x) => (x.id === t.id ? { ...x, flow: waiting } : x));
    const res = withWaitCard(cleared, key, now, undefined, OTHER_BACK_WHY, rules(key), other.session); // prettier-ignore
    if (!res.card) continue;
    const note = `Your words before (Other): ${JSON.stringify(other.words)}. The agent has not acted on them; answer again.`; // prettier-ignore
    next = res.list.map((x) => (x.id === res.card ? { ...x, note } : x));
    cards.push(res.card);
  }
  return { list: next, cards };
}

/** restoreOtherWaits on the board, written when a card opened; the ids of the cards opened.
 * @param {TurnOver} over @param {string} [now] @returns {string[]} */
export function restoreOtherWaitsOnBoard(over, now = new Date().toISOString()) {
  const list = readTasks();
  const res = restoreOtherWaits(list, now, rulesOf(list), over);
  if (res.cards.length) writeTasks(res.list);
  return res.cards;
}
