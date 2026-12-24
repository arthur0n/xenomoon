// The disk check of a project's chat folder (chat-store.js), on its own so a caller that must not
// load config.js (the conductor's hooks, ui/server/cli/conductor-hooks.js) shares it.
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { projectChatDir } from "../../lib/project-paths.js";

/** `p`'s own stat (a link is not followed), or null when it does not exist. @param {string} p */
export function lstatOr(p) {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

/** Project `dir`'s chat folder when the disk allows it: no link at `.xenomoon` or the chat folder,
 * and the folder's real path <real project>/.xenomoon/chat; else null. `make` creates the folder
 * first (after the link checks); without it a missing folder throws.
 * @param {string} dir @param {boolean} make @returns {string | null} */
export function ownChatFolder(dir, make) {
  const folder = path.resolve(projectChatDir(dir));
  if ([path.dirname(folder), folder].some((p) => lstatOr(p)?.isSymbolicLink())) return null;
  if (make) mkdirSync(folder, { recursive: true });
  if (realpathSync(folder) !== path.join(realpathSync(dir), ".xenomoon", "chat")) return null;
  return folder;
}
