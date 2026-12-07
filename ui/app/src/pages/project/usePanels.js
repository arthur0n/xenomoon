// Side panel state of the project page: start state, body classes, toggle and scrim tap, built
// on the pure rules of core/panel-prefs.js. The activity panel is not built yet: it stays
// collapsed and its stored choice (shared with the old page) is never written from here.
import { useCallback, useEffect, useState } from "react";
import {
  PANELS,
  persistPanels,
  scrimTap,
  startState,
  togglePanel,
} from "../../core/panel-prefs.js";

/** @typedef {import("../../core/panel-prefs.js").PanelState} PanelState */
/** @typedef {import("../../core/panel-prefs.js").PanelName} PanelName */

/** Panels this page persists today; "activity" joins when the activity panel is built. */
const OWNED = /** @type {PanelName[]} */ (["sidebar"]);

/** @type {import("../../core/panel-prefs.js").PrefStorage} */
const NO_STORAGE = { getItem: () => null, setItem: () => {} };

/** localStorage, or a no-op store where reading the property itself throws (blocked storage). */
function prefStorage() {
  try {
    return window.localStorage;
  } catch {
    return NO_STORAGE;
  }
}

/** @param {PanelState} s @returns {PanelState} the state with the unbuilt activity panel collapsed */
const withActivityCollapsed = (s) => ({ ...s, activity: true });

/** The page's start state from storage and the window, as the old page computes it. */
export function readStartPanels() {
  const view = {
    portrait: window.matchMedia("(orientation: portrait)").matches,
    width: window.innerWidth,
  };
  return withActivityCollapsed(startState(prefStorage(), view));
}

/** Put exactly the collapse classes of `state` on `body` (idempotent).
 * @param {HTMLElement} body @param {PanelState} state */
export function applyPanelClasses(body, state) {
  for (const name of /** @type {PanelName[]} */ (["sidebar", "activity"])) {
    body.classList.toggle(PANELS[name].bodyClass, state[name]);
  }
}

/** @param {{ state: PanelState, persist: PanelName[] }} step @returns {PanelState} */
function commit(step) {
  const state = withActivityCollapsed(step.state);
  persistPanels(
    prefStorage(),
    state,
    step.persist.filter((n) => OWNED.includes(n)),
  );
  return state;
}

/** Panel state (true = collapsed) mirrored onto body classes, with the sidebar toggle and the scrim tap.
 * @param {PanelState} [initial] - start state already applied to body; read lazily when absent */
export default function usePanels(initial) {
  const [panels, setPanels] = useState(() => initial ?? readStartPanels());

  useEffect(() => {
    applyPanelClasses(document.body, panels);
  }, [panels]);

  // Storage is written in the click handler, never in a state updater (StrictMode runs those twice).
  const toggleSidebar = useCallback(() => {
    setPanels(commit(togglePanel(panels, "sidebar", window.innerWidth)));
  }, [panels]);
  const tapScrim = useCallback(() => {
    setPanels(commit(scrimTap()));
  }, []);

  return { panels, toggleSidebar, tapScrim };
}
