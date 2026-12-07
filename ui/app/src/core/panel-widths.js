// Panel seam rules for the React page: stored widths, the width from the pointer, and a DOM-free
// drag driver. Mirrors ui/client/core/resize.js:5-31 and 125-155 (a DOM module that cannot be
// imported); same storage key and JSON shape, so both pages read each other's widths.
// Storage, CSS variables and the body class are passed in; nothing is read at module load.

/** @typedef {"sidebar" | "activity"} SeamName */
/** @typedef {{ sidebar?: number, activity?: number }} Widths */
/** @typedef {Pick<Storage, "getItem" | "setItem">} WidthStorage */
/**
 * @typedef {object} Seam
 * @property {string} id         - the seam element's id (ui/index.html)
 * @property {string} cssVar     - root CSS variable the grid reads (agent-ui.css)
 * @property {"left" | "right"} side - which edge the panel is on
 * @property {number} min
 * @property {number} max
 * @property {number} default    - used when the variable does not parse (resize.js:26-27)
 */

/** localStorage key, shared with the old page (resize.js:6). */
export const WIDTHS_KEY = "xenomoon-panel-widths";

/** @type {Readonly<Record<SeamName, Readonly<Seam>>>} limits from ui/client/core/main.js:26-27 */
export const SEAMS = Object.freeze({
  sidebar: Object.freeze({
    id: "resize-sidebar",
    cssVar: "--sidebar-w",
    side: /** @type {"left"} */ ("left"),
    min: 180,
    max: 420,
    default: 252,
  }),
  activity: Object.freeze({
    id: "resize-activity",
    cssVar: "--activity-w",
    side: /** @type {"right"} */ ("right"),
    min: 260,
    max: 560,
    default: 356,
  }),
});

const NAMES = /** @type {SeamName[]} */ (["sidebar", "activity"]);

/** localStorage read at call time, so a blocked storage throws inside the callers' try. */
export const browserStorage = /** @type {WidthStorage} */ ({
  getItem: (k) => window.localStorage.getItem(k),
  setItem: (k, v) => {
    window.localStorage.setItem(k, v);
  },
});

/** @param {Readonly<Seam>} seam @param {number} w */
const clamp = (seam, w) => Math.max(seam.min, Math.min(seam.max, w));

/** Stored widths, each clamped into its seam's limits. A missing key, invalid JSON, a throwing
 * storage, or a value that is not a positive finite number gives no width for that panel.
 * @param {WidthStorage} storage @returns {Widths} */
export function readWidths(storage) {
  /** @type {unknown} */
  let saved;
  try {
    saved = JSON.parse(storage.getItem(WIDTHS_KEY) ?? "{}");
  } catch {
    return {};
  }
  if (typeof saved !== "object" || saved === null) return {};
  const rec = /** @type {Record<string, unknown>} */ (saved);
  /** @type {Widths} */
  const out = {};
  for (const n of NAMES) {
    const v = rec[n];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) out[n] = clamp(SEAMS[n], v);
  }
  return out;
}

/** Put the stored widths on the root variables (resize.js:10-18).
 * @param {WidthStorage} storage @param {(cssVar: string, px: number) => void} setVar */
export function restoreWidths(storage, setVar) {
  const w = readWidths(storage);
  for (const n of NAMES) {
    const px = w[n];
    if (px !== undefined) setVar(SEAMS[n].cssVar, px);
  }
}

/** The panel width for a pointer x, clamped (resize.js:141-142).
 * @param {Readonly<Seam>} seam @param {number} clientX @param {number} innerWidth */
export const widthFromPointer = (seam, clientX, innerWidth) =>
  clamp(seam, seam.side === "left" ? clientX : innerWidth - clientX);

/** Both current widths from the computed variables, the default when one does not parse
 * (resize.js:21-28). @param {(cssVar: string) => string} getVar @returns {Required<Widths>} */
export const widthsFromStyle = (getVar) => ({
  sidebar: parseInt(getVar(SEAMS.sidebar.cssVar)) || SEAMS.sidebar.default,
  activity: parseInt(getVar(SEAMS.activity.cssVar)) || SEAMS.activity.default,
});

/** Write `{ sidebar, activity }` under the shared key; a throwing storage is ignored.
 * @param {WidthStorage} storage @param {Widths} widths */
export function persistWidths(storage, widths) {
  try {
    storage.setItem(
      WIDTHS_KEY,
      JSON.stringify({ sidebar: widths.sidebar, activity: widths.activity }),
    );
  } catch {}
}

/**
 * @typedef {object} DragDeps
 * @property {Readonly<Seam>} seam
 * @property {(px: number) => void} setVar - set the seam's CSS variable
 * @property {() => Widths} getWidths - both panels' current widths, read at the end
 * @property {WidthStorage} storage
 * @property {{ add: () => void, remove: () => void }} bodyClass - the `resizing` class
 * @property {() => number} innerWidth
 */

/** One drag of one seam: idle → active (start) → done (finish). `finish` is the single end path:
 * it removes the class and persists once; later calls, and `move` outside the active phase, do nothing.
 * @param {DragDeps} deps @returns {{ start(): void, move(clientX: number): void, finish(): void }} */
export function makeDrag({ seam, setVar, getWidths, storage, bodyClass, innerWidth }) {
  /** @type {"idle" | "active" | "done"} */
  let phase = "idle";
  return {
    start() {
      if (phase !== "idle") return;
      phase = "active";
      bodyClass.add();
    },
    move(clientX) {
      if (phase === "active") setVar(widthFromPointer(seam, clientX, innerWidth()));
    },
    finish() {
      if (phase !== "active") return;
      phase = "done";
      bodyClass.remove();
      persistWidths(storage, getWidths());
    },
  };
}
