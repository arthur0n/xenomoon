// Go idle on a hub row (#168): the paused labels, the older version note, and the pause button.
import { test } from "node:test";
import assert from "node:assert/strict";
import { idleOf, pauseActionOf, screenOf } from "./hub-rows.js";

/** @typedef {import("./hub-rows.js").HubViewRow} HubViewRow */

/** An on row whose project status carries `extra`. @param {Record<string, unknown>} extra
 * @param {string} [state] the row's probe state @returns {HubViewRow} */
const rowWith = (extra, state = "on") =>
  /** @type {HubViewRow} */ (
    /** @type {unknown} */ ({
      id: "a1",
      install: "/i",
      name: "alpha",
      project: "/p",
      port: 4100,
      domain: null,
      state,
      status: { path: "/p", state: "working", sessions: 1, lastLine: "x", at: "t", ...extra },
    })
  );

void test("a paused row with work still running is labelled pausing with the count", () => {
  const screen = screenOf(rowWith({ paused: true, running: 2 }));
  assert.equal(screen.label, "pausing: 2 agents still running");
  assert.equal(screen.idleNote, undefined);
});

void test("a paused row with one agent running says 1 agent, singular", () => {
  assert.equal(screenOf(rowWith({ paused: true, running: 1 })).label, "pausing: 1 agent still running"); // prettier-ignore
});

void test("a paused row with nothing running is labelled idle, safe to install", () => {
  assert.equal(screenOf(rowWith({ paused: true, running: 0 })).label, "idle, safe to install");
});

void test("a row that is not paused keeps its own label", () => {
  assert.equal(screenOf(rowWith({ paused: false, running: 1 })).label, "working");
});

void test("an older server's row says go idle is not supported and offers no pause button", () => {
  const row = rowWith({});
  assert.equal(screenOf(row).idleNote, "go idle not supported (older version)");
  assert.equal(pauseActionOf(row), null);
  assert.deepEqual(idleOf(row), { paused: null, running: null, idleSupported: false });
});

void test("the pause button is Go idle when not paused, Continue when paused, none when not on", () => {
  assert.equal(pauseActionOf(rowWith({ paused: false, running: 0 })), "idle");
  assert.equal(pauseActionOf(rowWith({ paused: true, running: 0 })), "continue");
  assert.equal(pauseActionOf(rowWith({ paused: true, running: 0 }, "held")), null);
  assert.deepEqual(idleOf(rowWith({ paused: true }, "off")), {
    paused: null,
    running: null,
    idleSupported: null,
  });
});
