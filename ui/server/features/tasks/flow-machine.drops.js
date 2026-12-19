// What a move of the flow drops (#153). One table, read by flowRules (flow-task.js: the fields it
// deletes), the tool's list of next moves ("drops: …", flow-task.js moveText), the tool's refusal
// of such a move without `confirmed` (flow-task.js setFlow) and the meanings of the options of a
// wait card (tasks-store.wait.js waitOptions). Pure.
import { STEP_IDS } from "./flow-machine.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** `fields`: the FlowState fields the move deletes; `text`: what that cancels, said to the owner.
 * @typedef {{ fields: ReadonlyArray<"design" | "attack" | "sentToFix" | "adopted">, text: string }} MoveDrop */

/** The moves that drop something, keyed by the step entered. A return to Design from a later step
 * drops the approval and the slices (both in `design`, design-record.js approve), the Codex
 * attack (`attack`), the Publish review baseline (`sentToFix`, #162, not named to the owner) and
 * the adopted pull requests (`adopted`, #221: normal work starts again, not named to the owner);
 * the published comment ids beside them (`published`, design-record.js setPublished) stay.
 * @type {Readonly<Record<string, MoveDrop>>} */
export const MOVE_DROPS = Object.freeze({
  design: Object.freeze({
    fields: Object.freeze(/** @type {const} */ (["design", "attack", "sentToFix", "adopted"])),
    text: "the approved Design, its Codex attack and its slices",
  }),
});

/** The steps after Design: a return to Design from one of them drops (MOVE_DROPS.design). */
const AFTER_DESIGN = new Set(STEP_IDS.slice(STEP_IDS.indexOf("design") + 1));

/** What the move of `state` to `to` drops, or undefined: a move in MOVE_DROPS made from a step
 * after Design, or from Waiting for the owner entered from one. The caller asks only for a move
 * the machine allows. @param {FlowState} state @param {string | undefined} to
 * @returns {MoveDrop | undefined} */
export function dropsOf(state, to) {
  const drop = to ? MOVE_DROPS[to] : undefined;
  const at = state.at === "waiting-owner" ? state.from : state.at;
  return drop && at && AFTER_DESIGN.has(at) ? drop : undefined;
}
