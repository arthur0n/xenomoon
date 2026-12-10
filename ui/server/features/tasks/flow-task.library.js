// The flow's library rules (#76): Build is not left for Review while a stored client record (a
// decision to keep, a held rule) is not landed in the change folder; a held record goes on the flow
// by kind/slug. Pure: the count is computed by the caller and passed in.

/** The stored client records of an issue missing or different in its change folder.
 * @typedef {(issue: string) => number} UnlandedCount */

/** The move the rule guards. */
export const LAND_MOVE = "build>review";

/**
 * Why move `key` of `issue` is refused for unlanded decisions to keep, or null. Asked only for
 * LAND_MOVE and only when the caller gave `unlandedCount`.
 * @param {string} key  `from>to` @param {string} issue @param {UnlandedCount} [unlandedCount]
 * @returns {string | null}
 */
export function landRefusal(key, issue, unlandedCount) {
  if (key !== LAND_MOVE || !unlandedCount) return null;
  const n = unlandedCount(issue);
  return n > 0
    ? `Run the library tool with action land for issue ${issue} first: ${n} stored record(s) (decisions to keep, held records) are not in the change folder.`
    : null;
}

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").HeldRecord} HeldRecord */

/**
 * The flow with `rec` held on it: a held record of the same kind/slug is replaced in its place
 * (the owner corrected it), else `rec` is added last. Shaped for tasks-store.js writeFlowRecord.
 * @param {FlowState} flow @param {HeldRecord} rec
 * @returns {{ state: FlowState, replaced: boolean }}
 */
export function holdRecord(flow, rec) {
  const held = flow.held ?? [];
  const at = held.findIndex((h) => h.kind === rec.kind && h.slug === rec.slug);
  const next = at < 0 ? [...held, rec] : held.map((h, i) => (i === at ? rec : h));
  return { state: { ...flow, held: next }, replaced: at >= 0 };
}
