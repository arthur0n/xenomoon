// The setup notice: shown only while /api/state says needsSetup; one click (or a double click)
// sends exactly one start_setup; the button waits for an open connection and is given back when
// the connection drops; the server's setup_started (store.setupStarted) hides it.
import { mount, cleanup } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { appStore } from "../../core/store.js";
import { initialState } from "../../core/state.js";
import { makeProjectInfo } from "../../core/project-info.js";
import SetupNotice from "./SetupNotice.jsx";

afterEach(() => {
  cleanup();
  appStore.update(() => initialState());
});

/** A project-info store loaded from one /api/state answer. @param {unknown} body */
async function loaded(body) {
  const store = makeProjectInfo({
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(body) }),
  });
  await store.load();
  return store;
}

/** Mount the notice on `store` with an open connection; `sent` collects what it sends.
 * @param {import("../../core/project-info.js").ProjectInfoStore} store */
function notice(store) {
  /** @type {object[]} */
  const sent = [];
  act(() => {
    appStore.markOpen();
  });
  const { container } = mount(<SetupNotice store={store} send={(m) => sent.push(m)} />);
  const button = () =>
    /** @type {HTMLButtonElement | null} */ (container.querySelector("#start-setup"));
  return { container, sent, button };
}

void test("the notice shows while needsSetup is true and not otherwise", async () => {
  const { container, button } = notice(await loaded({ dir: "/p", needsSetup: true }));
  assert.equal(
    container.querySelector("#setup-notice span")?.textContent,
    "This project is not set up yet",
  );
  assert.equal(button()?.textContent, "Start setup");
  for (const body of [{ dir: "/p", needsSetup: false }, { dir: "/p" }]) {
    assert.equal(notice(await loaded(body)).button() === null, true);
  }
  // before any /api/state answer: nothing either
  assert.equal(
    notice(makeProjectInfo({ fetch: () => new Promise(() => {}) })).button() === null,
    true,
  );
});

void test("a click, and a double click, sends exactly one start_setup", async () => {
  const { sent, button } = notice(await loaded({ dir: "/p", needsSetup: true }));
  assert.deepEqual(sent, [], "nothing is sent before the click");
  act(() => {
    button()?.click();
    button()?.click();
  });
  assert.deepEqual(sent, [{ type: "start_setup" }]);
  assert.equal(button()?.disabled, true);
  act(() => button()?.click());
  assert.equal(sent.length, 1);
});

void test("the button is disabled while the connection is not open, and given back on a drop", async () => {
  const { sent, button } = notice(await loaded({ dir: "/p", needsSetup: true }));
  act(() => button()?.click());
  act(() => {
    appStore.markClosed();
  });
  assert.equal(button()?.disabled, true, "closed: disabled");
  act(() => button()?.click());
  assert.equal(sent.length, 1, "no send while closed");
  act(() => {
    appStore.markOpen();
  });
  assert.equal(button()?.disabled, false, "open again: the button is back");
  act(() => button()?.click());
  assert.equal(sent.length, 2);
});

void test("setup_started hides the notice", async () => {
  const store = await loaded({ dir: "/p", needsSetup: true });
  const { button } = notice(store);
  act(() => button()?.click());
  act(() => {
    store.setupStarted();
  });
  assert.equal(button() === null, true);
});

void test("a notice shown again by a newer state after setup_started has a usable button", async () => {
  let body = { dir: "/p", needsSetup: true };
  const store = makeProjectInfo({
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve(body) }),
  });
  await store.load();
  const { sent, button } = notice(store);
  act(() => button()?.click());
  act(() => {
    store.setupStarted();
  });
  assert.equal(button() === null, true);
  body = { dir: "/p", needsSetup: true };
  await act(() => store.reload());
  assert.equal(button()?.disabled, false, "not stuck on the old click");
  act(() => button()?.click());
  assert.equal(sent.length, 2);
});
