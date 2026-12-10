// Probe for page tests under StrictMode: a Modal opened through `modals.open` portals into
// document.body, closes on unmount, and opens again in a later test of the same process.
import { cleanup, mount } from "../core/test-dom.js";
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
