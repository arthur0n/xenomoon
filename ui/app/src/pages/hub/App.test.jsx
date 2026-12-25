// The hub page on screen: one group per section of rows.js in its order; a "Needs you" row shows its
// domain, a working row its activity line; a row that crashes shows the guard's message
// while the other rows stay; a crash outside the rows shows the whole-page message (HubPage, as main.jsx mounts it).
import { cleanup, domWindow, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { StrictMode, act } from "react";
import App, { HubPage } from "./App.jsx";
import ProjectRow from "./ProjectRow.jsx";
import { ConductorPart } from "./HubConductor.jsx";
import { IDLE, makeRowOps } from "./row-ops.js";

afterEach(cleanup);

/** @typedef {import("./App.jsx").HubApi} HubApi */

/**
 * A hub client whose stream delivers one live snapshot with `rows` at once.
 * @param {Record<string, unknown>[]} rows @returns {HubApi}
 */
function fakeApi(rows) {
  const ok = () => Promise.resolve(/** @type {{ ok: true }} */ ({ ok: true }));
  return {
    subscribe: (listener) => {
      const list = /** @type {import("./hub-api.js").HubPageRow[]} */ (
        /** @type {unknown} */ (rows)
      );
      listener({ rows: list, errors: [], connection: "live" });
      return () => {};
    },
    startRow: ok,
    stopRow: ok,
    stopSession: ok,
    pauseRow: ok,
    pauseAll: ok,
  };
}

/** @param {string} id @param {string} name @param {Record<string, unknown>} status @param {string} [domain] */
const onRow = (id, name, status, domain) => ({
  id,
  name,
  state: "on",
  port: 4100,
  status,
  stale: false,
  ...(domain === undefined ? {} : { domain }),
});

/** Names shown in one group (its rows.js section key), in order. @param {HTMLElement} c @param {string} key */
const namesIn = (c, key) =>
  [...c.querySelectorAll(`[data-section="${key}"] .row-name`)].map((n) => n.textContent ?? "");

/** The groups on the page as "key: title", in order. @param {HTMLElement} c */
const groupsOf = (c) =>
  [...c.querySelectorAll("section.group")].map(
    (g) =>
      `${g.getAttribute("data-section")}: ${g.querySelector(".group-title")?.firstChild?.textContent?.trim()}`,
  );

/** One ProjectRow alone, for `screen`. @param {import("./rows.js").RowScreen} screen */
const mountRow = (screen) => {
  const row = /** @type {import("./rows.js").HubViewRow} */ (
    /** @type {unknown} */ (onRow("a", "alpha", {}))
  );
  const item = { row, screen, actions: { start: false, stop: false, open: false }, address: null };
  return mount(
    <ProjectRow item={item} api={fakeApi([])} op={IDLE} stale={false} run={() => true} />,
  ).container;
};

/** @param {import("node:test").TestContext} t */
const quietConsole = (t) => t.mock.method(console, "error", () => {});

void test("a running row and a row that needs you land in their own groups", () => {
  const api = fakeApi([
    onRow("a", "alpha", { state: "working" }, "web"),
    onRow("b", "beta", { state: "waiting", lastLine: "Pick one" }, "web"),
  ]);
  const { container } = mount(
    <StrictMode>
      <App api={api} />
    </StrictMode>,
  );
  assert.deepEqual(namesIn(container, "needs-you"), ["beta"]);
  assert.deepEqual(namesIn(container, "domain:web"), ["alpha"]);
  assert.equal(
    container.querySelector(".g-needs [data-row='b']") !== null,
    true,
    "needs you as cards",
  );
  assert.equal(container.querySelector(".part-guard") === null, true, "no guard message");
});

void test("the groups stand in section order with their titles", () => {
  const api = fakeApi([
    onRow("n", "none", { state: "idle" }),
    onRow("w", "web-1", { state: "idle" }, "webapp"),
    onRow("e", "expo-1", { state: "idle" }, "expoapp"),
    onRow("q", "asks", { state: "waiting", lastLine: "?" }, "webapp"),
  ]);
  const { container } = mount(<App api={api} />);
  assert.deepEqual(groupsOf(container), [
    "needs-you: Needs you",
    "domain:expoapp: expoapp",
    "domain:webapp: webapp",
    "no-domain: No domain",
  ]);
  assert.deepEqual(namesIn(container, "domain:webapp"), ["web-1"]);
});

void test("one domain and nothing waiting: one group titled with the domain", () => {
  const api = fakeApi([onRow("a", "alpha", { state: "idle" }, "webapp")]);
  const { container } = mount(<App api={api} />);
  assert.deepEqual(groupsOf(container), ["domain:webapp: webapp"]);
});

void test("a needs-you row is a card with its domain label (none without a domain) and its question once", () => {
  const screen = {
    state: /** @type {const} */ ("needs-you"),
    label: "Needs you",
    waiting: "When is it done?",
  };
  const withDomain = mountRow({ ...screen, domain: "webapp" });
  assert.equal(withDomain.querySelector(".row-card .row-domain")?.textContent, "webapp");
  assert.equal(withDomain.querySelector(".row-waiting")?.textContent, "When is it done?");
  assert.equal(withDomain.textContent?.split("When is it done?").length, 2, "shown once");
  assert.equal(withDomain.querySelector("input, textarea") === null, true, "no answer field");
  cleanup();
  const without = mountRow({ ...screen, domain: "" });
  assert.equal(without.querySelector(".row-domain") === null, true, "no empty label");
});

void test("a working row shows its activity in one line; an idle row with no text none", () => {
  const working = mountRow({ state: "working", label: "Working", activity: "Read src/a.js" });
  const text = working.querySelector(".row-line .row-text");
  assert.deepEqual([text?.textContent, text?.getAttribute("title")], ["src/a.js", "src/a.js"]);
  cleanup();
  const idle = mountRow({ state: "idle", label: "Idle" });
  assert.equal(idle.querySelector(".row-text")?.textContent, "", "no text");
});

const MIXED = [
  onRow("a", "alpha", { state: "working" }, "webapp"),
  onRow("b", "beta", { state: "waiting", lastLine: "Pick one" }, "webapp"),
  onRow("c", "gamma", { state: "idle" }, "webapp"),
  onRow("d", "delta", { state: "idle" }, "expoapp"),
];
const OFF_E = { ...onRow("e", "eps", {}), state: "off", port: 4200 };

/** The chips as "text count, pressed". @param {HTMLElement} c */
const chipsOf = (c) =>
  [...c.querySelectorAll(".hub-filters .filter")].map(
    (b) => `${b.textContent ?? ""}${b.getAttribute("aria-pressed") === "true" ? " *" : ""}`,
  );

/** @param {HTMLElement} c */
const shownNames = (c) => [...c.querySelectorAll(".row-name")].map((n) => n.textContent ?? "");

void test("the filter chips show real counts and filter the rows; Other only when a row is in another state", () => {
  const { container } = mount(<App api={fakeApi(MIXED)} />);
  assert.deepEqual(chipsOf(container), ["All 4 *", "Needs you 1", "Working 1", "Idle 2"]);
  const chip = (/** @type {string} */ key) =>
    /** @type {HTMLButtonElement} */ (container.querySelector(`[data-filter="${key}"]`));
  const press = (/** @type {string} */ key) => {
    act(() => {
      chip(key).click();
    });
  };
  press("idle");
  assert.deepEqual(shownNames(container), ["delta", "gamma"]);
  assert.equal(chip("idle").getAttribute("aria-pressed"), "true");
  press("needs");
  assert.deepEqual(shownNames(container), ["beta"]);
  press("all");
  assert.equal(shownNames(container).length, 4);
  cleanup();
  const withOff = mount(<App api={fakeApi([...MIXED, OFF_E])} />);
  assert.deepEqual(chipsOf(withOff.container).at(-1), "Other 1");
});

void test("the search filters the rows by name; Escape clears it; Ctrl+K focuses it", () => {
  const { container } = mount(<App api={fakeApi(MIXED)} />);
  const input = /** @type {HTMLInputElement} */ (container.querySelector(".hub-search-input"));
  assert.equal(input.getAttribute("placeholder"), "Jump to a project");
  const type = (/** @type {string} */ value) => {
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      set?.call(input, value);
      input.dispatchEvent(event(new domWindow.Event("input", { bubbles: true })));
    });
  };
  /** @param {unknown} e @returns {Event} */
  function event(e) {
    return /** @type {Event} */ (e);
  }
  type("ALP");
  assert.deepEqual(shownNames(container), ["alpha"]);
  type("zzz");
  assert.deepEqual(shownNames(container), []);
  assert.equal(container.querySelector(".hub-none")?.textContent, "No project matches.");
  act(() => {
    input.dispatchEvent(
      event(new domWindow.KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
  });
  assert.equal(input.value, "");
  assert.equal(shownNames(container).length, 4);
  act(() => {
    document.dispatchEvent(
      event(new domWindow.KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true })),
    );
  });
  assert.equal(document.activeElement, input);
});

