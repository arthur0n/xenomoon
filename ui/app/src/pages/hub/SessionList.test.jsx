// The sessions list of one hub row, alone: a line per session with its Stop and Open, drawn only for
// two or more sessions; every request goes through the row's `run`.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import SessionList from "./SessionList.jsx";
import { sessionsOf } from "./rows.js";

afterEach(cleanup);

/** @typedef {import("./row-ops.js").Busy} Busy */

const LIST = [
  { key: "s1", state: "waiting", waiting: "Pick one" },
  { key: "s2", state: "working", activity: "Read /p/a.js", lastLine: "x" },
];

/** @param {unknown} [list] @param {Record<string, unknown>} [over] */
const rowOf = (list = LIST, over = {}) =>
  /** @type {import("./rows.js").HubViewRow} */ (
    /** @type {unknown} */ ({
      id: "a1",
      name: "alpha",
      port: 4100,
      state: "on",
      status: { path: "/p", state: "idle", sessionList: list },
      ...over,
    })
  );

/** The hub client and the runner as spies: `run` records each request and starts its call at once.
 * @param {{ stale?: boolean, busy?: Busy | null }} [opts] */
function setup(opts = {}) {
  /** @type {string[]} */
  const stops = [];
  /** @type {Array<[string, Busy]>} */
  const runs = [];
  const api = /** @type {import("./SessionList.jsx").HubApi} */ ({
    stopSession: (/** @type {string} */ rowId, /** @type {string} */ key) => {
      stops.push(`${rowId}:${key}`);
      return Promise.resolve({ ok: true });
    },
  });
  /** @param {string} id @param {Busy} kind @param {() => Promise<unknown>} call */
  const run = (id, kind, call) => {
    runs.push([id, kind]);
    void call();
    return true;
  };
  const view = (
    /** @type {import("./rows.js").HubViewRow} */ row,
    /** @type {Busy | null} */ busy = opts.busy ?? null,
  ) => (
    <SessionList
      row={row}
      sessions={sessionsOf(row)}
      api={api}
      busy={busy}
      stale={opts.stale ?? false}
      run={run}
    />
  );
  return { stops, runs, view };
}

/** window.open as a spy for one test: every call and the replace() of the tab it returns.
 * @param {import("node:test").TestContext} t */
function fakeOpen(t) {
  /** @type {string[]} */
  const names = [];
  /** @type {string[]} */
  const replaced = [];
  const original = window.open;
  window.open = /** @type {typeof window.open} */ (
    /** @type {unknown} */ (
      (/** @type {string} */ _url, /** @type {string} */ name) => {
        names.push(name);
        return {
          location: { href: "about:blank", replace: (/** @type {string} */ u) => replaced.push(u) },
          focus: () => {},
        };
      }
    )
  );
  t.after(() => {
    window.open = original;
  });
  return { names, replaced };
}

/** @param {HTMLElement} c @param {string} control */
const btn = (c, control) =>
  /** @type {HTMLButtonElement | null} */ (c.querySelector(`[data-control="${control}"]`));

void test("two sessions show both lines, each with its Open and Stop under distinct names", () => {
  const { container } = mount(setup().view(rowOf()));
  const lines = [...container.querySelectorAll("li.session")].map((li) => [
    li.querySelector(".session-state")?.textContent,
    li.querySelector(".session-text")?.textContent,
  ]);
  assert.deepEqual(lines, [
    ["needs you", "Pick one"],
    ["working", "Read a.js"],
  ]);
  const controls = [...container.querySelectorAll("[data-control]")].map((b) =>
    b.getAttribute("data-control"),
  );
  assert.deepEqual(controls, [
    "session-stop:s1",
    "session-open:s1",
    "session-stop:s2",
    "session-open:s2",
  ]);
  assert.equal(
    btn(container, "session-stop:s1")?.getAttribute("title"),
    "Stop",
    "icon has a title",
  );
  assert.equal(btn(container, "session-stop:s1")?.querySelector("svg") !== null, true);
  const labels = ["session-open:s1", "session-stop:s1", "session-open:s2", "session-stop:s2"].map(
    (c) => btn(container, c)?.getAttribute("aria-label"),
  );
  assert.equal(new Set(labels).size, 4, "no two buttons share a name");
  assert.equal(labels[1], "Stop session 1 (needs you: Pick one) of alpha");
  assert.equal(labels[2], "Open session 2 (working: Read a.js) of alpha");
});

