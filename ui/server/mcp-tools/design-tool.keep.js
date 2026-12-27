// The design tool's "decisions to keep" part (#76): its input schema and its description text.
// The entries, and the whole-Design size with them rendered in, are checked by checkDesign
// (ui/server/features/tasks/design-record.js); approve stores them on the flow task, and the
// internal ones are written at once (defaultLandKeep).
import { z } from "zod";
import { PROJECT_DIR } from "../core/config.js";
import { landInternal } from "../features/library/land.js";
import { postRecordComments } from "../features/tasks/record-comments.js";

/** Writes an approved Design's internal decisions to keep; returns the result line or null.
 * @typedef {(issue: string, keep: import("../../lib/types.js").DesignKeep[] | undefined) => string | null} LandKeep */

/** The default: into the internal library of the project folder (features/library/land.js); in a
 * project built outside the hub the client ones are then posted as issue comments (#294). @type {LandKeep} */
export const defaultLandKeep = (issue, keep) => {
  const lines = [landInternal(issue, keep, { projectDir: PROJECT_DIR }), postRecordComments(issue)];
  return lines.filter(Boolean).join("\n") || null;
};

/** The input field `keep`: the few decisions that outlive the change. */
export const KEEP_SCHEMA = z
  .array(
    z.object({
      sentence: z.string().describe("The decision, one sentence"),
      why: z.string().describe("Why it stays true after this change, one sentence"),
      audience: z
        .enum(["client", "internal"])
        .describe('"client": the client may see it; "internal": project-internal only'),
      title: z.string().optional().describe("A short name for its record; default the sentence"),
      repo: z
        .string()
        .optional()
        .describe("client, in a project with several repos: the repo whose change it goes with"),
    }),
  )
  .optional()
  .describe('op "design" only: the decisions to keep, usually 0 to 3; leave it out for none');

/** The input field `dropKeep` (#235): the earlier decisions to keep removed on purpose. */
export const DROP_KEEP_SCHEMA = z
  .array(z.string())
  .optional()
  .describe(
    'op "design" only: the titles (or sentences, when untitled) of earlier decisions to keep to remove on purpose',
  );

/** The sentences the tool's description gives the part. */
export const KEEP_DESCRIPTION =
  "keep (optional) lists the few decisions that stay true after this change and should be found " +
  "again: each one sentence plus its why, usually 0 to 3, each marked client or internal. The " +
  "eight lines and the slices stay temporary; only keep outlives the change. " +
  "A re-design keeps the earlier decisions to keep (those of the approved Design, else those of " +
  "the Design approved before a return to Design): each must be in keep again (the same title, " +
  "or the same sentence when it has no title) or named in dropKeep to remove it on purpose; " +
  "keep: [] removes them all. Otherwise the Design is refused before the screen, naming the " +
  "missing ones; an unknown dropKeep name is refused; the approval names the removed ones. ";
