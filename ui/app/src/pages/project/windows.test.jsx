// The project page's windows: each opens once and shows its head; a window whose own code throws
// (on malformed data) shows its guard's message in its frame, while the part it is mounted in
// (top bar, chat, Skills window) keeps working. Fetches are stubbed per test.
import { domWindow } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { MODAL_NAMES, modals } from "../../core/modals.js";
import { appStore } from "../../core/store.js";
import { agents } from "../../features/agents-portal/agents-data.js";
import Composer from "../../features/chat/Composer.jsx";
import { transcriptDraft } from "../../features/sessions/transcript-draft.js";
import { EXAMPLE, page, quietConsole, resetPage, send } from "./test-page.jsx";

afterEach(() => {
  resetPage();
  for (const name of MODAL_NAMES) modals.close(name);
  agents.api.setState({ catalog: null }, true);
  transcriptDraft.clear();
});

/**
 * Answer every fetch with the JSON `answer(url)` gives (restored by node:test after the test).
 * @param {import("node:test").TestContext} t
 * @param {(url: string) => unknown} answer
 */
function stubFetch(t, answer) {
  t.mock.method(globalThis, "fetch", (/** @type {string} */ url) =>
    Promise.resolve({
      ok: true,
      headers: { get: () => "application/json" },
      json: () => Promise.resolve(answer(url)),
    }),
  );
}

