// One project row with its session list: a refusal of a session stop shows as the row's problem, and
// a session entry that cannot render shows the guard's message for the list only.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act, useSyncExternalStore } from "react";
import ProjectRow from "./ProjectRow.jsx";
import { makeRowOps } from "./row-ops.js";
import { actionsOf, addressOf, screenOf } from "./rows.js";

afterEach(cleanup);

/** @param {Record<string, unknown>} status */
const rowOf = (status) =>
  /** @type {import("./rows.js").HubViewRow} */ (
    /** @type {unknown} */ ({ id: "a1", name: "alpha", port: 4100, state: "on", status })
  );

/** @param {import("./rows.js").HubViewRow} row */
const itemOf = (row) => ({
  row,
  screen: screenOf(row),
  actions: actionsOf(row, [row]),
  address: addressOf(row),
});

/** The row wired to a real row-ops store, as App wires it; `stopSession` answers `answer`.
 * @param {import("./rows.js").HubViewRow} row @param {import("./hub-api.js").RowResult} answer */
function mountRow(row, answer) {
  const ops = makeRowOps();
  ops.keep([row.id]);
  const api = /** @type {import("./SessionList.jsx").HubApi} */ (
    /** @type {unknown} */ ({ stopSession: () => Promise.resolve(answer) })
  );
  function Harness() {
    const all = useSyncExternalStore(ops.subscribe, ops.snapshot);
    const op = all.get(row.id) ?? { busy: null, problem: null };
    return <ProjectRow item={itemOf(row)} api={api} op={op} stale={false} run={ops.run} />;
  }
  return mount(<Harness />).container;
}

/** @param {HTMLElement} c @param {string} control */
const btn = (c, control) =>
  /** @type {HTMLButtonElement | null} */ (c.querySelector(`[data-control="${control}"]`));

void test("a refused session stop shows its reason as the row's problem", async () => {
  const reason = "That session has already ended.";
  const row = rowOf({ state: "idle", sessionList: [{ key: "s1", state: "idle", lastLine: "x" }] });
  const container = mountRow(row, { ok: false, reason });
  assert.equal(container.querySelector(".row-problem") === null, true, "no problem before");
  await act(async () => {
    btn(container, "session-stop:s1")?.click();
    await new Promise((r) => setTimeout(r, 0));
  });
  assert.equal(container.querySelector(".row-problem")?.textContent, reason);
});

void test("a session entry that cannot render shows the guard's message for the list; the row's buttons stay", (t) => {
  t.mock.method(console, "error", () => {});
  // A session entry whose key cannot be read throws inside the list, while the row itself never reads it.
  const bad = Object.defineProperty({}, "key", {
    get() {
      throw new Error("unreadable key");
    },
  });
  const row = rowOf({ state: "idle", sessionList: [bad] });
  const container = mountRow(row, { ok: true });
  const titles = [...container.querySelectorAll(".part-guard-title")].map((n) => n.textContent);
  assert.deepEqual(titles, ["The alpha session list stopped working."]);
  assert.equal(container.querySelector("ul.sessions") === null, true, "no list");
  assert.equal(btn(container, "open")?.textContent, "Open");
  assert.equal(btn(container, "stop")?.textContent, "Stop");
  assert.equal(container.querySelector(".row-name")?.textContent, "alpha");
});

void test("a healthy row shows the list inside its row and no guard message", () => {
  const row = rowOf({ state: "idle", sessionList: [{ key: "s1", state: "idle", lastLine: "x" }] });
  const container = mountRow(row, { ok: true });
  assert.equal(container.querySelectorAll("li.session").length, 1);
  assert.equal(container.querySelector(".part-guard") === null, true);
});

/** The row's pause button text, or null. @param {Record<string, unknown>} status */
const pauseButton = (status) => {
  const c = mountRow(rowOf({ state: "idle", ...status }), { ok: true });
  const b = btn(c, "idle") ?? btn(c, "continue");
  const note = c.querySelector(".row-idle-note")?.textContent ?? null;
  cleanup();
  return [b?.textContent ?? null, note];
};

void test("an on row offers Go idle when not paused, Continue when paused, none for an older server", () => {
  assert.deepEqual(pauseButton({ paused: false, running: 0 }), ["Go idle", null]);
  assert.deepEqual(pauseButton({ paused: true, running: 0 }), ["Continue", null]);
  assert.deepEqual(pauseButton({}), [null, "go idle not supported (older version)"]);
});

void test("a paused row shows its pausing or idle label", () => {
  const c = mountRow(rowOf({ state: "working", paused: true, running: 3 }), { ok: true });
  assert.equal(c.querySelector(".row-state")?.textContent, "pausing: 3 agents still running");
});

void test("row Open and session Open of the row's session open one tab name (#192)", async (t) => {
  /** @type {string[]} */
  const names = [];
  const tab = { location: { href: "about:blank", replace: () => {} }, focus: () => {} };
  t.mock.method(window, "open", (/** @type {string} */ _url, /** @type {string} */ name) => {
    names.push(name);
    return tab;
  });
  const sessionList = [
    { key: "s1", state: "waiting", lastLine: "x" },
    { key: "s2", state: "idle", lastLine: "y" },
  ];
  const c = mountRow(rowOf({ state: "waiting", openKey: "s1", sessionList }), { ok: true });
  for (const control of ["open", "session-open:s1"]) {
    await act(async () => {
      btn(c, control)?.click();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  assert.deepEqual(names, ["xenomoon-session-s1", "xenomoon-session-s1"]);
});
