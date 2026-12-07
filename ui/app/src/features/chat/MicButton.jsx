// Hold-to-talk mic of the composer (index.html:258-278). The old module dictation-input.js owns
// the button's disabled, title, "listening" class and data-state and the hint's text: React
// renders none of them, so the two never write the same thing. Composer renders the hint itself
// (it sits outside .composer) and calls useDictation once both elements exist.
import { useCallback, useEffect, useRef } from "react";
import { attachDictation } from "../../../../client/features/chat/dictation-input.js";

/**
 * Attaches dictation once and detaches on unmount; under StrictMode's double effect the first
 * instance is detached before the second attaches, so one stays live. Returns a stable `cancel`
 * that closes the live instance's current hold (the composer calls it after every send).
 * @param {{
 *   boxRef: import("react").RefObject<HTMLTextAreaElement | null>,
 *   buttonRef: import("react").RefObject<HTMLButtonElement | null>,
 *   hintRef: import("react").RefObject<HTMLDivElement | null>,
 *   onChange: () => void,
 * }} refs onChange is read once, at attach: pass a function that reads its refs itself.
 * @returns {() => void} cancel
 */
export function useDictation({ boxRef, buttonRef, hintRef, onChange }) {
  /** @type {import("react").RefObject<(() => void) | null>} */
  const cancelRef = useRef(null);
  useEffect(() => {
    const textarea = boxRef.current;
    const button = buttonRef.current;
    if (!textarea || !button) return;
    const { detach, cancel } = attachDictation({
      textarea,
      button,
      hint: hintRef.current ?? undefined,
      onChange,
    });
    cancelRef.current = cancel;
    return () => {
      cancelRef.current = null;
      detach();
    };
    // eslint has no react-hooks plugin here; the refs are stable and onChange is read once.
  }, []);
  return useCallback(() => {
    cancelRef.current?.();
  }, []);
}

/** @param {{ buttonRef: import("react").RefObject<HTMLButtonElement | null> }} props */
export default function MicButton({ buttonRef }) {
  return (
    <button
      className="btn mic-btn"
      id="mic-btn"
      type="button"
      aria-label="Hold to talk"
      ref={buttonRef}
    >
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0" />
        <path d="M12 18v3" />
      </svg>
    </button>
  );
}