void test("the Conductor panel counts the projects that are on and offers nothing that does not work", () => {
  const { container } = mount(<App api={fakeApi([...MIXED, OFF_E])} />);
  const panel = /** @type {HTMLElement} */ (container.querySelector("aside.conductor"));
  assert.equal(panel.querySelector(".conductor-title")?.textContent, "Conductor");
  assert.equal(panel.querySelector(".conductor-reach")?.textContent, "4 projects in reach");
  assert.match(panel.querySelector(".conductor-empty")?.textContent ?? "", /^Not connected yet/);
  assert.equal(panel.querySelector("input")?.disabled, true);
  assert.equal(panel.querySelector("button") === null, true, "no buttons");
});

void test("a Conductor panel that cannot render shows its own message; the rows stay", (t) => {
  quietConsole(t);
  // A count that is no number: writing it as text throws inside the panel.
  const bad = /** @type {number} */ (/** @type {unknown} */ ({ toString: "bad" }));
  const { container } = mount(
    <>
      <ConductorPart reach={bad} />
      <App api={fakeApi(MIXED)} />
    </>,
  );
  const titles = [...container.querySelectorAll(".part-guard-title")].map((n) => n.textContent);
  assert.deepEqual(titles, ["The conductor panel stopped working."]);
  assert.equal(container.querySelector(".part-guard")?.tagName, "ASIDE");
  assert.equal(shownNames(container).length, 4);
});

