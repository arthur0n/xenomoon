// The owner's answer on a question task, one entry for the store's op "update" (tasks-store.js
// applyTaskOp): a wait card (ownerWaitAnswer, #112 R11c), a preset question (presetAnswer, #151 C5),
// else Other on a free question (freeOther, #288). Undefined when the op is none of these.
import { ownerWaitAnswer } from "./tasks-store.wait.js";
import { presetAnswer } from "./tasks-store.setup.js";
import { freeOther } from "./tasks-store.other.js";
import { liveSession } from "./tasks-store.session.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** The owner's answer recorded on `list`, or undefined (not an answer these rules take).
 * @param {Task[]} list @param {Parameters<typeof ownerWaitAnswer>[1]} op
 * @param {Parameters<typeof ownerWaitAnswer>[2]} origin
 * @param {Parameters<typeof ownerWaitAnswer>[3]} rulesOf @param {string} now */
export const ownerAnswer = (list, op, origin, rulesOf, now) =>
  ownerWaitAnswer(list, op, origin, rulesOf, now, liveSession) ??
  presetAnswer(list, op) ??
  freeOther(list, op, origin);
