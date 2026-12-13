// The stuck row (#130): a project whose status is stuck shows "stuck since HH:MM" and stays an on row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionsOf, screenOf } from "./rows.js";
import { stuckLabel } from "../../core/format.js";

/** @typedef {import("./rows.js").HubViewRow} HubViewRow */

/** @param {Partial<import("../../../../server/core/http/status.js").StatusPayload>} over
 * @returns {HubViewRow} */
function on(over) {
  const status = /** @type {import("../../../../server/core/http/status.js").StatusPayload} */ ({
    name: "alpha",
    path: "/p",
    domain: "webapp",
    port: 4100,
    pid: 1,
    state: "working",
    sessions: 1,
    lastLine: "last",
    at: "t",
    paused: false,
    running: 0,
    ...over,
  });
  return {
    id: "a1",
    install: "/i",
    name: "alpha",
    project: "/p",
    port: 4100,
    domain: null,
    state: "on",
    status,
  };
}

void test("a stuck project's row is stuck with the label of its since, and offers stop and open", () => {
  const r = on({ state: "stuck", since: "2026-12-09T21:05:00Z" });
  assert.deepEqual(screenOf(r), { state: "stuck", label: stuckLabel("2026-12-09T21:05:00Z") });
  assert.deepEqual(actionsOf(r, [r]), { start: false, stop: true, open: true });
});

void test("a working row ignores a since and keeps its label", () => {
  assert.deepEqual(screenOf(on({ since: "2026-12-09T21:05:00Z" })), {
    state: "working",
    label: "working",
  });
});
