// Test support (node --test only): a happy-dom window as the globals React DOM needs, plus mount and
// cleanup. Import it FIRST in a test file: react-dom/client decides at load time whether a DOM exists,
// so it is loaded here only after the globals are installed. Usage:
//   afterEach(cleanup); const { container } = mount(<X />); ... read container / document.body
import { Window } from "happy-dom";
import { act } from "react";

/** The one window of this test process (node --test runs each file in its own process). */
export const domWindow = new Window({ url: "http://localhost/" });

// Give the process every window property it lacks (document, navigator, HTMLElement, MouseEvent…).
// Names Node already has (Event, EventTarget, URL, timers, console…) stay Node's own.
for (const key of Object.getOwnPropertyNames(domWindow)) {
  if (!(key in globalThis)) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (domWindow))[key],
    });
  }
}
/** @type {{ IS_REACT_ACT_ENVIRONMENT?: boolean }} */ (globalThis).IS_REACT_ACT_ENVIRONMENT = true;

const { createRoot } = await import("react-dom/client");

/** @typedef {{ container: HTMLDivElement, rerender: (el: import("react").ReactNode) => void, unmount: () => void }} Mounted */

/** @type {Set<() => void>} */
const mounted = new Set();

/**
 * Render `element` into a fresh `div` appended to `document.body`, inside `act` (effects and state
 * updates are flushed before it returns). Portals land in `document.body`, outside `container`.
 * @param {import("react").ReactNode} element - wrap it in `<StrictMode>` to test StrictMode behaviour
 * @returns {Mounted}
 */
export function mount(element) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  /** @param {import("react").ReactNode} el */
  const render = (el) => {
    act(() => {
      root.render(el);
    });
  };
  render(element);
  const unmount = () => {
    if (!mounted.delete(unmount)) return;
    act(() => {
      root.unmount();
    });
    container.remove();
  };
  mounted.add(unmount);
  return { container, rerender: render, unmount };
}

/** Type `text` into an input or textarea as a person would: React's own value setter, then an
 * `input` event, inside `act`. @param {Element | null} el @param {string} text */
export function typeInto(el, text) {
  const box = /** @type {HTMLInputElement} */ (el);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")?.set;
  act(() => {
    setter?.call(box, text);
    box.dispatchEvent(
      /** @type {Event} */ (
        /** @type {unknown} */ (new domWindow.Event("input", { bubbles: true }))
      ),
    );
  });
}

/** Unmount every root `mount` made and empty `document.body`. Register it with `afterEach`. */
export function cleanup() {
  for (const unmount of [...mounted]) unmount();
  document.body.replaceChildren();
}
