// The board's side of a chat's life (#327): a resumed chat named anew, the server start, a deleted
// chat. The list rules are in tasks-store.reach.js; this reads and writes the board.
import { chatIds } from "../../core/chat-folder.js";
import { readTasks, writeTasks } from "./tasks-store.js";
import { dropChatTasks, forgetSessions, moveSessionMarks } from "./tasks-store.reach.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** Write `res.list` when it changed; the new list, or null when nothing changed.
 * @param {{ list: Task[], changed: boolean }} res @returns {Task[] | null} */
function writeChanged(res) {
  if (!res.changed) return null;
  writeTasks(res.list);
  return res.list;
}

/** The SDK named a resumed chat with a new id (#327, connection.js onSessionId): its tasks, goal,
 * questions and issues move from `from` to `to`. @param {string} from @param {string} to
 * @returns {Task[] | null} the new board, or null when nothing moved */
export const moveSession = (from, to) => writeChanged(moveSessionMarks(readTasks(), from, to));

/** The server start (#327): a mark of a session `known` does not know (no chat on disk: a key from
 * before #327, or a chat deleted outside the hub) is dropped, so its tasks and goal are shared.
 * `known` null (#339: no chat folder found, or one cannot be read): no mark is dropped, one log line.
 * @param {((id: string) => boolean) | null} known @returns {Task[] | null} */
export function forgetUnknownSessions(known) {
  if (!known) {
    console.log("sessions: no chat folder found or one cannot be read: no session mark removed");
    return null;
  }
  return writeChanged(forgetSessions(readTasks(), (s) => !known(s)));
}

/** The server start's clean-up (#339): one read of the chat folders, then `forget` with the chats
 * found, or with null when no folder was found or one cannot be read (nothing removed).
 * @param {() => Set<string> | null} [read] @param {typeof forgetUnknownSessions} [forget]
 * @returns {Task[] | null} */
export function forgetGoneChats(read = () => chatIds(), forget = forgetUnknownSessions) {
  const chats = read();
  return forget(chats && ((id) => chats.has(id)));
}

/** Chat `id` was deleted (#327): its tasks and goal go; its issues, cards, the owner's to-dos and
 * the persistent tasks stay, shared (tasks-store.reach.js dropChatTasks).
 * @param {string} id @returns {Task[] | null} */
export const dropChat = (id) => writeChanged(dropChatTasks(readTasks(), id));
