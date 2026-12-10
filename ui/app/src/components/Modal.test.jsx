// Probe for page tests under StrictMode: a Modal opened through `modals.open` portals into
// document.body, closes on unmount, and opens again in a later test of the same process. Then the
// window's keys and focus: Escape closes the top window only, focus moves in and back.
import { cleanup, domWindow, mount } from "../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { StrictMode, act } from "react";
import { MODAL_NAMES, modals } from "../core/modals.js";
import { Modal } from "./Modal.jsx";

afterEach(() => {
  cleanup();
  for (const name of MODAL_NAMES) modals.close(name);
});

/** Mount a closed settings Modal under StrictMode, open it, return the overlay found in body. */
function openSettings() {
  const view = mount(
    <StrictMode>
      <Modal name="settings" id="settings-modal" head="Settings">
        <p>modal body</p>
      </Modal>
    </StrictMode>,
  );
  assert.equal(document.getElementById("settings-modal"), null);
  act(() => {
    modals.open("settings");
  });
  return { view, overlay: document.getElementById("settings-modal") };
}

test("modals.open portals the Modal into document.body; unmount removes it", () => {
  const { view, overlay } = openSettings();
  assert.ok(overlay, "overlay is in the document");
  assert.equal(overlay.parentElement, document.body, "portalled to body, not the container");
  assert.equal(view.container.contains(overlay), false);
  assert.equal(overlay.querySelector(".modal-head")?.textContent, "Settings");
  view.unmount();
  assert.equal(document.getElementById("settings-modal"), null);
});

test("a second test in the same process starts closed and opens again", () => {
  assert.equal(modals.isOpen("settings"), false, "afterEach reset the modal state");
  const { overlay } = openSettings();
  assert.equal(overlay?.querySelector("p")?.textContent, "modal body");
});

/**
 * Press a key on `target` (bubbles to document, where the windows listen).
 * @param {EventTarget} target @param {string} key @param {boolean} [isComposing]
 * @returns {boolean} whether the key was consumed (preventDefault)
 */
function press(target, key, isComposing = false) {
  // happy-dom's KeyboardEvent is typed apart from lib.dom's Event; at run time it is the DOM's own.
  const event = /** @type {Event} */ (
    /** @type {unknown} */ (
      new domWindow.KeyboardEvent("keydown", { key, isComposing, bubbles: true, cancelable: true })
    )
  );
  act(() => {
    target.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

/** Two windows with a field each, and a button outside that opens them. */
function twoWindows() {
  return mount(
    <>
      <button type="button" id="opener">
        open
      </button>
      <Modal name="settings" id="settings-modal" head="Settings">
        <input id="settings-field" />
      </Modal>
      <Modal name="skills" id="skills-modal" head="Skills">
        <input id="skills-field" />
      </Modal>
    </>,
  );
}

/** @param {import("../core/modals.js").ModalName} name */
function open(name) {
  act(() => {
    modals.open(name);
  });
}

const focusedId = () => document.activeElement?.id ?? "";

test("Escape typed in a field of the window closes it, and the key is consumed", () => {
  twoWindows();
  open("settings");
  const field = document.getElementById("settings-field");
  assert.equal(press(field ?? document, "Escape"), true, "consumed");
  assert.equal(modals.isOpen("settings"), false);
  assert.equal(document.getElementById("settings-modal"), null);
});

test("another key, or Escape during an IME composition, leaves the window open", () => {
  twoWindows();
  open("settings");
  assert.equal(press(document, "Enter"), false);
  assert.equal(press(document, "Escape", true), false);
  assert.equal(modals.isOpen("settings"), true);
});

test("a click on the backdrop still closes the window", () => {
  twoWindows();
  open("settings");
  const overlay = document.getElementById("settings-modal");
  act(() => {
    overlay?.dispatchEvent(
      /** @type {Event} */ (
        /** @type {unknown} */ (new domWindow.MouseEvent("click", { bubbles: true }))
      ),
    );
  });
  assert.equal(modals.isOpen("settings"), false);
});

test("with two windows open, one Escape closes only the top one", () => {
  twoWindows();
  open("skills");
  open("settings");
  press(document, "Escape");
  assert.deepEqual([modals.isOpen("skills"), modals.isOpen("settings")], [true, false]);
  press(document, "Escape");
  assert.deepEqual([modals.isOpen("skills"), modals.isOpen("settings")], [false, false]);
});

test("one Escape closes one window even when the window below listens after the top one", () => {
  // The lower window is built after the top one (as when it crashes and shows its message): its
  // listener runs second, after the top window closed and it became the top.
  open("settings");
  mount(
    <Modal name="skills" id="skills-modal" head="Skills">
      <input id="skills-field" />
    </Modal>,
  );
  open("skills");
  mount(
    <Modal name="settings" id="settings-modal" head="Settings">
      <input id="settings-field" />
    </Modal>,
  );
  press(document, "Escape");
  assert.deepEqual([modals.isOpen("skills"), modals.isOpen("settings")], [false, true]);
});

test("focus moves to the window's first field on open and back to the opener on close", () => {
  twoWindows();
  document.getElementById("opener")?.focus();
  open("settings");
  assert.equal(focusedId(), "settings-field");
  press(document, "Escape");
  assert.equal(focusedId(), "opener");
});

/** @param {import("../core/modals.js").ModalName} name */
function close(name) {
  act(() => {
    modals.close(name);
  });
}

test("a window closed while focus sits inside it (not by Escape) returns focus to the opener", () => {
  twoWindows();
  document.getElementById("opener")?.focus();
  open("settings");
  close("settings");
  assert.equal(focusedId(), "opener");
});

test("focus the user moved outside a window before it closes stays where it is", () => {
  // As a background save that closes the window after the user went on typing in the chat input.
  twoWindows();
  mount(<textarea id="composer" />);
  document.getElementById("opener")?.focus();
  open("settings");
  document.getElementById("composer")?.focus();
  close("settings");
  assert.equal(focusedId(), "composer");
});

test("closing a lower window leaves focus in the window still open", () => {
  twoWindows();
  document.getElementById("opener")?.focus();
  open("skills");
  open("settings");
  assert.equal(focusedId(), "settings-field");
  close("skills");
  assert.equal(focusedId(), "settings-field");
});

test("a window with nothing focusable takes focus on its frame", () => {
  openSettings();
  assert.equal(document.activeElement?.className, "modal");
});

test("a window that focuses a field of its own keeps it", () => {
  mount(
    <Modal name="settings" id="settings-modal" head="Settings">
      <input id="first" />
      <input id="own" autoFocus />
    </Modal>,
  );
  open("settings");
  assert.equal(focusedId(), "own");
});
