// SessionSection (#156): once the session is over for this page, `#session-meta` shows one fixed
// sentence per reason; with no `closed` it shows the status line instead. Rendered alone.
import { cleanup, domWindow, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { initialState } from "../../core/state.js";
import { appStore } from "../../core/store.js";
import { createTimeline } from "../../../../lib/chat-timeline.js";
import SessionSection from "./SessionSection.jsx";

afterEach(() => {
  cleanup();
  appStore.update(() => initialState());
});

/** @param {"stopped" | "replaced" | "gone" | undefined} closed */
function metaText(closed) {
  appStore.update((s) => ({ ...s, session: { ...s.session, status: "running", closed } }));
  const { container } = mount(<SessionSection send={() => {}} />);
  return container.querySelector("#session-meta")?.textContent;
}

const LINES = /** @type {const} */ ({
  stopped: "This session was stopped.",
  replaced: "This session is open in another tab.",
  gone: "This session has ended.",
});

for (const [reason, line] of Object.entries(LINES)) {
  void test(`closed "${reason}" shows "${line}" in #session-meta`, () => {
    assert.equal(metaText(/** @type {"stopped" | "replaced" | "gone"} */ (reason)), line);
  });
}

void test("with no closed reason none of the three sentences is shown", () => {
  const text = metaText(undefined);
  assert.equal(text, "running");
  for (const line of Object.values(LINES)) assert.notEqual(text, line);
});

// "+ new" (#192): a new tab on the bare path; this tab keeps its address and its session.
const BLOCKED =
  "The browser blocked the new tab. Allow pop-ups for this page, then press + new again.";

/**
 * Mount, stub `window.open` with `result`, press "+ new".
 * @param {Window | null} result
 */
function pressNew(result) {
  domWindow.happyDOM.setURL("http://localhost/p/alpha/?session=k1");
  /** @type {unknown[][]} */
  const opened = [];
  /** @type {object[]} */
  const sent = [];
  const realOpen = window.open;
  window.open = (...args) => {
    opened.push(args);
    return result;
  };
  const { container } = mount(<SessionSection send={(m) => sent.push(m)} />);
  try {
    act(() => {
      /** @type {HTMLButtonElement} */ (container.querySelector("#new-session")).click();
    });
  } finally {
    window.open = realOpen;
  }
  return { opened, sent, container, href: location.href };
}

void test('"+ new" opens a _blank tab on the bare path and leaves this tab and its session alone', () => {
  const { opened, sent, container, href } = pressNew(/** @type {Window} */ ({}));
  assert.deepEqual(opened, [["/p/alpha/", "_blank"]]);
  assert.deepEqual(sent, []);
  assert.equal(href, "http://localhost/p/alpha/?session=k1");
  assert.equal(container.querySelector("#new-tab-blocked"), null);
});

// The compact hint (#243): the hub's `compactHint` shows "good moment to" next to Compact; the hub
// hides it when work starts, a Compact click hides it at once. The chat line is a `status` banner.
/** Fold `msgs` through the real reducer into the store, then mount. @param {object[]} msgs */
function withHint(msgs) {
  for (const m of msgs) appStore.dispatch(/** @type {never} */ (m));
  /** @type {object[]} */
  const sent = [];
  const { container } = mount(<SessionSection send={(m) => sent.push(m)} />);
  return { container, sent, hint: () => container.querySelector("#compact-hint")?.textContent };
}

const LINE = "All agents stopped with the chat 62% full: a good moment to compact.";
// the line as the hub sends it: stamped by the session's chat timeline (connection.js createLogger)
const SHOW = [
  createTimeline().stamp({ type: "status", text: LINE }),
  { type: "compactHint", show: true },
];

void test('compactHint show puts "good moment to" next to Compact; hide removes it', () => {
  const { hint } = withHint(SHOW);
  assert.equal(hint(), "good moment to");
  act(() => {
    appStore.dispatch({ type: "compactHint", show: false });
  });
  assert.equal(hint(), undefined);
});

void test("a Compact click sends compact and hides the hint at once", () => {
  const { container, sent, hint } = withHint(SHOW);
  act(() => {
    /** @type {HTMLButtonElement} */ (container.querySelector("#compact-session")).click();
  });
  assert.deepEqual(sent, [{ type: "compact" }]);
  assert.equal(hint(), undefined);
});

void test("the chat line stays in the chat after the hint is hidden", () => {
  withHint([...SHOW, { type: "compactHint", show: false }]);
  const texts = appStore.getState().chat.map((e) => ("text" in e ? e.text : ""));
  assert.ok(texts.includes(LINE), JSON.stringify(texts));
});

void test('"+ new" blocked by the browser shows one line in the Session section', () => {
  const { container } = pressNew(null);
  assert.equal(container.querySelector(".rail-session #new-tab-blocked")?.textContent, BLOCKED);
});
