// Which windows (modals) of the project page are open: the one place that says so. Several may be
// open at once (skill setup opens on top of skills). Opening an open window or closing a closed one
// keeps the same state object, so nobody is notified. An unknown name is ignored. `top` names the
// open window opened last: the one Escape closes.
import { createStore } from "zustand/vanilla";
import { useStore as useZustandStore } from "zustand";

/** @typedef {"settings" | "skills" | "skill-setup" | "autonomous" | "transcript"} ModalName */
/** @typedef {Readonly<Record<ModalName, boolean>>} ModalsState */

/** @type {readonly ModalName[]} */
export const MODAL_NAMES = Object.freeze([
  "settings",
  "skills",
  "skill-setup",
  "autonomous",
  "transcript",
]);

/** @param {unknown} name @returns {name is ModalName} */
const isName = (name) => MODAL_NAMES.includes(/** @type {ModalName} */ (name));

/**
 * @typedef {object} ModalsStore
 * @property {import("zustand/vanilla").StoreApi<ModalsState>} api - the Zustand store
 * @property {(name: ModalName) => void} open - show the window; no-op when already open
 * @property {(name: ModalName) => void} close - hide the window; no-op when already closed
 * @property {(name: ModalName) => boolean} isOpen - whether the window is shown
 * @property {() => ModalName | null} top - the open window opened last (the one on top), or null
 */

/** @returns {ModalsStore} */
export function makeModals() {
  const closed = /** @type {ModalsState} */ (
    Object.fromEntries(MODAL_NAMES.map((n) => [n, false]))
  );
  const api = createStore(/** @returns {ModalsState} */ () => closed);
  /** The open windows in the order they opened; the last one is on top. @type {ModalName[]} */
  const order = [];

  /** @param {ModalName} name @param {boolean} on */
  const set = (name, on) => {
    if (!isName(name) || api.getState()[name] === on) return;
    // The order changes before the state, so a listener already sees the new top.
    if (on) order.push(name);
    else order.splice(order.indexOf(name), 1);
    api.setState((s) => ({ ...s, [name]: on }), true);
  };

  return {
    api,
    open: (name) => {
      set(name, true);
    },
    close: (name) => {
      set(name, false);
    },
    isOpen: (name) => isName(name) && api.getState()[name],
    top: () => order.at(-1) ?? null,
  };
}

/** The page's one instance. */
export const modals = makeModals();

/**
 * React hook: whether the named window is open.
 * @param {ModalName} name
 * @param {ModalsStore} [store] - defaults to `modals`
 * @returns {boolean}
 */
export function useModalOpen(name, store = modals) {
  return useZustandStore(store.api, (s) => s[name] === true);
}
