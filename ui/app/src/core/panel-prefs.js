// Side panel rules for the React page: start state, toggle step, scrim, stored choice.
// Storage and window facts are passed in; nothing is read at module load.

/** @typedef {"sidebar" | "activity"} PanelName */
/** @typedef {{ sidebar: boolean, activity: boolean }} PanelState - true = collapsed */
/** @typedef {Pick<Storage, "getItem" | "setItem">} PrefStorage */

/**
 * @typedef {object} Panel
 * @property {string} key       - localStorage key of the stored choice
 * @property {string} bodyClass - class on <body> that pages/project/frame.css collapses on
 * @property {string} btnId     - the topbar button's id
 * @property {string} glyphIn   - glyph while collapsed
 * @property {string} glyphOut  - glyph while open
 * @property {string} label     - panel name for the button title
 */

/** Widths: drawers and "one at a time" at or under this (css @media 720px). */
export const SMALL_MAX = 720;
/** Under this width the side panel starts collapsed. */
export const NARROW_BELOW = 1080;

/** @type {Readonly<Record<PanelName, Readonly<Panel>>>} */
export const PANELS = Object.freeze({
  sidebar: Object.freeze({
    key: "xenomoon-sidebar-collapsed",
    bodyClass: "sidebar-collapsed",
    btnId: "sidebar-toggle",
    glyphIn: "»",
    glyphOut: "«",
    label: "the side panel",
  }),
  activity: Object.freeze({
    key: "xenomoon-activity-collapsed",
    bodyClass: "hide-activity",
    btnId: "activity-toggle",
    glyphIn: "«",
    glyphOut: "»",
    label: "the activity panel",
  }),
});

/** @param {PanelName} name @returns {PanelName} */
const otherOf = (name) => (name === "sidebar" ? "activity" : "sidebar");

/** @param {number} width */
export const isSmall = (width) => width <= SMALL_MAX;

/** Stored choice: "1" collapsed, any other stored string open, absent or throwing → undefined.
 * @param {PrefStorage} storage @param {PanelName} name @returns {boolean | undefined} */
export function readPanelPref(storage, name) {
  try {
    const v = storage.getItem(PANELS[name].key);
    return v === null ? undefined : v === "1";
  } catch {
    return undefined;
  }
}

/** Write "1"/"0" ; a failing storage is ignored.
 * @param {PrefStorage} storage @param {PanelName} name @param {boolean} collapsed */
export function writePanelPref(storage, name, collapsed) {
  try {
    storage.setItem(PANELS[name].key, collapsed ? "1" : "0");
  } catch {}
}

/** Write the listed panels' state. @param {PrefStorage} storage @param {PanelState} state @param {PanelName[]} names */
export function persistPanels(storage, state, names) {
  for (const n of names) writePanelPref(storage, n, state[n]);
}

/** Start state: stored choice, else the default. On a small screen the
 * panels are overlapping drawers, so when both would start open the activity panel starts collapsed
 * (the side panel wins). Nothing is written: a desktop's stored choice survives.
 * @param {PrefStorage} storage @param {{ portrait: boolean, width: number }} view @returns {PanelState} */
export function startState(storage, { portrait, width }) {
  const sidebar = readPanelPref(storage, "sidebar") ?? (portrait || width < NARROW_BELOW);
  const activity = readPanelPref(storage, "activity") ?? isSmall(width);
  return { sidebar, activity: activity || (isSmall(width) && !sidebar) };
}

/** A button press: flip the pressed panel and persist it; opening one on a
 * small screen also collapses the other and persists it ("one drawer at a time").
 * @param {PanelState} state @param {PanelName} pressed @param {number} width
 * @returns {{ state: PanelState, persist: PanelName[] }} */
export function togglePanel(state, pressed, width) {
  const opening = state[pressed];
  const next = { ...state, [pressed]: !opening };
  /** @type {PanelName[]} */
  const persist = [pressed];
  if (opening && isSmall(width)) {
    const other = otherOf(pressed);
    next[other] = true;
    persist.push(other);
  }
  return { state: next, persist };
}

/** The scrim shows on small screens while either drawer is open (pages/project/small-screens.css .scrim rules).
 * @param {PanelState} state @param {number} width */
export const scrimShown = (state, width) => isSmall(width) && (!state.sidebar || !state.activity);

/** A scrim tap collapses both panels and persists both.
 * @returns {{ state: PanelState, persist: PanelName[] }} */
export const scrimTap = () => ({
  state: { sidebar: true, activity: true },
  persist: /** @type {PanelName[]} */ (["sidebar", "activity"]),
});

/** What the topbar button shows.
 * @param {PanelName} name @param {boolean} collapsed
 * @returns {{ glyph: string, title: string, ariaExpanded: "true" | "false" }} */
export function panelButton(name, collapsed) {
  const p = PANELS[name];
  return {
    glyph: collapsed ? p.glyphIn : p.glyphOut,
    title: `${collapsed ? "Show" : "Hide"} ${p.label}`,
    ariaExpanded: collapsed ? "false" : "true",
  };
}
