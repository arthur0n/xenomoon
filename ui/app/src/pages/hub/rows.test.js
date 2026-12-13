// Tests for the hub page's list logic (rows.js): screen state, sections, actions, address.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf, addressOf, rowSections, screenOf, tabNameOf } from "./rows.js";

/** @typedef {import("./rows.js").HubViewRow} HubViewRow */

/** @param {Partial<HubViewRow>} over @returns {HubViewRow} */
function row(over = {}) {
  return {
    id: "a1",
    install: "/i",
    name: "alpha",
    project: "/p",
    port: 4100,
    domain: null,
    state: "off",
    ...over,
  };
}

/** @param {"idle" | "working" | "waiting"} state @param {string} [lastLine] */
function on(state, lastLine = "last") {
  const status = {
    name: "alpha",
    path: "/p",
    domain: "webapp",
    port: 4100,
    pid: 1,
    state,
    sessions: 1,
    lastLine,
    at: "t",
    paused: false,
    running: 0,
  };
  return row({ state: "on", status });
}

void test("on + waiting is needs-you and carries the waiting text", () => {
  assert.deepEqual(screenOf(on("waiting", "approve deploy?")), {
    state: "needs-you",
    label: "needs you",
    waiting: "approve deploy?",
    domain: "",
  });
});

void test("working and idle carry no waiting text", () => {
  assert.deepEqual(screenOf(on("working")), { state: "working", label: "working" });
  assert.deepEqual(screenOf(on("idle")), { state: "idle", label: "idle" });
});

void test("on with watch no-stream is 'on, update this install' even when the probe said waiting", () => {
  assert.deepEqual(screenOf({ ...on("waiting"), watch: "no-stream" }), {
    state: "no-stream",
    label: "on, update this install",
  });
});

void test("on without a status yet is on-no-status", () => {
  assert.deepEqual(screenOf(row({ state: "on" })), {
    state: "on-no-status",
    label: "on, no status yet",
  });
});

void test("off, held, unknown, unbound show their own plain words", () => {
  const labels = /** @type {const} */ (["off", "held", "unknown", "unbound"]).map(
    (state) => screenOf(row({ state })).label,
  );
  assert.deepEqual(labels, [
    "off",
    "port used by another project",
    "state not known",
    "no port set",
  ]);
});

/** @param {HubViewRow[]} rows @returns {[string, string[]][]} each section's key and row ids */
const shape = (rows) => rowSections(rows).map((s) => [s.key, s.items.map((i) => i.row.id)]);

void test("sections: needs you first, then one per domain alphabetically, then no domain last", () => {
  const rows = [
    row({ id: "n", name: "n", domain: null }),
    row({ id: "w", name: "w", domain: "webapp" }),
    { ...on("waiting"), id: "q", name: "q", domain: "webapp" },
    row({ id: "e", name: "e", domain: "expoapp" }),
  ];
  assert.deepEqual(
    rowSections(rows).map((s) => [s.key, s.title]),
    [
      ["needs-you", "Needs you"],
      ["domain:expoapp", "expoapp"],
      ["domain:webapp", "webapp"],
      ["no-domain", "No domain"],
    ],
  );
});

void test("no needs-you section when no row needs you, and no empty sections", () => {
  assert.deepEqual(shape([row({ id: "w", domain: "webapp" })]), [["domain:webapp", ["w"]]]);
  assert.deepEqual(rowSections([]), []);
});

void test("needs you gathers rows of every domain and of none; each row is in exactly one section", () => {
  const rows = [
    { ...on("waiting"), id: "a", name: "a", domain: "webapp" },
    { ...on("waiting"), id: "b", name: "b", domain: "expoapp" },
    { ...on("waiting"), id: "c", name: "c", domain: null },
    row({ id: "d", name: "d", domain: "webapp" }),
  ];
  assert.deepEqual(shape(rows), [
    ["needs-you", ["a", "b", "c"]],
    ["domain:webapp", ["d"]],
  ]);
});

