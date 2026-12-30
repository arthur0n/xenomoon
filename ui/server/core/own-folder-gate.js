// The edit of a file of the repo's own folder with no issue (#334), in the session's permission
// layer: a file the owner's order in this chat opened is written with no card, by any agent of the
// chat, the main session too; in the setup chat each change of such a file asks the owner's yes
// on one card that shows the change, also for a helper and when the chat allows all edits, and a
// yes lists the change. Everything else goes on as before. The rule is ui/lib/own-folder-changes.js.
import { listSetupChange, openByOrder, setupEditAsks } from "../../lib/own-folder-changes.js";
import { ONCE_BUTTONS, ownerWords, withOwnerWords } from "../../lib/permission-buttons.js";
import { EDIT_TOOLS } from "../../lib/project-paths.js";

/** @typedef {import("../../lib/types.js").WaitFor} WaitFor */

/** The edit's file path, or undefined. @param {unknown} input */
const fileOf = (input) => {
  const i = /** @type {{ file_path?: unknown, notebook_path?: unknown } | null} */ (input);
  return i && typeof i === "object" ? (i.file_path ?? i.notebook_path) : undefined;
};

/** The card's reason in the setup chat. */
export const SETUP_EDIT_REASON =
  "Setup changes this file in the repo's own folder, with no issue.\n" +
  "Yes writes it, and the next real issue takes it along. No leaves the file as it is.";

/**
 * The decision for an edit of a file of the own folder with no issue, or null when this rule
 * says nothing. `session`: the chat's SDK id.
 * @param {{ projectDir: string, session: string | null | undefined, toolName: string, input: Record<string, unknown>, agent: string, autonomous?: boolean, waitFor: WaitFor, log: (dir: string, obj: import("../../lib/types.js").OutMsg) => void }} d
 * @returns {Promise<{ behavior: "allow", updatedInput: Record<string, unknown> } | { behavior: "deny", message: string } | null>}
 */
export async function ownFolderGate(d) {
  if (!EDIT_TOOLS.has(d.toolName)) return null;
  const filePath = fileOf(d.input);
  const at = { projectDir: d.projectDir, session: d.session, filePath };
  if (openByOrder(at)) {
    d.log("auto", { type: "permission", toolName: d.toolName, policy: "owner-order" });
    return { behavior: "allow", updatedInput: d.input };
  }
  if (!setupEditAsks(at)) return null;
  const no = await askSetupYes(d);
  if (no) return { behavior: "deny", message: no };
  if (!listSetupChange(d.projectDir, filePath))
    return { behavior: "deny", message: "The owner said yes, but the change could not be listed (another process holds the list of the repo's own folder changes): nothing was written. Try again." }; // prettier-ignore
  return { behavior: "allow", updatedInput: d.input };
}

/** The setup chat's one card for a change in the repo's own folder (an edit, or a library write):
 * null on the owner's yes, else the refusal. An autonomous run cannot answer it: refused.
 * @param {{ toolName: string, input: Record<string, unknown>, agent: string, autonomous?: boolean, waitFor: WaitFor }} d
 * @returns {Promise<string | null>} */
export async function askSetupYes(d) {
  if (d.autonomous)
    return `${SETUP_EDIT_REASON} (An autonomous run cannot answer this, so it is refused.)`;
  const card = { toolName: d.toolName, input: d.input, agent: d.agent, reason: SETUP_EDIT_REASON, buttons: ONCE_BUTTONS }; // prettier-ignore
  const reply = await d.waitFor("permission", card);
  const words = ownerWords(reply);
  return !reply.allow || words ? withOwnerWords("The owner said no to this change.", words) : null;
}