void test("a session's issues come before its line; a session with none shows its line as before (#271)", () => {
  const list = [
    { key: "s1", state: "idle", lastLine: "Building", issues: [12] },
    { key: "s2", state: "idle", lastLine: "Two", issues: ["x#12", 3] },
    { key: "s3", state: "idle", lastLine: "Plain" },
    { key: "s4", state: "idle", lastLine: "", issues: [5] },
  ];
  const { container } = mount(setup().view(rowOf(list)));
  const texts = [...container.querySelectorAll(".session-text")].map((el) => el.textContent);
  assert.deepEqual(texts, ["#12 · Building", "x#12, #3 · Two", "Plain", "#5"]);
});

void test("pressing a session's Stop runs api.stopSession(row id, key) through run", () => {
  const { stops, runs, view } = setup();
  const { container } = mount(view(rowOf()));
  act(() => btn(container, "session-stop:s2")?.click());
  assert.deepEqual(runs, [["a1", "session-stop"]]);
  assert.deepEqual(stops, ["a1:s2"]);
});

void test("pressing a session's Open opens that session's tab name and address", (t) => {
  const { names, replaced } = fakeOpen(t);
  const { runs, view } = setup();
  const { container } = mount(view(rowOf()));
  act(() => btn(container, "session-open:s1")?.click());
  assert.deepEqual(runs, [["a1", "session-open"]]);
  assert.deepEqual(names, ["xenomoon-session-s1"]);
  assert.deepEqual(replaced, ["http://127.0.0.1:4100/?session=s1"]);
});

void test("no session or one session draws nothing (the row's Open opens the one)", () => {
  const { view } = setup();
  const none = mount(view(rowOf([])));
  assert.equal(none.container.innerHTML, "");
  cleanup();
  const one = mount(view(rowOf([LIST[0]])));
  assert.equal(one.container.innerHTML, "");
});

void test("an off row shows no list", () => {
  const { container } = mount(setup().view(rowOf(LIST, { state: "off" })));
  assert.equal(container.innerHTML, "");
});

void test("while stale the session Stop is blocked and sends nothing; Open is not", (t) => {
  fakeOpen(t);
  const { stops, runs, view } = setup({ stale: true });
  const { container } = mount(view(rowOf()));
  assert.equal(btn(container, "session-stop:s1")?.getAttribute("aria-disabled"), "true");
  assert.equal(btn(container, "session-open:s1")?.getAttribute("aria-disabled"), null);
  act(() => btn(container, "session-stop:s1")?.click());
  assert.deepEqual([runs.length, stops.length], [0, 0]);
  act(() => btn(container, "session-open:s1")?.click());
  assert.equal(runs.length, 1);
});

void test("only the pressed session button shows the busy text; every button is blocked meanwhile", () => {
  const { view } = setup();
  const row = rowOf();
  const { container, rerender } = mount(view(row));
  act(() => btn(container, "session-stop:s1")?.click());
  rerender(view(row, "session-stop"));
  const texts = ["session-stop:s1", "session-stop:s2", "session-open:s1"].map((c) => [
    btn(container, c)?.textContent,
    btn(container, c)?.getAttribute("aria-disabled"),
  ]);
  assert.deepEqual(texts, [
    ["Stopping…", "true"],
    ["Stop", "true"],
    ["Open", "true"],
  ]);
});