/** A hub client whose one live snapshot carries `macCheck`. @param {unknown} macCheck @returns {HubApi} */
const macApi = (macCheck) => ({
  ...fakeApi(MIXED),
  subscribe: (listener) => {
    const rows = /** @type {import("./hub-api.js").HubPageRow[]} */ (
      /** @type {unknown} */ (MIXED)
    );
    const check = /** @type {import("./hub-api.js").MacCheckView} */ (macCheck);
    listener({ rows, errors: [], connection: "live", macCheck: check });
    return () => {};
  },
});

void test("the Mac check line shows the date and the new points, failed and none, with the report link", () => {
  const at = "2026-12-25T12:00:00.000Z";
  /** @type {[unknown, string][]} */
  const cases = [
    [{ state: "new", checkedAt: at, news: 3 }, "Mac check, 2026-12-25: 3 new points"],
    [{ state: "new", checkedAt: at, news: 1 }, "Mac check, 2026-12-25: 1 new point"],
    [{ state: "ok", checkedAt: at, news: 0 }, "Mac check, 2026-12-25: no new points"],
    [{ state: "failed", checkedAt: at, news: 0 }, "Mac check, 2026-12-25: the check failed"],
    [
      { state: "ok", checkedAt: at, news: 0, code: 2 },
      "Mac check, 2026-12-25: no new points; framework code: 2 new holes",
    ],
    [
      { state: "new", checkedAt: at, news: 1, code: 0 },
      "Mac check, 2026-12-25: 1 new point; framework code: no new holes",
    ],
  ];
  for (const [check, words] of cases) {
    const { container } = mount(<App api={macApi(check)} />);
    const line = container.querySelector(".mac-check");
    assert.equal(line?.querySelector("strong")?.textContent, words);
    const link = line?.querySelector("a");
    assert.deepEqual(
      [link?.textContent, link?.getAttribute("href")],
      ["Read the report", "/api/hub/mac-check"],
    );
    cleanup();
  }
  const { container } = mount(<App api={fakeApi(MIXED)} />);
  assert.equal(container.querySelector(".mac-check"), null, "no line without a check");
});