/** Let the stubbed fetches answer and React render what they set. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Click the element `selector` finds in the body. @param {string} selector */
function click(selector) {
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
function open(name) {
  act(() => {
    modals.open(name);
  });
}

/** What the body shows: window heads, guard titles, and whether `ids` are present. @param {string[]} ids */
function seen(ids) {
  const body = document.body;
  return {
    heads: [...body.querySelectorAll(".modal-head")].map((n) => n.textContent),
    titles: [...body.querySelectorAll(".part-guard-title")].map((n) => n.textContent),
    present: ids.filter((id) => body.querySelector(`#${id}`) !== null),
  };
}

/** The top bar's own controls next to the windows. */
const TOP_BAR = ["proj-name", "autonomous-btn", "pulse-btn", "skills-btn", "settings-btn"];

const SKILLS = { builtins: ["lint"], workspace: [], overrides: {} };
const AGENT_SKILLS = { agents: [], allSkills: [] };

void test("the Settings window opens", async (t) => {
  stubFetch(t, () => []);
  page(EXAMPLE);
  open("settings");
  await settle();
  assert.deepEqual(seen(["settings-save"]), {
    heads: ["Settings"],
    titles: [],
    present: ["settings-save"],
  });
});

void test("the Skills window opens", async (t) => {
  stubFetch(t, (url) => (url === "/api/skills" ? SKILLS : AGENT_SKILLS));
  page(EXAMPLE);
  click("#skills-btn");
  await settle();
  assert.deepEqual(seen([]).heads, ["Skills"]);
  assert.equal(document.body.querySelector("#skills-builtins-list")?.textContent, "lint");
});

void test("the Autonomous window opens from the pill", () => {
  page(EXAMPLE);
  click("#autonomous-btn");
  assert.deepEqual(seen([]).heads, ["Autonomous Mode"]);
  assert.equal(document.body.querySelector("#autonomous-state")?.textContent, "○ Off");
});

void test("a Settings crash (a field label that is no text) leaves the top bar", async (t) => {
  quietConsole(t);
  const bad = {
    id: "kimi",
    label: "Kimi",
    blurb: "",
    fields: [{ key: "k", label: { not: "text" }, type: "text" }],
    roles: [],
    status: { enabled: false, roles: [] },
  };
  stubFetch(t, () => [bad]);
  page(EXAMPLE);
  open("settings");
  await settle();
  assert.deepEqual(seen(TOP_BAR), {
    heads: ["Settings"],
    titles: ["The Settings window stopped working."],
    present: TOP_BAR,
  });
});

void test("a Skills crash (a skill name that is no text) leaves the top bar", async (t) => {
  quietConsole(t);
  const bad = { ...SKILLS, workspace: [{ name: { not: "text" }, description: "" }] };
  stubFetch(t, (url) => (url === "/api/skills" ? bad : AGENT_SKILLS));
  page(EXAMPLE);
  open("skills");
  await settle();
  assert.deepEqual(seen(TOP_BAR), {
    heads: ["Skills"],
    titles: ["The Skills window stopped working."],
    present: TOP_BAR,
  });
});

void test("an Autonomous crash (a goal that is no text) leaves the pill and the top bar", (t) => {
  quietConsole(t);
  const payload = { active: false, goal: { toString: "no text" }, checks: 0, status: "idle" };
  page([...EXAMPLE, { type: "autonomousMode", payload }]);
  click("#autonomous-btn");
  assert.deepEqual(seen(TOP_BAR), {
    heads: ["Autonomous Mode"],
    titles: ["The Autonomous window stopped working."],
    present: TOP_BAR,
  });
});

void test("a crashed window's Close closes it; opened again, it is built again", (t) => {
  quietConsole(t);
  const payload = { active: false, goal: { toString: "no text" }, checks: 0, status: "idle" };
  page([...EXAMPLE, { type: "autonomousMode", payload }]);
  click("#autonomous-btn");
  const close = ".part-guard-actions button:nth-child(3)";
  assert.equal(
    document.body.querySelector(close)?.textContent,
    "Close",
    "the message offers Close",
  );
  click(close);
  assert.equal(modals.isOpen("autonomous"), false, "the window is closed");
  assert.deepEqual(seen([]), { heads: [], titles: [], present: [] });
  act(() => {
    // A goal that is text again: the same window, opened again, must build and show it.
    appStore.dispatch(
      /** @type {never} */ ({ type: "autonomousMode", payload: { ...payload, goal: "" } }),
    );
  });
  click("#autonomous-btn");
  assert.deepEqual(seen(["autonomous-state"]), {
    heads: ["Autonomous Mode"],
    titles: [],
    present: ["autonomous-state"],
  });
});

void test("a crashed window closed by its backdrop forgets the error; opened again, it is built again", (t) => {
  quietConsole(t);
  const payload = { active: false, goal: { toString: "no text" }, checks: 0, status: "idle" };
  page([...EXAMPLE, { type: "autonomousMode", payload }]);
  click("#autonomous-btn");
  assert.deepEqual(seen([]).titles, ["The Autonomous window stopped working."]);
  click("#autonomous-modal"); // the click's target is the backdrop itself
  assert.equal(modals.isOpen("autonomous"), false, "the backdrop closed the window");
  act(() => {
    appStore.dispatch(
      /** @type {never} */ ({ type: "autonomousMode", payload: { ...payload, goal: "" } }),
    );
  });
  click("#autonomous-btn");
  assert.deepEqual(seen(["autonomous-state"]), {
    heads: ["Autonomous Mode"],
    titles: [],
    present: ["autonomous-state"],
  });
});

/** The chat part's own content next to the Transcript window: the list and the composer. */
const CHAT = ["chat-scroll", "composer-input", "send-btn"];

void test("the Transcript window opens from its chip", () => {
  page(EXAMPLE, <Composer send={send} />);
  click("#transcript-open");
  assert.deepEqual(seen(["transcript-title"]), {
    heads: ["Harvest a transcript"],
    titles: [],
    present: ["transcript-title"],
  });
});

void test("the Skill setup window opens from the Skills window", async (t) => {
  stubFetch(t, (url) => (url === "/api/skills" ? SKILLS : AGENT_SKILLS));
  page(EXAMPLE);
  open("skills");
  await settle();
  click("#skill-setup-open");
  await settle();
  assert.deepEqual(seen(["skill-setup-next"]), {
    heads: ["Skills", "Skill Setup"],
    titles: [],
    present: ["skill-setup-next"],
  });
});

void test("a Transcript crash (a draft that is no object) leaves the chat input", (t) => {
  quietConsole(t);
  page(EXAMPLE, <Composer send={send} />);
  // No server data reaches this window: its only input is the draft store, set here directly.
  act(() => {
    transcriptDraft.api.setState(/** @type {never} */ (null), true);
  });
  click("#transcript-open");
  assert.deepEqual(seen(CHAT), {
    heads: ["Harvest a transcript"],
    titles: ["The Transcript window stopped working."],
    present: CHAT,
  });
});

void test("a Skill setup crash (a built-in that is no text) leaves the Skills window", async (t) => {
  quietConsole(t);
  // The window's own load fails the check, so the wizard loads /api/skills again: that answer is bad.
  let wizard = false;
  const bad = { ...SKILLS, builtins: [{ not: "text" }] };
  stubFetch(t, (url) => (url !== "/api/skills" ? AGENT_SKILLS : wizard ? bad : {}));
  page(EXAMPLE);
  open("skills");
  await settle();
  wizard = true;
  click("#skill-setup-open");
  await settle();
  click('input[name="skill-context"]');
  click("#skill-setup-next");
  const skills = ["skills-cancel", "skills-save", "skill-setup-open"];
  assert.deepEqual(seen(skills), {
    heads: ["Skills", "Skill Setup"],
    titles: ["The Skill setup window stopped working."],
    present: skills,
  });
});
