// Is a chat known (#327)? A chat is named by its SDK session id; it is known while its transcript
// is on disk. A deleted chat, or a name from before #327 (a session key), is not.
import { existsSync } from "node:fs";
import path from "node:path";
import { TRANSCRIPT_DIR } from "./config.js";

/** Is `id` a chat with a transcript in `dir`? A name with a path part is never one.
 * @param {string | null | undefined} id @param {string} [dir] @returns {boolean} */
export function chatKnown(id, dir = TRANSCRIPT_DIR) {
  if (!id || !/^[\w-]+$/.test(id)) return false;
  return existsSync(path.join(dir, `${id}.jsonl`));
}
