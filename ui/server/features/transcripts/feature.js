// What the transcripts feature offers core (#154): references only, every function stays in its module.
import { sessionHistory } from "./transcripts.js";

/** @type {import("../../core/feature-port.js").TranscriptsFeature} */
export const transcriptsFeature = { sessionHistory };
