// The owner's answer on a question task, one entry for the store's op "update" (tasks-store.js
// applyTaskOp): a weekly card (weeklyAnswer, #326), a removal card (removalAnswer, #296), a wait card (ownerWaitAnswer, #112 R11c), a
// preset question (presetAnswer, #151 C5), else Other on a free question (freeOther, #288).
// Undefined when the op is none of these.
import { ownerWaitAnswer } from "./tasks-store.wait.js";
import { presetAnswer } from "./tasks-store.setup.js";
import { freeOther } from "./tasks-store.other.js";
import { liveSession } from "./tasks-store.session.js";
import { removalAnswer } from "./tasks-store.remove.js";
import { savedOnRelease } from "./tasks-store.howfar.js";
import { weeklyAnswer } from "./weekly-card.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** The owner's answer on a removal card; its Yes saves the How far stop of an issue it sent back to
 * Contract, as a single removal does (#278). @param {Task[]} list
 * @param {Parameters<typeof removalAnswer>[1]} op @param {Parameters<typeof removalAnswer>[2]} origin
 * @param {string} now */
function removal(list, op, origin, now) {
  const res = removalAnswer(list, op, origin, now);
  return res?.removal?.outcome === "removed" ? { ...res, list: savedOnRelease(list, res.list) } : res; // prettier-ignore
}

/** The owner's answer recorded on `list`, or undefined (not an answer these rules take).
 * @param {Task[]} list @param {Parameters<typeof ownerWaitAnswer>[1]} op
 * @param {Parameters<typeof ownerWaitAnswer>[2]} origin
 * @param {Parameters<typeof ownerWaitAnswer>[3]} rulesOf @param {string} now */
export const ownerAnswer = (list, op, origin, rulesOf, now) =>
  weeklyAnswer(list, op, origin) ?? // the weekly card's button (#326): `weekly` names the card
  removal(list, op, origin, now) ??
  ownerWaitAnswer(list, op, origin, rulesOf, now, liveSession) ??
  presetAnswer(list, op) ??
  freeOther(list, op, origin);
