// One project row: its icon buttons, its one line of text, the single-session rule, New session, and
// its session list (two or more), where a refusal of a session stop shows as the row's problem.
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

const TWO = [
  { key: "s1", state: "idle", lastLine: "x" },
  { key: "s2", state: "idle", lastLine: "y" },
];

void test("a refused session stop shows its reason as the row's problem", async () => {
  const reason = "That session has already ended.";
  const row = rowOf({ state: "idle", sessionList: TWO });
  const container = mountRow(row, { ok: false, reason });
  assert.equal(container.querySelector(".row-problem") === null, true, "no problem before");
  await act(async () => {
    btn(container, "session-stop:s1")?.click();
    await new Promise((r) => setTimeout(r, 0));
  });
  assert.equal(container.querySelector(".row-problem")?.textContent, reason);
});

void test("two sessions draw their lines inside the row with no guard message", () => {
  const row = rowOf({ state: "idle", sessionList: TWO });
  const container = mountRow(row, { ok: true });
  assert.equal(container.querySelectorAll("li.session").length, 2);
  assert.equal(container.querySelector(".row-count")?.textContent, "2 sessions");
  assert.equal(container.querySelector(".part-guard") === null, true);
});

void test("one session draws no session line: the row shows its text once and its Open opens it", () => {
  const row = rowOf({ state: "idle", lastLine: "Pushed t1", sessionList: [TWO[0]] });
  const container = mountRow(row, { ok: true });
  assert.equal(container.querySelector("ul.sessions") === null, true, "no session list");
  assert.equal(container.querySelector(".row-count")?.textContent, "1 session");
  const line = container.querySelector(".row-text");
  assert.deepEqual([line?.textContent, line?.getAttribute("title")], ["Pushed t1", "Pushed t1"]);
  assert.equal(container.textContent?.split("Pushed t1").length, 2, "the text shows once");
  assert.equal(btn(container, "open")?.textContent, "Open");
});

void test("the row line shows agent markdown as plain words; the original stays in title", () => {
  const raw = "- **#311:** no hourly `deploy` run";
  const c = mountRow(rowOf({ state: "idle", lastLine: raw }), { ok: true });
  const line = c.querySelector(".row-text");
  assert.deepEqual(
    [line?.textContent, line?.getAttribute("title")],
    ["#311: no hourly deploy run", raw],
  );
});

void test("an on row shows New session, Stop and Go idle as labelled icon buttons, then Open", () => {
  const row = rowOf({ state: "idle", paused: false, running: 0, sessionList: [] });
  const c = mountRow(row, { ok: true });
  const controls = [...c.querySelectorAll(".row-actions [data-control]")].map((b) => [
    b.getAttribute("data-control"),
    b.getAttribute("aria-label"),
    b.getAttribute("title"),
    b.querySelector("svg") !== null,
  ]);
  assert.deepEqual(controls, [
    ["session-new", "New session alpha", "New session", true],
    ["idle", "Go idle alpha", "Go idle", true],
    ["stop", "Stop alpha", "Stop", true],
    ["open", "Open alpha", null, false],
  ]);
});

void test("New session opens the project address in a tab new for every click", async (t) => {
  /** @type {string[]} */
  const names = [];
  /** @type {string[]} */
  const replaced = [];
  const tab = {
    location: { href: "about:blank", replace: (/** @type {string} */ u) => replaced.push(u) },
    focus: () => {},
  };
  t.mock.method(window, "open", (/** @type {string} */ _url, /** @type {string} */ name) => {
    names.push(name);
    return tab;
  });
  const c = mountRow(rowOf({ state: "idle", sessionList: [] }), { ok: true });
  for (let i = 0; i < 2; i += 1) {
    await act(async () => {
      btn(c, "session-new")?.click();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  assert.deepEqual(replaced, ["http://127.0.0.1:4100/", "http://127.0.0.1:4100/"]);
  assert.match(names[0] ?? "", /^xenomoon-new-a1-4100-[A-Za-z0-9_-]+$/);
  assert.notEqual(names[0], names[1]);
});

void test("an off row shows Start as text and no New session, Stop or session count", () => {
  const row = /** @type {import("./rows.js").HubViewRow} */ (
    /** @type {unknown} */ ({ id: "a1", name: "alpha", port: 4100, state: "off" })
  );
  const c = mountRow(row, { ok: true });
  const controls = [...c.querySelectorAll("[data-control]")].map((b) => b.textContent);
  assert.deepEqual(controls, ["Start"]);
  assert.equal(c.querySelector(".row-count") === null, true);
  assert.equal(c.querySelector(".row-port")?.textContent, ":4100");
});

void test("a working row's activity shows its tool as the chip and the rest as the line", () => {
  const c = mountRow(rowOf({ state: "working", activity: "Read src/a.js" }), { ok: true });
  assert.deepEqual(
    [c.querySelector(".row-chip")?.textContent, c.querySelector(".row-text")?.textContent],
    ["Read", "src/a.js"],
  );
});

void test("a row with a weekly link shows Weekly health opening it in a new tab; none without", () => {
  const url = "https://github.com/acme/alpha-app/issues?q=label%3Aweekly-health";
  const base = { id: "a1", name: "alpha", port: 4100, state: "off" };
  const off = (/** @type {Record<string, unknown>} */ extra) =>
    /** @type {import("./rows.js").HubViewRow} */ (/** @type {unknown} */ ({ ...base, ...extra }));
  const c = mountRow(off({ weekly: url }), { ok: true });
  const link = c.querySelector("a.row-weekly");
  assert.deepEqual(
    [link?.textContent, link?.getAttribute("href"), link?.getAttribute("target")],
    ["Weekly health", url, "_blank"],
  );
  cleanup();
  for (const weekly of [null, "http://github.com/acme/alpha-app/issues"]) {
    const none = mountRow(off({ weekly }), { ok: true });
    assert.equal(none.querySelector("a.row-weekly") === null, true, String(weekly));
    cleanup();
  }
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
