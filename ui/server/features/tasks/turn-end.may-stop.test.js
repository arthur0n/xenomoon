// The end-of-turn reminder and op next agree (#231): for every flow step, in a project the hub
// builds and in one built outside it, the reminder is silent exactly where op next says
// May stop: yes. A Done issue is closed: silent. Here, not beside turn-end.js: a core test may not
// import flowNext from this feature (lint-layer-borders.js INNER_BORDERS).
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
import { turnEndNudge } from "../../core/turn-end.js";
import { installFeatures } from "../../start/install-features.js";
import { FLOW_IDS, DONE } from "./flow-machine.js";
import { FLOW_VERSION, flowNext } from "./flow-task.js";

installFeatures();

/** @typedef {import("../../../lib/types.js").Task} Task */

/** Issue 84 at `at`, left from Build; a Done issue is closed. @param {string} at @returns {Task} */
const at = (at) => ({
  id: "t1",
  title: `#84 · ${at}`,
  owner: "agent",
  status: at === DONE ? "done" : "in_progress",
  kind: "flow",
  flow: { issue: "84", at, from: "build", triage: 0, fix: 0, v: FLOW_VERSION },
  created: "",
});

for (const buildOutside of [false, true]) {
  test(`the reminder is silent exactly where op next says May stop: yes (build outside: ${buildOutside})`, () => {
    for (const id of FLOW_IDS) {
      const t = at(id);
      const flow = /** @type {import("../../../lib/types.js").FlowState} */ (t.flow);
      const { mayStop } = flowNext(flow, "84", { buildOutside });
      const nudge = turnEndNudge({
        tasks: [t],
        pendingCards: 0,
        runningAgents: 0,
        ended: "done",
        buildOutside,
      });
      const silent = nudge === null;
      assert.equal(silent, mayStop || id === DONE, `${id}: op next May stop ${mayStop}, silent ${silent}`); // prettier-ignore
    }
  });
}

test("at Waiting for the proof the reminder is silent, hub build and outside build", () => {
  for (const buildOutside of [false, true]) {
    const tasks = [at("waiting-proof")];
    const seen = { pendingCards: 0, runningAgents: 0, ended: /** @type {const} */ ("done") };
    assert.equal(turnEndNudge({ tasks, ...seen, buildOutside }), null, String(buildOutside));
  }
});
