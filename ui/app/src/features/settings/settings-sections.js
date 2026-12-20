// Pure rules of the Settings window's section list (SettingsModal.jsx): the four sections in order,
// and which one a key press on the list moves to.

/** @typedef {"agents" | "skills" | "tokens" | "orchestrator"} SectionKey */

/** The sections in list order; the window opens on the first. @type {readonly { key: SectionKey, label: string }[]} */
export const SECTIONS = Object.freeze([
  { key: "agents", label: "External agents" },
  { key: "skills", label: "Skills" },
  { key: "tokens", label: "Tokens" },
  { key: "orchestrator", label: "Orchestrator" },
]);

/** The section the window opens on. @type {SectionKey} */
export const FIRST_SECTION = "agents";

/**
 * The section a key on the vertical list moves to: ArrowDown/ArrowUp step and wrap around, Home and
 * End jump to the ends; any other key: null (the list does nothing with it).
 * @param {SectionKey} current @param {string} key @returns {SectionKey | null}
 */
export function sectionAfterKey(current, key) {
  const n = SECTIONS.length;
  const at = SECTIONS.findIndex((s) => s.key === current);
  /** @type {Record<string, number>} */
  const moves = { ArrowDown: (at + 1) % n, ArrowUp: (at - 1 + n) % n, Home: 0, End: n - 1 };
  const to = moves[key];
  return to === undefined ? null : (SECTIONS[to]?.key ?? null);
}
