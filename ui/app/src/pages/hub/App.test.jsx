// The hub page on screen: rows land in their group; a row that crashes shows the guard's message
// while the other rows stay; a crash outside the rows shows the whole-page message (HubPage, as main.jsx mounts it).
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { StrictMode } from "react";
import App, { HubPage } from "./App.jsx";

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
  };
}

/** @param {string} id @param {string} name @param {Record<string, unknown>} status */
const onRow = (id, name, status) => ({ id, name, state: "on", port: 4100, status, stale: false });

/** Names shown in one group, in order. @param {HTMLElement} c @param {string} group */
const namesIn = (c, group) =>
  [...c.querySelectorAll(`.${group} .row-name`)].map((n) => n.textContent ?? "");

/** @param {import("node:test").TestContext} t */
const quietConsole = (t) => t.mock.method(console, "error", () => {});

void test("a running row and a row that needs you land in their own groups", () => {
  const api = fakeApi([
    onRow("a", "alpha", { state: "working" }),
    onRow("b", "beta", { state: "waiting", lastLine: "Pick one" }),
  ]);
  const { container } = mount(
    <StrictMode>
      <App api={api} />
    </StrictMode>,
  );
  assert.deepEqual(namesIn(container, "g-needs"), ["beta"]);
  assert.deepEqual(namesIn(container, "g-rest"), ["alpha"]);
  assert.equal(container.querySelector(".part-guard") === null, true, "no guard message");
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
  assert.deepEqual(namesIn(container, "g-rest"), ["alpha"]);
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
  assert.deepEqual(namesIn(container, "g-rest"), ["alpha"]);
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