void test("a Mac check line that cannot render shows its own message; the rows and the page stay", (t) => {
  quietConsole(t);
  // A date that is no text: slicing it throws inside the line.
  const { container } = mount(<HubPage api={macApi({ state: "ok", checkedAt: 5, news: 0 })} />);
  const titles = [...container.querySelectorAll(".part-guard-title")].map((n) => n.textContent);
  assert.deepEqual(titles, ["The Mac check line stopped working."]);
  assert.equal(shownNames(container).length, 4);
  assert.equal(container.querySelector(".part-guard-page"), null);
});

void test("a row that throws while rendering shows its message; the other row stays", (t) => {
  quietConsole(t);
  // lastLine is not text: rendering it as a child throws (objects are not valid React children).
  const api = fakeApi([
    onRow("a", "alpha", { state: "working" }),
    onRow("b", "beta", { state: "waiting", lastLine: { not: "text" } }),
  ]);
  const { container } = mount(
    <StrictMode>
      <App api={api} />
    </StrictMode>,
  );
  const titles = [...container.querySelectorAll(".part-guard-title")].map((n) => n.textContent);
  assert.deepEqual(titles, ["The beta row stopped working."]);
  assert.equal(container.querySelector(".part-guard")?.tagName, "LI", "the message is a list item");
  assert.deepEqual(namesIn(container, "no-domain"), ["alpha"]);
  assert.equal(container.querySelector(".part-guard-page") === null, true, "the page still stands");
});

void test("a row whose name is no text shows its own message; the healthy row and the page stay", (t) => {
  quietConsole(t);
  // Both rows are working, so sorting compares their names; hub-api.js does not check the name.
  const api = fakeApi([
    onRow("a", "alpha", { state: "working" }),
    { ...onRow("b", "", { state: "working" }), name: { toString: "bad" } },
  ]);
  const { container } = mount(
    <StrictMode>
      <HubPage api={api} />
    </StrictMode>,
  );
  assert.deepEqual(namesIn(container, "no-domain"), ["alpha"]);
  const titles = [...container.querySelectorAll(".part-guard-title")].map((n) => n.textContent);
  assert.deepEqual(titles, ["The project row stopped working."]);
  assert.equal(container.querySelector(".part-guard-page") === null, true, "no page message");
});

void test("a crash outside the rows shows the whole-page message", (t) => {
  quietConsole(t);
  /** @type {HubApi} */
  const api = {
    ...fakeApi([]),
    subscribe: () => {
      throw new Error("the stream could not open");
    },
  };
  const { container } = mount(
    <StrictMode>
      <HubPage api={api} />
    </StrictMode>,
  );
  assert.equal(
    container.querySelector(".part-guard-page .part-guard-title")?.textContent,
    "The hub page stopped working.",
  );
  assert.equal(
    container.querySelector(".part-guard-error")?.textContent,
    "the stream could not open",
  );
  assert.equal(
    container.querySelector(".hub") === null,
    true,
    "the page is replaced by the message",
  );
});

/** A hub client whose snapshots the test pushes with `push`; it counts start requests.
 * @param {Record<string, unknown>[]} rows */
function liveApi(rows) {
  /** @type {(s: import("./hub-api.js").HubSnapshot) => void} */
  let listener = () => {};
  const count = { starts: 0 };
  const api = /** @type {HubApi} */ ({
    subscribe: (l) => {
      listener = l;
      return () => {};
    },
    startRow: () => {
      count.starts += 1;
      return Promise.resolve({ ok: true });
    },
    stopRow: () => Promise.resolve({ ok: true }),
    pauseRow: () => Promise.resolve({ ok: true }),
    pauseAll: () => Promise.resolve({ ok: true }),
    stopSession: () => Promise.resolve({ ok: true }),
  });
  /** @param {"live" | "reconnecting"} connection @param {Record<string, unknown>[]} [now] */
  const push = (connection, now = rows) => {
    act(() => {
      listener({
        rows: /** @type {import("./hub-api.js").HubPageRow[]} */ (/** @type {unknown} */ (now)),
        errors: [],
        connection,
      });
    });
  };
  return { api, push, count };
}

