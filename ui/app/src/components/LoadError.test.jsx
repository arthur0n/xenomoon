// LoadError: the failure text and "Try again", which calls onRetry; disabled while busy.
import { cleanup, domWindow, mount } from "../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { LoadError } from "./LoadError.jsx";

afterEach(cleanup);

/** @param {HTMLElement} container */
function clickRetry(container) {
  // happy-dom's MouseEvent is typed apart from lib.dom's Event; at run time it is the DOM's own.
  const event = /** @type {Event} */ (
    /** @type {unknown} */ (new domWindow.MouseEvent("click", { bubbles: true }))
  );
  act(() => {
    container.querySelector("button")?.dispatchEvent(event);
  });
}

void test("shows the text and Try again, which calls onRetry once", () => {
  let retries = 0;
  const { container } = mount(<LoadError message="no data" onRetry={() => (retries += 1)} />);
  assert.equal(container.querySelector(".load-error-text")?.textContent, "no data");
  assert.equal(container.querySelector("button")?.textContent, "Try again");
  clickRetry(container);
  assert.equal(retries, 1);
});

void test("while busy the button is disabled and a click calls nothing", () => {
  let retries = 0;
  const { container } = mount(<LoadError message="no data" busy onRetry={() => (retries += 1)} />);
  assert.equal(container.querySelector("button")?.disabled, true);
  clickRetry(container);
  assert.equal(retries, 0);
});
