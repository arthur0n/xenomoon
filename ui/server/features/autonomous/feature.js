// What the autonomous feature offers core (#154): references only, every function stays in its module.
import { readAutonomous } from "./autonomous-store.js";
import { makeCheckLoop, handleAutonomousControl } from "./autonomous-control.js";

/** @type {import("../../core/feature-port.js").AutonomousFeature} */
export const autonomousFeature = { readAutonomous, makeCheckLoop, handleAutonomousControl };
