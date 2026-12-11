// What the promotions feature offers core (#154): references only, every function stays in its module.
import { readPromotions, decide } from "./promotions-store.js";
import { runApproved } from "./promote-run.lesson.js";

/** @type {import("../../core/feature-port.js").PromotionsFeature} */
export const promotionsFeature = { readPromotions, decide, runApproved };
