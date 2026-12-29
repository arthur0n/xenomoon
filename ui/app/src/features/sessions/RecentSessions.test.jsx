// RecentSessions (#313): a row shows its name and "Today · 14:05"; "Naming…" or "No name yet" while
// it has no name; the × still deletes after a second click; a crash in the list shows its own guard
// message and leaves the live strip working. The list comes from the page's sessions store.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { sessions } from "./sessions-data.js";
import { whenText } from "./recent-view.js";
import RecentSessions from "./RecentSessions.jsx";
import SessionSection from "./SessionSection.jsx";

/** @typedef {import("../../../../lib/types.js").RecentSession} RecentSession */

const realFetch = globalThis.fetch;
afterEach(() => {
  cleanup();
  sessions.api.setState({ list: [] }, true);
  globalThis.fetch = realFetch;
});

/** Today at 14:05 as the server writes it. */
const today1405 = () => {
  const d = new Date();
  /** @param {number} n */
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T14:05`;
};

/** @param {RecentSession[]} list */
function show(list) {
  sessions.api.setState({ list }, true);
  return mount(<RecentSessions />).container;
}

void test('a row shows its name and "Today · 14:05" under a "Recent" heading', () => {
  const c = show([{ id: "a", title: "Login form fix", when: today1405(), naming: false }]);
  assert.equal(c.querySelector(".recent-head")?.textContent, "Recent");
  assert.equal(c.querySelector("#recent-sessions .name-text")?.textContent, "Login form fix");
  assert.equal(c.querySelector("#recent-sessions .meta")?.textContent, "Today · 14:05");
});

void test('no name yet: "Naming…" while naming, "No name yet" when not', () => {
  const when = today1405();
  const c = show([
    { id: "a", title: "", when, naming: true },
    { id: "b", title: "", when, naming: false },
  ]);
  const names = [...c.querySelectorAll(".name-text")].map((n) => n.textContent);
  assert.deepEqual(names, ["Naming…", "No name yet"]);
});

void test("the time of another day: Yesterday, else the day and month", () => {
  const now = new Date(2026, 0, 10, 12, 0);
  assert.equal(whenText("2026-01-09T09:30", now), "Yesterday · 09:30");
  assert.equal(whenText("2026-01-02T09:30", now), "2 Jan · 09:30");
});

void test("the × deletes after a second click", async () => {
  /** @type {string[]} */
  const calls = [];
  globalThis.fetch = /** @type {typeof fetch} */ (
    /** @type {unknown} */ (
      (/** @type {string} */ url, /** @type {{ method?: string }} */ init) => {
        calls.push(`${init?.method ?? "GET"} ${url}`);
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) });
      }
    )
  );
  const c = show([{ id: "a", title: "x", when: today1405(), naming: false }]);
  const btn = /** @type {HTMLButtonElement} */ (c.querySelector(".session-del-btn"));
  act(() => {
    btn.click();
  });
  assert.equal(btn.textContent, "del?");
  assert.deepEqual(calls, []);
  await act(async () => {
    btn.click();
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
  assert.equal(calls[0], "DELETE /api/sessions/a");
});

void test("a crash in the recent list shows its own message; the live strip stays", () => {
  const realError = console.error;
  console.error = () => {}; // React and the guard log the crash
  try {
    const bad = /** @type {RecentSession} */ (/** @type {unknown} */ ({ id: "a", title: {}, when: "w", naming: false })); // prettier-ignore
    sessions.api.setState({ list: [bad] }, true);
    const { container } = mount(<SessionSection send={() => {}} />);
    assert.equal(
      container.querySelector(".part-guard-title")?.textContent,
      "The recent sessions list stopped working.",
    );
    assert.ok(container.querySelector("#session-meta"), "the live strip is still drawn");
  } finally {
    console.error = realError;
  }
});
