// What the skills feature offers core (#154): references only, every function stays in its module.
import { resolveSessionSkills } from "./skills.js";

/** @type {import("../../core/feature-port.js").SkillsFeature} */
export const skillsFeature = { resolveSessionSkills };
