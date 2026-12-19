// OwnerRules (#222): a switch click sends `owner_rules`; "N answered" opens the list of lines and
// closes it again; a crash shows in its own guard and the rest of the top bar stays.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { reduce } from "../../core/reducer.js";
import { initialState } from "../../core/state.js";
import { appStore } from "../../core/store.js";
import Topbar from "../../pages/project/Topbar.jsx";
import OwnerRules from "./OwnerRules.jsx";

afterEach(() => {
  cleanup();
  appStore.update(() => initialState());
});

/** @param {Element} el */
const click = (el) => {
  act(() => {
    /** @type {HTMLElement} */ (el).click();
  });
};

void test("a switch click sends owner_rules with that switch's new value", () => {
  /** @type {object[]} */
  const sent = [];
  const { container } = mount(<OwnerRules send={(m) => sent.push(m)} />);
  const findings = container.querySelector("#owner-findings");
  const design = container.querySelector("#owner-design");
  assert.ok(findings && design);
  click(findings);
  click(design);
  assert.deepEqual(sent, [
    { type: "owner_rules", findings: true },
    { type: "owner_rules", design: true },
  ]);
});

void test('"20 answered" opens a list of the 20 lines, and closes it again', () => {
  const lines = Array.from({ length: 20 }, (_, i) => ({
    at: `2026-12-19T00:00:${String(i).padStart(2, "0")}.000Z`,
    text: `answered ${String(i)}`,
  }));
  appStore.update((s) => ({ ...s, ownerRules: { findings: true, design: false, lines } }));
  const { container } = mount(<OwnerRules send={() => {}} />);
  const button = container.querySelector("#owner-answered");
  assert.ok(button);
  assert.equal(button.textContent, "20 answered");
  assert.equal(container.querySelector("#owner-lines"), null, "closed at first");
  click(button);
  const items = [...container.querySelectorAll("#owner-lines li")].map((li) => li.textContent);
  assert.deepEqual(
    items,
    lines.map((l) => l.text),
  );
  click(button);
  assert.equal(container.querySelector("#owner-lines"), null, "closed again");
});

void test("an ownerRules snapshot through the reducer is what the switches and the count show", () => {
  appStore.update((s) =>
    reduce(s, {
      type: "ownerRules",
      findings: false,
      design: true,
      lines: [{ at: "2026-12-19T00:00:00.000Z", text: "one" }],
    }),
  );
  const { container } = mount(<OwnerRules send={() => {}} />);
  const checked = (/** @type {string} */ id) =>
    /** @type {HTMLInputElement} */ (container.querySelector(id)).checked;
  assert.deepEqual([checked("#owner-findings"), checked("#owner-design")], [false, true]);
  assert.equal(container.querySelector("#owner-answered")?.textContent, "1 answered");
});

void test("a crash shows in the owner rules' own guard; the rest of the top bar stays", (t) => {
  t.mock.method(console, "error", () => {});
  appStore.update((s) => ({
    ...s,
    ownerRules: /** @type {never} */ ({ findings: false, design: false, lines: null }),
  }));
  const panels = { sidebar: false, activity: false };
  const { container } = mount(
    <Topbar
      send={() => {}}
      panels={panels}
      onToggleSidebar={() => {}}
      onToggleActivity={() => {}}
    />,
  );
  const titles = [...container.querySelectorAll(".part-guard-title")].map((p) => p.textContent);
  assert.deepEqual(titles, ["The owner rules stopped working."]);
  assert.ok(container.querySelector("header.topbar #settings-btn"), "the top bar still works");
  assert.ok(container.querySelector(".topbar-right > .part-guard.owner-rules"));
});
