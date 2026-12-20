// The project page's windows: each opens once and shows its head; a window whose own code throws
// (on malformed data) shows its guard's message in its frame, while the part it is mounted in
// (top bar, chat, Settings window) keeps working. The Settings window's sections: the list moves by
// click and arrow keys, Skills and Tokens load only once shown, and a crash in one section stays in
// that section. Fetches are stubbed per test.
import { domWindow, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { StrictMode, act } from "react";
import { MODAL_NAMES, modals } from "../../core/modals.js";
import { appStore } from "../../core/store.js";
import { agents } from "../../features/agents-portal/agents-data.js";
import SettingsModal from "../../features/settings/SettingsModal.jsx";
import { skillsData } from "../../features/settings/skills-data.js";
import { SKILLS_LOAD_FAILED } from "../../features/settings/skills-view.js";
import Composer from "../../features/chat/Composer.jsx";
import { transcriptDraft } from "../../features/sessions/transcript-draft.js";
import { NEW_PROMPTS } from "../../features/project/project-view.js";
import { EXAMPLE, page, quietConsole, resetPage, send } from "./test-page.jsx";
import { click, open, press, settle, showSection, stubFetch } from "./windows-test-support.js";

afterEach(() => {
  resetPage();
  for (const name of MODAL_NAMES) modals.close(name);
  agents.api.setState({ catalog: null }, true);
  transcriptDraft.clear();
});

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
const TOP_BAR = ["proj-name", "autonomous-btn", "pulse-btn", "settings-btn"];
/** The Settings window's section list. */
const NAV = [
  "settings-tab-agents",
  "settings-tab-skills",
  "settings-tab-tokens",
  "settings-tab-orchestrator",
];

const SKILLS = { builtins: ["lint"], workspace: [], overrides: {} };
const AGENT_SKILLS = { agents: [], allSkills: [] };
const USAGE = {
  sessionCount: 0,
  totalCount: 0,
  totals: { input: 0, output: 0, cacheCreate: 0, cacheRead: 0, cost: 0 },
  hitRate: 0,
  accepted: 0,
  costPerAcceptedChange: null,
  tokensPerAcceptedChange: null,
  topSessions: [],
};
/** @type {Record<string, unknown>} */
const ROUTES = {
  "/api/skills": SKILLS,
  "/api/agent-skills": AGENT_SKILLS,
  "/api/usage": USAGE,
  "/api/orchestrator-model": { model: "opus", choices: ["opus", "sonnet", "haiku"] },
};
/** Good answers for every Settings section (no agents). @param {string} url */
const route = (url) => ROUTES[url] ?? [];

void test("the settings button opens the Settings window on External agents", async (t) => {
  stubFetch(t, () => []);
  page(EXAMPLE);
  click("#settings-btn");
  await settle();
  assert.deepEqual(seen(["settings-save", ...NAV]), {
    heads: ["Settings"],
    titles: [],
    present: ["settings-save", ...NAV],
  });
  const tab = document.body.querySelector("#settings-tab-agents");
  assert.equal(tab?.getAttribute("aria-selected"), "true");
  assert.equal(document.activeElement, tab, "focus moved to the chosen section's tab");
});

void test("the top bar has one settings button, a drawn gear with its title", () => {
  page(EXAMPLE);
  const btn = document.body.querySelector("#settings-btn");
  assert.equal(btn?.getAttribute("title"), "Settings — external agents, skills, tokens");
  assert.equal(btn?.getAttribute("aria-label"), "Open settings");
  assert.equal(btn?.querySelector("svg") !== null, true);
  assert.equal(btn?.textContent, "", "no glyph text");
  assert.equal(document.body.querySelector("#skills-btn"), null);
});

void test("the Skills section shows the skills lists", async (t) => {
  stubFetch(t, (url) => (url === "/api/skills" ? SKILLS : AGENT_SKILLS));
  page(EXAMPLE);
  open("settings");
  showSection("skills");
  await settle();
  assert.deepEqual(seen([]).heads, ["Settings"]);
  assert.equal(document.body.querySelector("#skills-builtins-list")?.textContent, "lint");
  assert.equal(document.body.querySelector("#settings-panel-agents")?.hasAttribute("hidden"), true);
});

/** Which section tab is chosen, and which panels are built and which one shows. */
function sections() {
  const body = document.body.querySelector("#settings-modal");
  assert.ok(body, "the Settings window is open");
  return {
    chosen: [...body.querySelectorAll('[role="tab"][aria-selected="true"]')].map((n) => n.id),
    built: [...body.querySelectorAll('[role="tabpanel"]')].map((n) => n.id),
    showing: [...body.querySelectorAll('[role="tabpanel"]:not([hidden])')].map((n) => n.id),
  };
}

void test("the section list moves by click and by ArrowDown / ArrowUp / Home / End", async (t) => {
  stubFetch(t, route);
  page(EXAMPLE);
  open("settings");
  await settle();
  showSection("orchestrator");
  assert.deepEqual(sections().chosen, ["settings-tab-orchestrator"]);
  press("#settings-tab-orchestrator", "ArrowDown"); // wraps to the first
  assert.deepEqual(sections().chosen, ["settings-tab-agents"]);
  assert.equal(document.activeElement?.id, "settings-tab-agents", "focus follows");
  press("#settings-tab-agents", "ArrowDown");
  assert.deepEqual(sections().chosen, ["settings-tab-skills"]);
  press("#settings-tab-skills", "ArrowUp");
  assert.deepEqual(sections().chosen, ["settings-tab-agents"]);
  press("#settings-tab-agents", "ArrowUp"); // wraps to the last
  assert.deepEqual(sections().chosen, ["settings-tab-orchestrator"]);
  press("#settings-tab-orchestrator", "Home");
  press("#settings-tab-agents", "End");
  assert.deepEqual(sections().chosen, ["settings-tab-orchestrator"]);
  press("#settings-tab-orchestrator", "Home");
  await settle();
  assert.deepEqual(sections(), {
    chosen: ["settings-tab-agents"],
    built: ["settings-panel-agents", "settings-panel-skills", "settings-panel-orchestrator"],
    showing: ["settings-panel-agents"],
  });
  const tabIndexes = NAV.map((id) => document.getElementById(id)?.getAttribute("tabindex"));
  assert.deepEqual(tabIndexes, ["0", "-1", "-1", "-1"], "only the chosen tab is in the Tab order");
});

void test("Skills and Tokens load nothing until their section is first shown", async (t) => {
  /** @type {string[]} */
  const urls = [];
  stubFetch(t, (url) => {
    urls.push(url);
    return route(url);
  });
  page(EXAMPLE);
  assert.equal(urls.length, 0, "nothing while the window is closed");
  open("settings");
  await settle();
  assert.equal(urls.join(" "), "/api/agents");
  showSection("skills");
  await settle();
  // StrictMode (as main.jsx mounts the page) runs the section's first load twice; the first goes stale.
  const afterSkills = urls.length;
  assert.deepEqual([...new Set(urls)], ["/api/agents", "/api/skills", "/api/agent-skills"]);
  showSection("agents");
  showSection("skills"); // shown again: already built, no new load
  await settle();
  assert.equal(urls.length, afterSkills, "no new load on a second show");
  assert.equal(urls.includes("/api/usage"), false, "Tokens not loaded yet");
  showSection("tokens");
  await settle();
  assert.deepEqual([...new Set(urls.slice(afterSkills))], ["/api/usage"]);
});

void test("a Skills draft survives a switch to another section and back", async (t) => {
  stubFetch(t, route);
  page(EXAMPLE);
  open("settings");
  showSection("skills");
  await settle();
  click("#skills-builtins-list input");
  showSection("agents");
  showSection("skills");
  const box = document.body.querySelector("#skills-builtins-list input");
  assert.equal(box instanceof HTMLInputElement && box.checked, true);
});

void test("+ new skill fills the composer and closes the window", async (t) => {
  stubFetch(t, route);
  page(EXAMPLE, <Composer send={send} />);
  open("settings");
  showSection("skills");
  await settle();
  click("#new-skill-btn");
  assert.equal(modals.isOpen("settings"), false);
  const input = document.body.querySelector("#composer-input");
  assert.equal(input instanceof HTMLTextAreaElement && input.value, NEW_PROMPTS.skills);
});

void test("the Autonomous window opens from the pill", () => {
  page(EXAMPLE);
  click("#autonomous-btn");
  assert.deepEqual(seen([]).heads, ["Autonomous Mode"]);
  assert.equal(document.body.querySelector("#autonomous-state")?.textContent, "○ Off");
});

void test("an External agents crash (a field label that is no text) stays in its section", async (t) => {
  quietConsole(t);
  const bad = {
    id: "kimi",
    label: "Kimi",
    blurb: "",
    fields: [{ key: "k", label: { not: "text" }, type: "text" }],
    roles: [],
    status: { enabled: false, roles: [] },
  };
  stubFetch(t, (url) =>
    url === "/api/agents" ? [bad] : url === "/api/skills" ? SKILLS : AGENT_SKILLS,
  );
  page(EXAMPLE);
  open("settings");
  await settle();
  assert.deepEqual(seen([...TOP_BAR, ...NAV]), {
    heads: ["Settings"],
    titles: ["The External agents section stopped working."],
    present: [...TOP_BAR, ...NAV],
  });
  assert.equal(document.body.querySelector("#settings-panel-agents .part-guard") !== null, true);
  showSection("skills"); // the other sections still work
  await settle();
  assert.equal(document.body.querySelector("#skills-builtins-list")?.textContent, "lint");
});

void test("a Skills crash (a skill name that is no text) stays in its section", async (t) => {
  quietConsole(t);
  const bad = { ...SKILLS, workspace: [{ name: { not: "text" }, description: "" }] };
  stubFetch(t, (url) =>
    url === "/api/skills" ? bad : url === "/api/agent-skills" ? AGENT_SKILLS : [],
  );
  page(EXAMPLE);
  open("settings");
  showSection("skills");
  await settle();
  assert.deepEqual(seen([...TOP_BAR, ...NAV]), {
    heads: ["Settings"],
    titles: ["The Skills section stopped working."],
    present: [...TOP_BAR, ...NAV],
  });
  assert.equal(document.body.querySelector("#settings-panel-skills .part-guard") !== null, true);
  showSection("agents");
  assert.equal(document.body.querySelector("#settings-save") !== null, true, "Agents still works");
});

void test("a Tokens crash (usage without totals) stays in its section", async (t) => {
  quietConsole(t);
  stubFetch(t, (url) => (url === "/api/usage" ? { hitRate: 1 } : []));
  page(EXAMPLE);
  open("settings");
  showSection("tokens");
  await settle();
  assert.deepEqual(seen([...TOP_BAR, ...NAV]), {
    heads: ["Settings"],
    titles: ["The Tokens section stopped working."],
    present: [...TOP_BAR, ...NAV],
  });
  assert.equal(document.body.querySelector("#settings-panel-tokens .part-guard") !== null, true);
  showSection("agents");
  assert.equal(document.body.querySelector("#settings-save") !== null, true, "Agents still works");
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

void test("the Skill setup window opens from the Skills section", async (t) => {
  stubFetch(t, route);
  page(EXAMPLE);
  open("settings");
  showSection("skills");
  await settle();
  click("#skill-setup-open");
  await settle();
  assert.deepEqual(seen(["skill-setup-next"]), {
    heads: ["Settings", "Skill Setup"],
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

/** Press Escape where focus is (bubbles to document, where the windows listen). */
function escape() {
  const event = /** @type {Event} */ (
    /** @type {unknown} */ (
      new domWindow.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
    )
  );
  act(() => {
    (document.activeElement ?? document).dispatchEvent(event);
  });
}

void test("Escape in Skill setup closes only it: the Settings window and its Skills draft stay, focus returns there", async (t) => {
  stubFetch(t, route);
  page(EXAMPLE);
  open("settings");
  showSection("skills");
  await settle();
  click("#skills-builtins-list input"); // a draft change in the Skills section
  document.getElementById("skill-setup-open")?.focus();
  click("#skill-setup-open");
  await settle();
  escape();
  assert.deepEqual(seen([]).heads, ["Settings"]);
  assert.equal(modals.isOpen("settings"), true);
  assert.equal(document.activeElement?.id, "skill-setup-open", "focus is back in Skills");
  const box = document.body.querySelector("#skills-builtins-list input");
  assert.equal(box instanceof HTMLInputElement && box.checked, true, "the draft stays");
});

void test("Escape closes a crashed window, and focus returns to its opener", (t) => {
  quietConsole(t);
  const payload = { active: false, goal: { toString: "no text" }, checks: 0, status: "idle" };
  page([...EXAMPLE, { type: "autonomousMode", payload }]);
  document.getElementById("autonomous-btn")?.focus();
  click("#autonomous-btn");
  assert.deepEqual(seen([]).titles, ["The Autonomous window stopped working."]);
  escape();
  assert.equal(modals.isOpen("autonomous"), false);
  assert.deepEqual(seen([]), { heads: [], titles: [], present: [] });
  assert.equal(document.activeElement?.id, "autonomous-btn");
});

void test("a Skill setup crash (a built-in that is no text) leaves the Skills section", async (t) => {
  quietConsole(t);
  // The section's own load fails the check, so the wizard loads /api/skills again: that answer is bad.
  let wizard = false;
  const bad = { ...SKILLS, builtins: [{ not: "text" }] };
  stubFetch(t, (url) =>
    url === "/api/agents" ? [] : url !== "/api/skills" ? AGENT_SKILLS : wizard ? bad : {},
  );
  page(EXAMPLE);
  open("settings");
  showSection("skills");
  await settle();
  wizard = true;
  click("#skill-setup-open");
  await settle();
  click('input[name="skill-context"]');
  click("#skill-setup-next");
  const skills = ["skills-cancel", "skills-save", "skill-setup-open"];
  assert.deepEqual(seen(skills), {
    heads: ["Settings", "Skill Setup"],
    titles: ["The Skill setup window stopped working."],
    present: skills,
  });
});

/** @typedef {import("../../features/settings/skills-view.js").Result} Result */
/** @param {unknown} data @returns {Promise<Result>} */
const answered = (data) => Promise.resolve({ ok: true, data });
/** @type {() => Promise<Result>} */
const failed = () => Promise.resolve({ ok: false });

/**
 * Stub the Skills section's two GETs: each call takes the next answer of its list, and stays
 * pending once the list is empty (restored by node:test after the test).
 * @param {import("node:test").TestContext} t
 * @param {Promise<Result>[]} skills @param {Promise<Result>[]} agentSkills
 */
function stubSkillsLoads(t, skills, agentSkills) {
  /** @param {Promise<Result>[]} list @returns {() => Promise<Result>} */
  const next = (list) => () => list.shift() ?? new Promise(() => {});
  return {
    skills: t.mock.method(skillsData, "loadSkills", next(skills)),
    agentSkills: t.mock.method(skillsData, "loadAgentSkills", next(agentSkills)),
  };
}

/** Open the Settings window alone (its agents load never answers) on its Skills section.
 * @param {import("node:test").TestContext} t @param {boolean} [strict] */
async function mountSkills(t, strict = false) {
  t.mock.method(agents, "load", () => new Promise(() => {}));
  open("settings");
  mount(
    strict ? (
      <StrictMode>
        <SettingsModal />
      </StrictMode>
    ) : (
      <SettingsModal />
    ),
  );
  showSection("skills");
  await settle();
}

/** Click "Try again" `times` times in one act, before React renders the disabled button. */
function clickRetry(times = 1) {
  const el = document.body.querySelector(".load-error button");
  assert.equal(el !== null, true, "Try again is shown");
  act(() => {
    for (let i = 0; i < times; i++)
      el?.dispatchEvent(
        /** @type {Event} */ (
          /** @type {unknown} */ (new domWindow.MouseEvent("click", { bubbles: true }))
        ),
      );
  });
}

const loadErrorText = () => document.body.querySelector(".load-error-text")?.textContent;

void test("Skills: one failed GET fails the load: the error and Try again, no Loading…", async (t) => {
  stubSkillsLoads(t, [answered(SKILLS)], [failed()]);
  await mountSkills(t);
  assert.equal(loadErrorText(), SKILLS_LOAD_FAILED);
  const section = document.body.querySelector("#settings-panel-skills")?.textContent ?? "";
  assert.equal(section.includes("Loading…"), false, "no Loading… beside it");
});

void test("Skills: Try again loads both lists again and shows them", async (t) => {
  const calls = stubSkillsLoads(t, [failed(), answered(SKILLS)], [answered(AGENT_SKILLS)]);
  calls.agentSkills.mock.mockImplementation(() => answered(AGENT_SKILLS));
  await mountSkills(t);
  clickRetry();
  await settle();
  assert.equal(calls.skills.mock.callCount(), 2);
  assert.equal(calls.agentSkills.mock.callCount(), 2);
  assert.equal(document.body.querySelector(".load-error") === null, true, "the error is gone");
  assert.equal(document.body.querySelector("#skills-builtins-list")?.textContent, "lint");
});

void test("Skills: Try again while a load runs sends nothing", async (t) => {
  const calls = stubSkillsLoads(t, [failed()], [answered(AGENT_SKILLS)]);
  await mountSkills(t);
  clickRetry(2); // the second click lands before the disabled button renders
  assert.equal(calls.skills.mock.callCount(), 2, "one more load, not two");
  assert.equal(document.body.querySelector(".load-error button")?.hasAttribute("disabled"), true);
});

void test("Skills: an older load's answer that lands after a newer one is ignored", async (t) => {
  /** @type {(r: Result) => void} */
  let answerOld = () => {};
  const old = new Promise((resolve) => (answerOld = resolve));
  const calls = stubSkillsLoads(
    t,
    [/** @type {Promise<Result>} */ (old), answered(SKILLS)],
    [answered(AGENT_SKILLS), answered(AGENT_SKILLS)],
  );
  await mountSkills(t, true); // StrictMode runs the mount load twice; the first one is stale
  assert.equal(calls.skills.mock.callCount(), 2);
  answerOld({ ok: true, data: { ...SKILLS, builtins: ["old"] } });
  await settle();
  assert.equal(document.body.querySelector("#skills-builtins-list")?.textContent, "lint");
});

void test("Settings: a failed load shows the error, and Try again loads again", async (t) => {
  /** @type {(import("../../../../lib/types.js").AgentPublicDescriptor[] | null)[]} */
  const answers = [null, []];
  const load = t.mock.method(agents, "load", () => Promise.resolve(answers.shift() ?? null));
  open("settings");
  mount(<SettingsModal />);
  await settle();
  assert.equal(loadErrorText(), "Couldn't load settings — is the server up to date?");
  clickRetry();
  await settle();
  assert.equal(load.mock.callCount(), 2);
  assert.equal(document.body.querySelector(".load-error") === null, true, "the error is gone");
});

void test("Settings: a loading line shows while the first load runs", (t) => {
  t.mock.method(agents, "load", () => new Promise(() => {}));
  open("settings");
  mount(<SettingsModal />);
  assert.equal(document.body.querySelector("#agents-portal-list")?.textContent, "Loading…");
});
