// The Settings window's Orchestrator section (#210): it loads nothing until shown, offers opus,
// sonnet and haiku with the saved one picked, saves a pick at once and shows it saved; a save
// answered with an error (or not answered) shows the error and the picker goes back to the last
// saved value; a crash stays in the section.
import { cleanup, domWindow, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { MODAL_NAMES, modals } from "../../core/modals.js";
import { agents } from "../agents-portal/agents-data.js";
import { open, settle, showSection } from "../../pages/project/windows-test-support.js";
import SettingsModal from "./SettingsModal.jsx";

afterEach(() => {
  cleanup();
  for (const name of MODAL_NAMES) modals.close(name);
});

const SETTING = { model: "opus", choices: ["opus", "sonnet", "haiku"] };

/**
 * Stub fetch: a GET answers `get`, a POST answers the next of `posts` (status and body; null: the
 * request gets no answer). Gives the POST bodies sent.
 * @param {import("node:test").TestContext} t @param {unknown} get
 * @param {({ status: number, body: unknown } | null)[]} [posts]
 */
function stub(t, get, posts = []) {
  /** @type {unknown[]} */
  const sent = [];
  /** @type {string[]} */
  const urls = [];
  t.mock.method(agents, "load", () => new Promise(() => {}));
  t.mock.method(
    globalThis,
    "fetch",
    (/** @type {string} */ url, /** @type {{ body?: string } | undefined} */ init) => {
      urls.push(url);
      if (init?.body) sent.push(JSON.parse(init.body));
      const a = init ? posts.shift() : { status: 200, body: get };
      if (!a) return Promise.reject(new Error("no answer"));
      return Promise.resolve({
        ok: a.status < 300,
        status: a.status,
        headers: { get: () => "application/json" },
        json: () => Promise.resolve(a.body),
      });
    },
  );
  return { sent, urls };
}

async function showOrchestrator() {
  open("settings");
  mount(<SettingsModal />);
  showSection("orchestrator");
  await settle();
}

/** The picker's value and the status line. */
function picker() {
  const el = /** @type {HTMLSelectElement | null} */ (
    document.body.querySelector("select#orchestrator-model")
  );
  assert.ok(el, "the picker is shown");
  return {
    value: el.value,
    status: document.body.querySelector("#orchestrator-status")?.textContent ?? "",
  };
}

/** Pick `model` in the picker and let the save answer. @param {string} model */
async function choose(model) {
  const el = /** @type {HTMLSelectElement} */ (document.body.querySelector("#orchestrator-model"));
  const event = /** @type {Event} */ (
    /** @type {unknown} */ (new domWindow.Event("change", { bubbles: true }))
  );
  act(() => {
    el.value = model;
    el.dispatchEvent(event);
  });
  await settle();
}

void test("the section loads only once shown and offers opus, sonnet, haiku, opus picked", async (t) => {
  const { urls } = stub(t, SETTING);
  open("settings");
  mount(<SettingsModal />);
  await settle();
  assert.equal(urls.includes("/api/orchestrator-model"), false, "nothing before it is shown");
  showSection("orchestrator");
  await settle();
  const options = [...document.body.querySelectorAll("#orchestrator-model option")];
  assert.deepEqual(
    options.map((o) => o.textContent),
    ["opus", "sonnet", "haiku"],
  );
  assert.deepEqual(picker(), { value: "opus", status: "" });
  assert.match(
    document.body.querySelector("#settings-panel-orchestrator")?.textContent ?? "",
    /Used from the next start of this project\./,
  );
});

void test("a pick is saved at once and shown as saved", async (t) => {
  const { sent } = stub(t, SETTING, [{ status: 200, body: { model: "sonnet" } }]);
  await showOrchestrator();
  await choose("sonnet");
  assert.deepEqual(sent, [{ model: "sonnet" }]);
  assert.deepEqual(picker(), { value: "sonnet", status: "Saved." });
});

void test("a save answered 500 { error } shows the error; the picker keeps the last saved value", async (t) => {
  stub(t, SETTING, [
    { status: 200, body: { model: "haiku" } },
    { status: 500, body: { error: "Could not save the setting" } },
  ]);
  await showOrchestrator();
  await choose("haiku");
  await choose("sonnet");
  assert.deepEqual(picker(), { value: "haiku", status: "Could not save the setting" });
});

void test("a save with no answer shows the error; the picker goes back to the saved value", async (t) => {
  stub(t, SETTING, [null]);
  await showOrchestrator();
  await choose("sonnet");
  assert.deepEqual(picker(), { value: "opus", status: "Could not save the setting" });
});

void test("an Orchestrator crash (a choice that is no text) stays in its section", async (t) => {
  t.mock.method(console, "error", () => {});
  stub(t, { model: "opus", choices: [{ not: "text" }] });
  await showOrchestrator();
  const titles = [...document.body.querySelectorAll(".part-guard-title")].map((n) => n.textContent);
  assert.deepEqual(titles, ["The Orchestrator section stopped working."]);
  assert.equal(
    document.body.querySelector("#settings-panel-orchestrator .part-guard") !== null,
    true,
  );
  showSection("agents");
  assert.equal(
    document.body.querySelector("#settings-tab-agents") !== null,
    true,
    "the list works",
  );
});