/** @param {HTMLElement} c @param {string} kind */
const buttonOf = (c, kind) =>
  /** @type {HTMLButtonElement | null} */ (c.querySelector(`[data-control="${kind}"]`));

const offRow = { ...onRow("a", "alpha", {}), state: "off", port: 4200 };

void test("reconnecting blocks Start and Stop (a click sends nothing) but not Open; live frees them", () => {
  const { api, push, count } = liveApi([offRow, onRow("b", "beta", { state: "idle" })]);
  const { container } = mount(<App api={api} />);
  push("reconnecting");
  const start = buttonOf(container, "start");
  assert.deepEqual(
    [
      start?.getAttribute("aria-disabled"),
      buttonOf(container, "stop")?.getAttribute("aria-disabled"),
    ],
    ["true", "true"],
  );
  assert.equal(buttonOf(container, "open")?.getAttribute("aria-disabled"), null, "open stays");
  act(() => start?.click());
  assert.equal(count.starts, 0, "no request while reconnecting");
  push("live");
  assert.equal(buttonOf(container, "start")?.getAttribute("aria-disabled"), null);
  act(() => buttonOf(container, "start")?.click());
  assert.equal(count.starts, 1);
});

/** Mounts App on one off row with a hand clock, clicks Start and lets the accepted answer land.
 * @param {unknown[]} cleared */
async function startedRow(cleared) {
  const timers = { set: () => 7, clear: (/** @type {unknown} */ h) => void cleared.push(h) };
  const { api, push } = liveApi([offRow]);
  const mounted = mount(<App api={api} rowOps={makeRowOps({ timers })} />);
  push("live");
  await act(async () => {
    buttonOf(mounted.container, "start")?.click();
    await new Promise((r) => setTimeout(r, 0));
  });
  return { ...mounted, push };
}

void test("an accepted start shows Starting… until the feed shows the row on, then Stop is free", async () => {
  /** @type {unknown[]} */
  const cleared = [];
  const { container, push } = await startedRow(cleared);
  assert.equal(buttonOf(container, "start")?.textContent, "Starting…", "busy after the answer");
  push("live", [offRow]);
  assert.equal(buttonOf(container, "start")?.getAttribute("aria-busy"), "true", "same state");
  push("live", [{ ...offRow, state: "on" }]);
  assert.deepEqual(
    [
      buttonOf(container, "start"),
      buttonOf(container, "stop")?.getAttribute("aria-disabled"),
      cleared,
    ],
    [null, null, [7]],
  );
});

void test("unmounting the page clears a waiting start's settle timer", async () => {
  /** @type {unknown[]} */
  const cleared = [];
  const { unmount } = await startedRow(cleared);
  assert.deepEqual(cleared, [], "still waiting");
  unmount();
  assert.deepEqual(cleared, [7]);
});

void test("the header's Go idle all and Continue all call the all-rows routes; a refusal shows its reason", async () => {
  /** @type {string[]} */
  const asked = [];
  const api = {
    ...fakeApi([onRow("a", "alpha", { state: "idle", paused: false, running: 0 })]),
    pauseAll: (/** @type {"idle" | "continue"} */ kind) => {
      asked.push(kind);
      return Promise.resolve(
        kind === "idle"
          ? /** @type {const} */ ({ ok: true })
          : /** @type {const} */ ({ ok: false, reason: "alpha: refused" }),
      );
    },
  };
  const { container } = mount(<App api={api} />);
  const all = (/** @type {string} */ kind) =>
    /** @type {HTMLButtonElement} */ (container.querySelector(`[data-control="all-${kind}"]`));
  assert.equal(all("idle").textContent, "Go idle all");
  assert.equal(all("continue").textContent, "Continue all");
  await act(async () => {
    all("idle").click();
    await new Promise((r) => setTimeout(r, 0));
  });
  await act(async () => {
    all("continue").click();
    await new Promise((r) => setTimeout(r, 0));
  });
  assert.deepEqual(asked, ["idle", "continue"]);
  assert.equal(container.querySelector(".hub-bulk .row-problem")?.textContent, "alpha: refused");
});
