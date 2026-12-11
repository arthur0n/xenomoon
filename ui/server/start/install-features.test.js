// installFeatures — hands the six real feature.js objects to core, unwrapped (#154).
import { test } from "node:test";
import assert from "node:assert/strict";
import { features } from "../core/feature-port.js";
import { installFeatures } from "./install-features.js";
import { tasksFeature } from "../features/tasks/feature.js";
import { promotionsFeature } from "../features/promotions/feature.js";
import { pulseFeature } from "../features/pulse/feature.js";
import { autonomousFeature } from "../features/autonomous/feature.js";
import { skillsFeature } from "../features/skills/feature.js";
import { transcriptsFeature } from "../features/transcripts/feature.js";

installFeatures();
const handed = features();
/** The two constants of the tasks feature; every other member is a function. */
const CONSTANTS = new Set(["tasks.OWNER_STOPS", "tasks.WAITING_ISSUE"]);

test("core gets exactly the six features", () => {
  assert.deepEqual(Object.keys(handed).sort(), [
    "autonomous",
    "promotions",
    "pulse",
    "skills",
    "tasks",
    "transcripts",
  ]);
});

test("every member of every feature is a function, except the two tasks constants", () => {
  for (const [name, feature] of Object.entries(handed)) {
    for (const [member, value] of Object.entries(feature)) {
      if (CONSTANTS.has(`${name}.${member}`)) continue;
      assert.equal(typeof value, "function", `${name}.${member} must be a function`);
    }
  }
});

test("tasks.OWNER_STOPS is a non-empty array of strings and WAITING_ISSUE is waiting-issue", () => {
  const { OWNER_STOPS, WAITING_ISSUE } = handed.tasks;
  assert.ok(Array.isArray(OWNER_STOPS) && OWNER_STOPS.length > 0);
  assert.ok(OWNER_STOPS.every((s) => typeof s === "string"));
  assert.equal(WAITING_ISSUE, "waiting-issue");
});

test("each feature is the very object its feature.js exports", () => {
  assert.equal(handed.tasks, tasksFeature);
  assert.equal(handed.promotions, promotionsFeature);
  assert.equal(handed.pulse, pulseFeature);
  assert.equal(handed.autonomous, autonomousFeature);
  assert.equal(handed.skills, skillsFeature);
  assert.equal(handed.transcripts, transcriptsFeature);
});
