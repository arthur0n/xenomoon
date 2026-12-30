// Is a chat known (#327)? A chat is named by its SDK session id; it is known while its transcript
// is on disk, in any of the project's chat folders (#339). A deleted chat, or a name from before
// #327 (a session key), is not.
import { existsSync } from "node:fs";
import path from "node:path";
import { chatFolders, folderList } from "./chat-folder.js";

/** Is `id` a chat with a transcript in `dirs` (one folder or a list)? A name with a path part is
 * never one. @param {string | null | undefined} id @param {string | string[]} [dirs]
 * @returns {boolean} */
export function chatKnown(id, dirs = chatFolders()) {
  if (!id || !/^[\w-]+$/.test(id)) return false;
  return folderList(dirs).some((dir) => existsSync(path.join(dir, `${id}.jsonl`)));
}
