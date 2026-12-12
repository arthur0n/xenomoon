// SessionSection (#156): once the session is over for this page, `#session-meta` shows one fixed
// sentence per reason; with no `closed` it shows the status line instead. Rendered alone.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { initialState } from "../../core/state.js";
import { appStore } from "../../core/store.js";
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
