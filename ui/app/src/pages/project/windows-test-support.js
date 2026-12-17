// Helpers the project page's window tests share: a stubbed fetch, settling, a click, a key press,
// opening a window by name and showing a Settings section (node --test only). Import test-dom.js first in the test that uses them.
import { domWindow } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { act } from "react";
import { modals } from "../../core/modals.js";

/**
 * Answer every fetch with the JSON `answer(url)` gives (restored by node:test after the test).
 * @param {import("node:test").TestContext} t
 * @param {(url: string) => unknown} answer
 */
export function stubFetch(t, answer) {
  t.mock.method(globalThis, "fetch", (/** @type {string} */ url) =>
    Promise.resolve({
      ok: true,
      headers: { get: () => "application/json" },
      json: () => Promise.resolve(answer(url)),
    }),
  );
}

/** Let the stubbed fetches answer and React render what they set. */
export async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Click the element `selector` finds in the body. @param {string} selector */
export function click(selector) {
  const el = document.body.querySelector(selector);
  assert.equal(el !== null, true, `${selector} is shown`);
  // happy-dom's MouseEvent is typed apart from lib.dom's Event; at run time it is the DOM's own.
  const event = /** @type {Event} */ (
    /** @type {unknown} */ (new domWindow.MouseEvent("click", { bubbles: true }))
  );
  act(() => {
    el?.dispatchEvent(event);
  });
}

/** @param {import("../../core/modals.js").ModalName} name */
export function open(name) {
  act(() => {
    modals.open(name);
  });
}

/** Press `key` on the element `selector` finds (the event bubbles). @param {string} selector @param {string} key */
export function press(selector, key) {
  const el = document.body.querySelector(selector);
  assert.equal(el !== null, true, `${selector} is shown`);
  const event = /** @type {Event} */ (
    /** @type {unknown} */ (
      new domWindow.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
    )
  );
  act(() => {
    el?.dispatchEvent(event);
  });
}

/** Show a section of the open Settings window by clicking its tab.
 * @param {import("../../features/settings/settings-sections.js").SectionKey} key */
export function showSection(key) {
  click(`#settings-tab-${key}`);
}
