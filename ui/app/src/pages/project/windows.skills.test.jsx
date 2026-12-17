// The Settings window's Skills section: its save and its reload after the setup wizard; and the
// External agents section's empty and failed lists. The window is mounted alone; every request is answered by a routed fetch stub
// that records the calls and can hold one answer open (windows.test.jsx covers the opening).
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { modals } from "../../core/modals.js";
import { agents } from "../../features/agents-portal/agents-data.js";
import SettingsModal from "../../features/settings/SettingsModal.jsx";
import { SKILLS_LOAD_FAILED } from "../../features/settings/skills-view.js";
import { AFTER_SETUP_WORKSPACE } from "../../features/settings/wizard-view.js";
import { click, open, settle, showSection } from "./windows-test-support.js";

afterEach(() => {
  cleanup();
  modals.close("skill-setup");
  modals.close("settings");
  agents.api.setState({ catalog: null }, true);
});

const FAIL = Symbol("the request is rejected");
/** @param {string} skill @param {string} agent */
const agentSkills = (skill, agent) => ({
  agents: [{ name: agent, model: null, skills: [skill], core: [] }],
  allSkills: [skill],
});
const OLD = {
  skills: { builtins: ["old-lint"], workspace: [], overrides: {} },
  agents: agentSkills("old-s", "old-agent"),
};
const NEW = {
  skills: { builtins: ["new-lint"], workspace: [], overrides: {} },
  agents: agentSkills("new-s", "new-agent"),
};
const SAVED = { ok: true };

/**
 * Route every fetch to `answer("GET /api/skills", n, body)` (n: how many times that route was
 * requested, from 1): a value is the JSON body, a promise is awaited, FAIL rejects the request.
 * @param {import("node:test").TestContext} t
 * @param {(route: string, n: number, body: unknown) => unknown} answer
 */
function routeFetch(t, answer) {
  /** @type {Record<string, number>} */
  const counts = {};
  t.mock.method(
    globalThis,
    "fetch",
    async (
      /** @type {string} */ url,
      /** @type {{ method?: string, body?: string } | undefined} */ init,
    ) => {
      const route = `${init?.method ?? "GET"} ${url}`;
      counts[route] = (counts[route] ?? 0) + 1;
      const body = init?.body ? /** @type {unknown} */ (JSON.parse(init.body)) : undefined;
      const out = await answer(route, counts[route] ?? 0, body);
      if (out === FAIL) throw new Error("offline");
      return {
        ok: true,
        headers: { get: () => "application/json" },
        json: () => Promise.resolve(out),
      };
    },
  );
  return {
    /** How many times `route` was requested. @param {string} route */
    count: (route) => counts[route] ?? 0,
  };
}

