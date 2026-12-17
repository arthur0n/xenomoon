// The side panel's last section: one tab row (Promote, Agents, rescan); a stored tab that no longer
// exists (Design "assets", Skills, Tokens) opens on Promote; a stored Agents opens on Agents.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import MoreSection from "./MoreSection.jsx";
import { TAB_KEY } from "./project-view.js";

afterEach(() => {
  cleanup();
  localStorage.removeItem(TAB_KEY);
});

/** @param {HTMLElement} c */
const chosen = (c) =>
  [...c.querySelectorAll('[role="tab"][aria-selected="true"]')].map((n) => n.textContent);

void test("one tab row: Promote and Agents, then the rescan button", () => {
  const { container } = mount(<MoreSection send={() => {}} />);
  assert.deepEqual(
    [...container.querySelectorAll(".wb-tabs button")].map(
      (n) => n.getAttribute("data-tab") ?? n.id,
    ),
    ["promote", "agents", "refresh"],
  );
  assert.equal(container.querySelector("#design-tabcount"), null);
});

void test("a stored tab that was removed falls back to Promote", () => {
  for (const gone of ["assets", "skills", "tokens"]) {
    localStorage.setItem(TAB_KEY, gone);
    const { container } = mount(<MoreSection send={() => {}} />);
    assert.deepEqual(chosen(container), ["Promote"], gone);
    assert.equal(container.querySelector("#promotions-pane")?.hasAttribute("hidden"), false);
    cleanup();
  }
});

void test("a stored Agents tab opens on Agents", () => {
  localStorage.setItem(TAB_KEY, "agents");
  const { container } = mount(<MoreSection send={() => {}} />);
  assert.deepEqual(chosen(container), ["Agents"]);
  assert.equal(container.querySelector("#project-pane")?.hasAttribute("hidden"), false);
});
