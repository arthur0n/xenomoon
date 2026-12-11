// What the pulse feature offers core (#154): references only, every function stays in its module.
import { armPulse, disarmPulse } from "./pulse-store.js";
import {
  beatNow,
  publish,
  noteHumanActivity,
  registerSession,
  unregisterSession,
} from "./pulse-control.js";

/** @type {import("../../core/feature-port.js").PulseFeature} */
export const pulseFeature = {
  armPulse,
  disarmPulse,
  beatNow,
  publish,
  noteHumanActivity,
  registerSession,
  unregisterSession,
};
