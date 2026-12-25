// The hub view's `macCheck` (#260), shared by the hub (ui/server/features/hub/mac-check.js) and
// the hub page (ui/app/src/pages/hub/hub-api.js): the last Mac check's result, when it ran
// (`checkedAt`, not `at`: hubChangeKey drops every `at`) and how many points are new.

/** @typedef {{ state: "ok" | "new" | "failed", checkedAt: string, news: number }} MacCheckView */

/** @param {unknown} v @returns {v is MacCheckView} */
export function isMacCheckView(v) {
  if (!v || typeof v !== "object") return false;
  const { state, checkedAt, news } = /** @type {Record<string, unknown>} */ (v);
  return (
    (state === "ok" || state === "new" || state === "failed") &&
    typeof checkedAt === "string" &&
    typeof news === "number"
  );
}