/** An answer to hand out later. */
function hold() {
  /** @type {(v: unknown) => void} */
  let release = () => {};
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

/** The text of the element `selector` finds. @param {string} selector */
const text = (selector) => document.body.querySelector(selector)?.textContent ?? null;
const saveDisabled = () =>
  /** @type {HTMLButtonElement | null} */ (document.body.querySelector("#skills-save"))?.disabled;

/** Open the Settings window on its Skills section and let the first load answer; the External
 * agents section's own load is held, so only the Skills requests reach the fetch stub.
 * @param {import("node:test").TestContext} t */
async function openSkills(t) {
  t.mock.method(agents, "load", () => new Promise(() => {}));
  mount(<SettingsModal />);
  open("settings");
  showSection("skills");
  await settle();
}

/** In the open Skills section: the wizard, first context, Next, Save; then let the answers land. */
async function runWizard() {
  click("#skill-setup-open");
  await settle();
  click('input[name="skill-context"]');
  click("#skill-setup-next");
  click("#skill-setup-save");
  await settle();
}

void test("Skills Save sends the overrides and closes the Settings window on a good answer", async (t) => {
  const posts = /** @type {unknown[]} */ ([]);
  routeFetch(t, (route, _n, body) => {
    if (route === "GET /api/skills")
      return {
        builtins: ["lint"],
        workspace: [{ name: "ws", description: "" }],
        overrides: { ws: "on" },
      };
    if (route === "GET /api/agent-skills") return agentSkills("s", "a");
    posts.push([route, body]);
    return SAVED;
  });
  await openSkills(t);
  click("#skills-save");
  await settle();
  assert.deepEqual(posts, [
    ["POST /api/skills", { overrides: { "*": "off", lint: "off", ws: "on" } }],
  ]);
  assert.equal(modals.isOpen("settings"), false);
  assert.equal(document.body.querySelector("#settings-modal"), null);
});

void test("a failed Skills Save shows its text in #skills-error and the window stays", async (t) => {
  routeFetch(t, (route) => {
    if (route === "GET /api/skills") return OLD.skills;
    if (route === "GET /api/agent-skills") return OLD.agents;
    return { error: "disk full" };
  });
  await openSkills(t);
  click("#skills-save");
  await settle();
  assert.equal(text("#skills-error"), "disk full");
  assert.equal(modals.isOpen("settings"), true);
  assert.equal(saveDisabled(), false, "Save works again");
});

void test("the wizard's save loads both lists again, with Loading… meanwhile, then the restart note", async (t) => {
  const agentsLater = hold();
  const seen = routeFetch(t, (route, n) => {
    if (route === "POST /api/setup/skills") return SAVED;
    if (route === "GET /api/skills") return n === 1 ? OLD.skills : NEW.skills;
    return n === 1 ? OLD.agents : agentsLater.promise;
  });
  await openSkills(t);
  await runWizard();
  assert.equal(seen.count("GET /api/skills"), 2);
  assert.equal(seen.count("GET /api/agent-skills"), 2);
  assert.equal(text("#agent-skills-list"), "Loading…");
  assert.equal(saveDisabled(), true, "no Save while the lists load");
  agentsLater.release(NEW.agents);
  await settle();
  assert.equal(text("#skills-builtins-list"), "new-lint");
  assert.equal(
    document.body.querySelector("#agent-skills-list")?.textContent?.includes("new-agent"),
    true,
  );
  assert.equal(
    text("#skills-workspace-list")?.startsWith(AFTER_SETUP_WORKSPACE),
    true,
    "the note shows",
  );
  assert.equal(saveDisabled(), false);
});

void test("a failed reload after the wizard shows the load error; Try again brings the lists and the note", async (t) => {
  routeFetch(t, (route, n) => {
    if (route === "POST /api/setup/skills") return SAVED;
    if (route === "GET /api/skills") return n === 1 ? OLD.skills : n === 2 ? FAIL : NEW.skills;
    return n === 2 ? NEW.agents : n === 1 ? OLD.agents : NEW.agents;
  });
  await openSkills(t);
  await runWizard();
  assert.equal(text(".load-error-text"), SKILLS_LOAD_FAILED);
  assert.equal(text(".load-error button"), "Try again");
  assert.equal(saveDisabled(), true, "no Save after a failed load");
  click(".load-error button");
  await settle();
  assert.equal(document.body.querySelector(".load-error"), null);
  assert.equal(text("#skills-builtins-list"), "new-lint");
  assert.equal(
    text("#skills-workspace-list")?.startsWith(AFTER_SETUP_WORKSPACE),
    true,
    "the note shows",
  );
  assert.equal(saveDisabled(), false);
});

void test("a first load still running when the wizard saves never shows its old answer", async (t) => {
  const firstAgents = hold();
  const seen = routeFetch(t, (route, n) => {
    if (route === "POST /api/setup/skills") return SAVED;
    if (route === "GET /api/skills") return n === 1 ? OLD.skills : NEW.skills;
    return n === 1 ? firstAgents.promise : NEW.agents;
  });
  await openSkills(t); // the first agent-skills answer is held: the section is still loading
  await runWizard(); // the wizard loads /api/skills itself (second GET); the reload is the third
  assert.equal(seen.count("GET /api/agent-skills"), 2);
  assert.equal(seen.count("GET /api/skills"), 3);
  firstAgents.release(OLD.agents);
  await settle();
  const shown = document.body.querySelector("#settings-panel-skills")?.textContent ?? "";
  assert.equal(shown.includes("old-"), false, "nothing of the first load shows");
  assert.equal(shown.includes("new-agent"), true);
  assert.equal(text("#skills-builtins-list"), "new-lint");
});

void test("Settings with no agents says so, without a load error", async (t) => {
  routeFetch(t, () => []);
  mount(<SettingsModal />);
  open("settings");
  await settle();
  assert.equal(text("#agents-portal-list"), "No external agents on this server.");
  assert.equal(document.body.querySelector(".load-error"), null);
});

void test("Settings whose agent request fails shows the load error with Try again", async (t) => {
  routeFetch(t, () => FAIL);
  mount(<SettingsModal />);
  open("settings");
  await settle();
  assert.equal(document.body.querySelector("#agents-portal-list .load-error") !== null, true);
  assert.equal(text(".load-error button"), "Try again");
  assert.equal(text("#agents-portal-list")?.includes("No external agents"), false);
});
