// Keys and focus of the project page's windows (Modal). Escape closes the window on top (modals.top),
// the same close a click on its backdrop makes; an IME composition's Escape is not a close. Focus
// moves into a window when it opens, unless the window focused a field of its own, and goes back to
// where it was when the window opened once it closes (also a crashed window: its message sits in the
// same frame), but only while focus is still inside that window or nowhere: focus the user moved
// elsewhere (the chat input, another open window) is left alone. No focus trap: Tab can still leave
// the window.
import { useEffect } from "react";
import { MODAL_NAMES, modals } from "../core/modals.js";

/** What can take focus inside a window, in document order. */
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Where focus was when each open window opened. @type {Map<import("../core/modals.js").ModalName, Element | null>} */
const openers = new Map();

/** The frame of each mounted window, registered by useFocusIn. @type {Map<import("../core/modals.js").ModalName, HTMLElement>} */
const frames = new Map();

/**
 * Whether focus may go back to the opener of a closing window: focus is inside its frame, or nowhere.
 * @param {HTMLElement | undefined} frame
 */
function focusIsHereOrNowhere(frame) {
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  return frame?.contains(active) === true;
}

// Read on the state change itself: on open the window is not rendered yet, so focus is still on the
// opener; on close focus moves back before React removes the window. A nested window's opener sits in
// its parent window; when that parent closed first, the opener is gone and focus stays where it is.
modals.api.subscribe((state, prev) => {
  for (const name of MODAL_NAMES) {
    if (state[name] && !prev[name]) openers.set(name, document.activeElement);
    if (state[name] || !prev[name]) continue;
    const opener = openers.get(name);
    openers.delete(name);
    if (!(opener instanceof HTMLElement) || !opener.isConnected) continue;
    if (focusIsHereOrNowhere(frames.get(name))) opener.focus({ preventScroll: true });
  }
});

/**
 * Close the named window on Escape while it is the window on top. The key is consumed, so no other
 * window and no page handler also acts on it.
 * @param {import("../core/modals.js").ModalName} name
 */
export function useEscapeClose(name) {
  useEffect(() => {
    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
      if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
      if (modals.top() !== name) return;
      e.preventDefault();
      e.stopPropagation();
      modals.close(name);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [name]);
}

/**
 * Move focus into the window's frame when it is shown: to its first focusable element, else to the
 * frame itself (tabIndex -1). Runs after the window's own effects and autoFocus, so a field the window
 * focused itself keeps the focus. The frame is registered for its name while mounted, so the close
 * above can tell whether focus is still inside it.
 * @param {import("../core/modals.js").ModalName} name
 * @param {import("react").RefObject<HTMLElement | null>} ref - the window's frame
 */
export function useFocusIn(name, ref) {
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    frames.set(name, frame);
    if (!frame.contains(document.activeElement)) {
      /** @type {HTMLElement | null} */
      const first = frame.querySelector(FOCUSABLE);
      (first ?? frame).focus();
    }
    return () => {
      if (frames.get(name) === frame) frames.delete(name);
    };
  }, [name, ref]);
}
