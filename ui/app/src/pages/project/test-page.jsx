// Test support for the project page's tests (node --test only): example server messages, `page()`
// that feeds them to the store and mounts the page as main.jsx does, `shown()` that reads which
// parts show their content, and `resetPage()` for afterEach. Import test-dom.js first in the test.
import { cleanup, mount } from "../../core/test-dom.js";
import { StrictMode } from "react";
import { appStore } from "../../core/store.js";
import { initialState } from "../../core/state.js";
import { projectInfo } from "../../core/project-info.js";
import App from "./App.jsx";
import { createTimeline } from "../../../../lib/chat-timeline.js";

/** @typedef {import("../../../../lib/types.js").ServerMsg} ServerMsg */

/** Unmount, empty the stores and the body classes usePanels set. */
export function resetPage() {
  cleanup();
  appStore.update(() => initialState());
  projectInfo.api.setState({ project: null }); // a test may store a project answer
  document.body.className = ""; // usePanels puts the panel classes on body
}

export const send = () => {};
const PANELS = { sidebar: false, activity: false };

/** A session's stamp, as the server's deliver gives each message its chat entries (#176). */
const { stamp } = createTimeline({ now: () => 1 });

/** Example server messages: one agent reply, one permission card, one task. @type {ServerMsg[]} */
export const EXAMPLE = [
  { type: "history", entries: [{ at: 0, seq: 0, kind: "agent", who: "main", text: "The build is green." }] }, // prettier-ignore
  stamp({ type: "permission", id: 1, boot: "b1", toolName: "Bash", input: { command: "npm test" } }), // prettier-ignore
  {
    type: "tasks",
    tasks: [{ id: "t1", title: "Write the tests", owner: "agent", status: "pending", created: "" }],
  },
];

/**
 * Feed `msgs` to the page's store, then mount the page (StrictMode, as main.jsx does).
 * @param {unknown[]} msgs - server messages; a malformed one is cast, as the socket delivers it
 * @param {import("react").ReactNode} [composer]
 */
export function page(msgs, composer = null) {
  for (const m of msgs) appStore.dispatch(/** @type {ServerMsg} */ (m));
  return mount(
    <StrictMode>
      <App send={send} initialPanels={PANELS} composer={composer} />
    </StrictMode>,
  ).container;
}

/** What the page shows: the guard titles, and which parts show their own content. @param {HTMLElement} c */
export function shown(c) {
  return {
    titles: [...c.querySelectorAll(".part-guard-title")].map((n) => n.textContent),
    topBar: c.querySelector("#proj-name") !== null,
    sidePanel: c.querySelector("#tasks-list") !== null,
    chatPart: c.querySelector("#chat-scroll") !== null,
    activityPanel: c.querySelector("#approvals-list") !== null,
  };
}

export const ALL = { topBar: true, sidePanel: true, chatPart: true, activityPanel: true };

/** @param {import("node:test").TestContext} t */
export const quietConsole = (t) => t.mock.method(console, "error", () => {});