void test("a row with an empty or non-text domain goes to no domain", () => {
  const odd = /** @type {string} */ (/** @type {unknown} */ (42));
  assert.deepEqual(
    shape([row({ id: "x", domain: "" }), row({ id: "y", name: "b", domain: odd })]),
    [["no-domain", ["x", "y"]]],
  );
});

void test("inside a section rows stand by name then id, whatever the input order", () => {
  const rows = [
    row({ id: "b", name: "beta", domain: "webapp" }),
    row({ id: "z", name: "alpha", domain: "webapp" }),
    row({ id: "y", name: "alpha", domain: "webapp" }),
  ];
  const expected = [["domain:webapp", ["y", "z", "b"]]];
  assert.deepEqual(shape(rows), expected);
  assert.deepEqual(shape([...rows].reverse()), expected);
});

void test("needs-you rows stand by name then id too", () => {
  const rows = [
    { ...on("waiting"), id: "z", name: "beta" },
    { ...on("waiting"), id: "y", name: "alpha" },
    { ...on("waiting"), id: "x", name: "alpha" },
  ];
  assert.deepEqual(shape(rows), [["needs-you", ["x", "y", "z"]]]);
});

void test("a state change does not move a row inside its domain", () => {
  /** @param {"idle" | "working"} a @param {HubViewRow["state"]} b */
  const rows = (a, b) => [
    row({ id: "c", name: "gamma", domain: "webapp", state: b }),
    { ...on(a), id: "a", name: "alpha", domain: "webapp" },
    row({ id: "b", name: "beta", domain: "webapp", state: "unknown" }),
  ];
  const expected = [["domain:webapp", ["a", "b", "c"]]];
  assert.deepEqual(shape(rows("idle", "off")), expected);
  assert.deepEqual(shape(rows("working", "held")), expected);
});

void test("a working row carries its activity with the project folder cut out", () => {
  const r = { ...on("working"), status: { ...on("working").status, activity: "Edit /p/src/a.js" } };
  assert.deepEqual(screenOf(/** @type {HubViewRow} */ (r)), {
    state: "working",
    label: "working",
    activity: "Edit src/a.js",
  });
});

void test("activity is absent when not sent, and on every state but working", () => {
  assert.equal("activity" in screenOf(on("working")), false);
  for (const state of /** @type {const} */ (["idle", "waiting"])) {
    const r = { ...on(state), status: { ...on(state).status, activity: "Read /p/x" } };
    assert.equal("activity" in screenOf(/** @type {HubViewRow} */ (r)), false, state);
  }
});

void test('a needs-you row\'s screen carries its domain; "" when it has none', () => {
  assert.equal(screenOf({ ...on("waiting"), domain: "expoapp" }).domain, "expoapp");
  assert.equal(screenOf(on("waiting")).domain, "");
  assert.equal("domain" in screenOf({ ...on("idle"), domain: "expoapp" }), false);
});

void test("an on row with a port offers stop and open", () => {
  assert.deepEqual(actionsOf(on("idle"), []), { start: false, stop: true, open: true });
});

void test("an off row offers start, and not open", () => {
  assert.deepEqual(actionsOf(row(), [row()]), { start: true, stop: false, open: false });
});

void test("an off stale row offers nothing (lifecycle refuses its start)", () => {
  const stale = row({ stale: { file: "/i/.xenomoon.json", reason: "bad json" } });
  assert.deepEqual(actionsOf(stale, [stale]), { start: false, stop: false, open: false });
});

void test("an off row whose port another row holds on offers nothing", () => {
  const off = row();
  const peer = { ...on("idle"), id: "b2", name: "beta" };
  assert.deepEqual(actionsOf(off, [off, peer]), { start: false, stop: false, open: false });
});

void test("held, unknown and unbound rows offer nothing", () => {
  for (const state of /** @type {const} */ (["held", "unknown", "unbound"])) {
    assert.deepEqual(
      actionsOf(row({ state }), []),
      { start: false, stop: false, open: false },
      state,
    );
  }
});

