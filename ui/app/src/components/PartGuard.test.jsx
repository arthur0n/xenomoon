// PartGuard: a crashed child shows the named message instead of taking the page down; "Try again"
// builds the part again; "Reload page" calls the given reload; `as`/`className` shape the message,
// `frame` wraps it; `onClose` adds "Close" (calls it, forgets the error); a new `resetOn` forgets the
// error; with no crash it adds no element.
import { cleanup, domWindow, mount } from "../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { StrictMode, act, useEffect } from "react";
import { PartGuard } from "./PartGuard.jsx";

afterEach(cleanup);

/** While true, `<Flaky />` throws while rendering. */
let broken = true;

function Flaky() {
  if (broken) throw new Error("list data is missing");
  return <p className="flaky">works</p>;
}

/**
 * Click the guard's button whose text is `label`.
 * @param {HTMLElement} container
 * @param {string} label
 */
function click(container, label) {
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === label);
  assert.ok(button, `button "${label}" is shown`);
  // happy-dom's MouseEvent is typed apart from lib.dom's Event; at run time it is the DOM's own.
  const event = /** @type {Event} */ (
    /** @type {unknown} */ (new domWindow.MouseEvent("click", { bubbles: true }))
  );
  act(() => {
    button.dispatchEvent(event);
  });
}

/**
 * Stub console.error for this test (restored by node:test after it) and count our own crash lines.
 * @param {import("node:test").TestContext} t
 */
function stubConsole(t) {
  const error = t.mock.method(console, "error", () => {});
  return () =>
    error.mock.calls.filter((c) => c.arguments[0] === "The task list stopped working:").length;
}

/** @param {{ reload?: () => void, onClose?: () => void }} [props] */
function guarded(props = {}) {
  return (
    <StrictMode>
      <PartGuard part="task list" {...props}>
        <Flaky />
      </PartGuard>
    </StrictMode>
  );
}

void test("a crashed child shows the part's name and the error text, and is logged", (t) => {
  const ours = stubConsole(t);
  broken = true;
  const { container } = mount(guarded());
  assert.equal(
    container.querySelector(".part-guard-title")?.textContent,
    "The task list stopped working.",
  );
  assert.equal(container.querySelector(".part-guard-error")?.textContent, "list data is missing");
  assert.equal(ours(), 1, "console.error names the part once");
});

void test("Try again builds the part again", (t) => {
  stubConsole(t);
  broken = true;
  const { container } = mount(guarded());
  broken = false;
  click(container, "Try again");
  // Compare plain values only: printing a happy-dom node in a failed assertion hangs the run.
  assert.equal(container.querySelector(".part-guard") === null, true, "the message is gone");
  assert.equal(container.querySelector(".flaky")?.textContent, "works");
});

void test("Try again on a child that still throws shows the message again", (t) => {
  const ours = stubConsole(t);
  broken = true;
  const { container } = mount(guarded());
  click(container, "Try again");
  assert.equal(
    container.querySelector(".part-guard-title")?.textContent,
    "The task list stopped working.",
  );
  assert.equal(ours(), 2, "the second crash is caught and logged too");
});

void test("as and className set the message's element and classes", (t) => {
  stubConsole(t);
  broken = true;
  const { container } = mount(
    <ul>
      <PartGuard part="task list" as="li" className="row">
        <Flaky />
      </PartGuard>
    </ul>,
  );
  const message = container.querySelector("ul > .part-guard");
  assert.equal(message?.tagName, "LI");
  assert.equal(message?.className, "part-guard row");
});

void test("frame wraps the message", (t) => {
  stubConsole(t);
  broken = true;
  const { container } = mount(
    <PartGuard part="task list" frame={(m) => <section className="frame">{m}</section>}>
      <Flaky />
    </PartGuard>,
  );
  assert.equal(
    container.querySelector("section.frame > .part-guard .part-guard-title")?.textContent,
    "The task list stopped working.",
  );
});

void test("Reload page calls the given reload", (t) => {
  stubConsole(t);
  broken = true;
  let reloads = 0;
  const { container } = mount(guarded({ reload: () => (reloads += 1) }));
  click(container, "Reload page");
  assert.equal(reloads, 1);
});

void test("onClose shows Close, which calls it and forgets the error", (t) => {
  stubConsole(t);
  broken = true;
  let closes = 0;
  const { container } = mount(guarded({ onClose: () => (closes += 1) }));
  broken = false;
  click(container, "Close");
  assert.equal(closes, 1, "Close calls onClose once");
  assert.equal(container.querySelector(".part-guard") === null, true, "the error is forgotten");
  assert.equal(container.querySelector(".flaky")?.textContent, "works");
});

void test("a new resetOn value forgets the error and builds the part again", (t) => {
  stubConsole(t);
  broken = true;
  /** @param {boolean} resetOn */
  const tree = (resetOn) => (
    <PartGuard part="task list" resetOn={resetOn}>
      <Flaky />
    </PartGuard>
  );
  const { container, rerender } = mount(tree(true));
  broken = false;
  rerender(tree(true));
  assert.equal(container.querySelector(".part-guard") !== null, true, "same value: error kept");
  rerender(tree(false));
  assert.equal(container.querySelector(".part-guard") === null, true, "the error is forgotten");
  assert.equal(container.querySelector(".flaky")?.textContent, "works");
});

void test("without onClose there is no Close button", (t) => {
  stubConsole(t);
  broken = true;
  const { container } = mount(guarded());
  const labels = [...container.querySelectorAll("button")].map((b) => b.textContent);
  assert.deepEqual(labels, ["Try again", "Reload page"]);
});

void test("with no crash the guard adds no element; cleanup empties the body", () => {
  broken = false;
  const alone = mount(<Flaky />).container.innerHTML;
  const { container } = mount(guarded());
  assert.equal(container.innerHTML, alone);
  let unmounts = 0;
  function Probe() {
    useEffect(() => () => void (unmounts += 1), []);
    return null;
  }
  mount(<Probe />);
  document.body.append(document.createElement("span")); // a node no root owns
  cleanup();
  assert.equal(unmounts, 1, "cleanup unmounts every root");
  assert.equal(document.body.childNodes.length, 0, "cleanup empties the body");
});
