// What a move of the flow drops (#153). One table, read by flowRules (flow-task.js: the fields it
// deletes), the tool's list of next moves ("drops: …", flow-task.js moveText), the tool's refusal
// of such a move without `confirmed` (flow-task.js setFlow) and the meanings of the options of a
// wait card (tasks-store.wait.js waitOptions). Pure.
import { STEP_IDS } from "./flow-machine.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** `fields`: the FlowState fields the move deletes; `text`: what that cancels, said to the owner.
 * @typedef {{ fields: ReadonlyArray<"design" | "attack" | "sentToFix" | "adopted" | "partApproved" | "plannedAt" | "skippedSteps">, text: string }} MoveDrop */

/** The moves that drop something, keyed by the step entered. A return to Design from a later step
 * drops the approval and the slices (both in `design`, design-record.js approve), the Codex
 * attack (`attack`), the Publish review baseline (`sentToFix`, #162, not named to the owner),
 * the adopted pull requests (`adopted`, #221: normal work starts again, not named to the owner)
 * and the slices approved one by one (`partApproved`, #292, part of the approval), the time
 * Plan was entered and the steps an outside landing skipped (`plannedAt`, `skippedSteps`, #340);
 * the published comment ids beside them (`published`, design-record.js setPublished) stay.
 * @type {Readonly<Record<string, MoveDrop>>} */
export const MOVE_DROPS = Object.freeze({
  design: Object.freeze({
    fields: Object.freeze(
      /** @type {const} */ ([
        "design",
        "attack",
        "sentToFix",
        "adopted",
        "partApproved",
        "plannedAt",
        "skippedSteps",
      ]),
    ),
    text: "the approved Design, its Codex attack and its slices",
  }),
});

/**
 * `state` without the fields `drop` deletes. When the approved Design is dropped, its decisions to
 * keep stay as `earlierKeep` (#235), so the re-design is compared with them; a dropped Design that
 * kept none leaves no `earlierKeep`. @param {FlowState} state @param {MoveDrop} drop @returns {FlowState}
 */
export function applyDrop(state, drop) {
  const next = { ...state };
  for (const field of drop.fields) delete next[field];
  if (drop.fields.includes("design") && state.design) {
    const keep = state.design.keep ?? [];
    if (keep.length > 0) next.earlierKeep = keep.map((k) => ({ ...k }));
    else delete next.earlierKeep;
  }
  return next;
}

/** The steps after Design: a return to Design from one of them drops (MOVE_DROPS.design). */
const AFTER_DESIGN = new Set(STEP_IDS.slice(STEP_IDS.indexOf("design") + 1));

/** What the move of `state` to `to` drops, or undefined: a move in MOVE_DROPS made from a step
 * after Design, or from Waiting for the owner entered from one. The caller asks only for a move
 * the machine allows. @param {FlowState} state @param {string | undefined} to
 * @returns {MoveDrop | undefined} */
export function dropsOf(state, to) {
  const drop = to ? MOVE_DROPS[to] : undefined;
  const at = state.at === "waiting-owner" ? state.from : state.at;
  if (!drop || !at || !AFTER_DESIGN.has(at)) return undefined;
  // On the small route (#324) there is no Design to cancel: the move ends the short path
  // (flow-machine.js enter drops the route).
  return state.route === "small" && to === "design" ? { ...drop, text: SMALL_DROP } : drop;
}

/** What a return to Design cancels on the small route, said to the owner. */
const SMALL_DROP = "the short path: the issue takes a Design, its approval and its attack";