void test("every row state gives start, stop and open, and only an on row offers open", () => {
  const states = /** @type {const} */ (["on", "off", "held", "unknown", "unbound"]);
  for (const state of states) {
    const actions = actionsOf(row({ state }), []);
    assert.deepEqual(Object.keys(actions).sort(), ["open", "start", "stop"], state);
    assert.equal(actions.open, state === "on", state);
  }
  assert.equal(actionsOf(on("waiting"), []).open, true);
});

void test("addressOf: an on row with a port gives its address; off or no port gives nothing", () => {
  assert.equal(addressOf(on("idle")), "http://127.0.0.1:4100/");
  assert.equal(addressOf({ ...on("idle"), watch: "no-stream" }), "http://127.0.0.1:4100/");
  assert.equal(addressOf(row({ state: "on", port: null })), null);
  for (const state of /** @type {const} */ (["off", "held", "unknown", "unbound"])) {
    assert.equal(addressOf(row({ state })), null, state);
  }
});

void test("addressOf and open: an on row whose port is not an integer from 1 to 65535 gives no address", () => {
  const bad = ["80@evil.example", "4100", 0, 65536, 4100.5, NaN];
  for (const port of bad) {
    const r = row({ state: "on", port: /** @type {number} */ (/** @type {unknown} */ (port)) });
    assert.equal(addressOf(r), null, String(port));
    assert.equal(actionsOf(r, []).open, false, String(port));
  }
  assert.equal(addressOf(row({ state: "on", port: 4100 })), "http://127.0.0.1:4100/");
});

void test("each section item carries the row, its screen, actions and address", () => {
  const items = rowSections([row({ id: "o" }), { ...on("waiting", "q?"), id: "w" }]).flatMap(
    (s) => s.items,
  );
  assert.deepEqual(
    items.map((i) => [i.row.id, i.screen.state, i.actions.stop, i.address]),
    [
      ["w", "needs-you", true, "http://127.0.0.1:4100/"],
      ["o", "off", false, null],
    ],
  );
});

void test("open is offered on every on state that has a port", () => {
  const cases = {
    "needs-you": on("waiting"),
    working: on("working"),
    idle: on("idle"),
    "on-no-status": row({ state: "on" }),
    "no-stream": { ...on("idle"), watch: /** @type {const} */ ("no-stream") },
  };
  for (const [name, r] of Object.entries(cases)) {
    assert.equal(screenOf(r).state, name);
    assert.equal(actionsOf(r, []).open, true, name);
  }
});

void test("open is not offered on off, held, unknown, unbound, nor on an on row without a port", () => {
  for (const state of /** @type {const} */ (["off", "held", "unknown", "unbound"])) {
    assert.equal(actionsOf(row({ state }), [row({ state })]).open, false, state);
  }
  assert.equal(actionsOf(row({ state: "on", port: null }), []).open, false);
});

void test("each section item carries open", () => {
  const items = rowSections([row({ id: "o", name: "b" }), { ...on("idle"), id: "i" }]).flatMap(
    (s) => s.items,
  );
  assert.deepEqual(
    items.map((i) => [i.row.id, i.actions.open]),
    [
      ["i", true],
      ["o", false],
    ],
  );
});

void test("tabNameOf: same id and port same name, another port or id another name, never starts with _", () => {
  const a = row({ id: "a1", port: 4100 });
  assert.equal(tabNameOf(a), tabNameOf(row({ id: "a1", port: 4100, name: "other" })));
  assert.notEqual(tabNameOf(a), tabNameOf(row({ id: "a1", port: 4101 })));
  assert.notEqual(tabNameOf(a), tabNameOf(row({ id: "b2", port: 4100 })));
  for (const id of ["a1", "_x", "0"]) assert.ok(!tabNameOf(row({ id })).startsWith("_"), id);
});
