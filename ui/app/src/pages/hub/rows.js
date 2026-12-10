// The hub page's list logic lives in ui/lib/hub-rows.js (shared with the CLI); this file keeps the
// page's import path and type names.

export {
  LABELS,
  screenOf,
  nameOf,
  addressOf,
  tabNameOf,
  actionsOf,
  rowSections,
} from "../../../../lib/hub-rows.js";

/** @typedef {import("../../../../lib/hub-rows.js").HubViewRow} HubViewRow */
/** @typedef {import("../../../../lib/hub-rows.js").HubView} HubView */
/** @typedef {import("../../../../lib/hub-rows.js").ScreenState} ScreenState */
/** @typedef {import("../../../../lib/hub-rows.js").RowScreen} RowScreen */
/** @typedef {import("../../../../lib/hub-rows.js").RowActions} RowActions */
/** @typedef {import("../../../../lib/hub-rows.js").RowItem} RowItem */
/** @typedef {import("../../../../lib/hub-rows.js").RowSection} RowSection */
