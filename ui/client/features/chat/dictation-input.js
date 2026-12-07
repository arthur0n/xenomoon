// Hold-to-talk wiring between a dictation and ANY text input. It imports only
// ./dictation.js and gets every element as an argument, so it has no way to send a
// message: it only writes the input's value and caret.
import { createDictation, insertAt } from "./dictation.js";

/** @typedef {import("./dictation.js").DictationState} DictationState */

/**
 * @typedef {object} DictationTextarea
 * @property {string} value
 * @property {number | null} selectionStart null on input types without a selection (lib.dom.d.ts HTMLInputElement)
 * @property {number | null} selectionEnd
 * @property {(start: number, end: number) => void} setSelectionRange
 * @property {() => void} focus
 */

/**
 * @typedef {object} DictationButton
 * @property {boolean} disabled
 * @property {string} title
 * @property {{ toggle: (token: string, force?: boolean) => unknown }} classList
 * @property {{ [key: string]: string | undefined }} dataset
 * @property {(type: "pointerdown", listener: (event: { button: number, preventDefault: () => void }) => void) => void} addEventListener
 * @property {(type: "pointerdown", listener: (event: { button: number, preventDefault: () => void }) => void) => void} removeEventListener
 */

/** @typedef {{ textContent: string | null }} DictationHint */

/**
 * @typedef {object} DictationWindow
 * @property {(type: "pointerup" | "pointercancel" | "blur", listener: () => void) => void} addEventListener
 * @property {(type: "pointerup" | "pointercancel" | "blur", listener: () => void) => void} removeEventListener
 */

/** @type {Record<DictationState, string>} */
const TITLES = {
  unsupported: "Dictation is not available",
  denied: "Microphone access was blocked",
  downloading: "Downloading the dictation language pack…",
  "needs-download": "Hold to download the dictation language pack (one time)",
  ready: "Hold to talk",
  listening: "Listening… release to stop",
};

/**
 * @param {{
 *   textarea: DictationTextarea,
 *   button: DictationButton,
 *   hint?: DictationHint,
 *   win?: DictationWindow,
 *   env?: object,
 *   onChange?: () => void,
 * }} options
 * @returns {{ release: () => void, detach: () => void, cancel: () => void }} detach releases a
 *   running hold, removes every listener this call added and silences every later dictation
 *   callback. cancel closes the current hold for good (after a send): it is released and its later
 *   results write nothing even when the input still holds what was written; listeners stay.
 */
export function attachDictation({ textarea, button, hint, win = window, env, onChange }) {
  /** @type {DictationState} */ let state = "unsupported";
  /** The hold owns the input only while its value is the one this module last wrote. */
  let holding = false;
  let written = "";
  let base = "";
  let selStart = 0;
  let selEnd = 0;
  /** After detach() nothing here writes the input, the button or the hint again. */
  let detached = false;

  /** @param {{ final: string, interim: string }} text */
  function onText({ final, interim }) {
    if (detached || !holding) return;
    if (textarea.value !== written) {
      // Somebody else changed the input (Send, a chip, typing): the hold is closed.
      holding = false;
      dictation.release();
      return;
    }
    const next = insertAt(base, selStart, selEnd, (final + interim).trim());
    textarea.value = next.value;
    // Read back: the element may normalise what was written (e.g. line endings).
    written = textarea.value;
    textarea.focus();
    textarea.setSelectionRange(next.caret, next.caret);
    onChange?.();
  }

  /**
   * @param {DictationState} next
   * @param {string} [reason]
   */
  function onState(next, reason) {
    if (detached) return;
    state = next;
    if (state !== "listening") holding = false;
    const blocked = state === "unsupported" || state === "denied";
    // No hint line while listening: it moved the page on every press; the button's colour says it.
    const busy = state === "downloading";
    button.disabled = blocked || busy;
    button.title = reason ?? TITLES[state];
    button.classList.toggle("listening", state === "listening");
    button.dataset.state = state;
    if (hint) hint.textContent = blocked || busy ? (reason ?? TITLES[state]) : "";
  }

  const dictation = createDictation({ onText, onState, env });

  /** @param {{ button: number, preventDefault: () => void }} event */
  const onDown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    // Only ready (listen) or needs-download (install) accept a press. While listening,
    // including after release until the end event, the open hold keeps its base.
    if (state !== "ready" && state !== "needs-download") return;
    base = written = textarea.value;
    selStart = textarea.selectionStart ?? base.length;
    selEnd = textarea.selectionEnd ?? selStart;
    dictation.press();
    // press() reports "listening" synchronously when a hold really starts.
    // (Read from the button: the narrowed `state` above does not see that change.)
    holding = button.dataset.state === "listening";
  };
  button.addEventListener("pointerdown", onDown);

  const release = () => {
    dictation.release();
  };
  win.addEventListener("pointerup", release);
  win.addEventListener("pointercancel", release);
  win.addEventListener("blur", release);

  const detach = () => {
    if (detached) return;
    dictation.release();
    detached = true;
    button.removeEventListener("pointerdown", onDown);
    win.removeEventListener("pointerup", release);
    win.removeEventListener("pointercancel", release);
    win.removeEventListener("blur", release);
  };

  const cancel = () => {
    if (!holding) return;
    holding = false;
    dictation.release();
  };

  void dictation.init();
  return { release, detach, cancel };
}
