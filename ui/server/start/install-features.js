// The one place outside core that hands the features to core (#154): it imports the six
// `feature.js` objects and passes them to `useFeatures` (core/feature-port.js). It starts nothing.
import { useFeatures } from "../core/feature-port.js";
import { tasksFeature } from "../features/tasks/feature.js";
import { promotionsFeature } from "../features/promotions/feature.js";
import { pulseFeature } from "../features/pulse/feature.js";
import { autonomousFeature } from "../features/autonomous/feature.js";
import { skillsFeature } from "../features/skills/feature.js";
import { transcriptsFeature } from "../features/transcripts/feature.js";

/** Hand the six features to core; calling it again hands the same objects over again. */
export function installFeatures() {
  useFeatures({
    tasks: tasksFeature,
    promotions: promotionsFeature,
    pulse: pulseFeature,
    autonomous: autonomousFeature,
    skills: skillsFeature,
    transcripts: transcriptsFeature,
  });
}
