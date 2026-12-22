// Each SDK session's chat timeline, saved so a resume shows the same chat (#176): one file per
// session, <project>/.xenomoon/chat/<id>.json, holding the kept window (ui/lib/chat-timeline.js
// keptWindow), the counter and the last transcript time (SavedChat). A message that places an entry
// asks for a save (scheduleChatSave): saves are coalesced per session over SAVE_DELAY_MS, skipped
// when the content is the one saved last, and flushed at once (saveChatOf) when the SDK names the
// session and when the session ends. The write is atomic (an exclusive temp file, fsync, one rename,
// which replaces a link at the destination instead of following it); the newest KEEP_CHATS files
// stay. Owner-only entries are never written. A file is read or written only for an id matching
// ^[\w-]+$, when neither `.xenomoon`, the chat folder nor the file is a symbolic link and the
// folder's real path is <real project>/.xenomoon/chat. Only this module writes the folder: an
// agent's edit of it is refused (ui/lib/project-paths.js STATE_NAMES "chat/").
import {
  closeSync,
  constants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";
import { projectChatDir } from "../../lib/project-paths.js";
import { PROJECT_DIR } from "./config.js";

/** @typedef {import("../../lib/chat-timeline.js").SavedChat} SavedChat */
/** @typedef {import("../../lib/types.js").ChatEntry} ChatEntry */

/** How many sessions' chats the folder keeps (the newest by write time). */
export const KEEP_CHATS = 50;

/** How long a session's save waits for more entries before it writes (ms). */
export const SAVE_DELAY_MS = 300;

/** The chat file of session `id`, or null when the id is not one (only letters, digits, `_`, `-`)
 * or its path would leave the chat folder. Spelling only: chatPath also checks the disk.
 * @param {unknown} id @param {string} [dir] @returns {string | null} */
export function chatFile(id, dir = PROJECT_DIR) {
  if (typeof id !== "string" || !/^[\w-]+$/.test(id)) return null;
  const folder = path.resolve(projectChatDir(dir));
  const file = path.resolve(folder, `${id}.json`);
  return path.dirname(file) === folder ? file : null;
}

/** `p`'s own stat (a link is not followed), or null when it does not exist. @param {string} p */
function lstatOr(p) {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

/** Session `id`'s chat file when the disk allows it: no link at `.xenomoon`, the chat folder or the
 * file, the file (if any) a plain file, and the folder's real path <real project>/.xenomoon/chat.
 * `make` creates the folder first (after the link checks); without it a missing folder is null.
 * @param {unknown} id @param {string} dir @param {boolean} make @returns {string | null} */
function chatPath(id, dir, make) {
  const file = chatFile(id, dir);
  if (!file) return null;
  const folder = path.dirname(file);
  if ([path.dirname(folder), folder].some((p) => lstatOr(p)?.isSymbolicLink())) return null;
  if (make) mkdirSync(folder, { recursive: true });
  if (realpathSync(folder) !== path.join(realpathSync(dir), ".xenomoon", "chat")) return null;
  const st = lstatOr(file);
  return !st || st.isFile() ? file : null;
}

/** One saved entry, or null when it is not one (no time or counter) or only the owner may see it.
 * @param {unknown} v @returns {ChatEntry | null} */
function entryFrom(v) {
  const e = /** @type {Partial<ChatEntry> | null} */ (v);
  if (!e || typeof e !== "object" || e.owner) return null;
  if (!Number.isFinite(e.at) || !Number.isFinite(e.seq) || typeof e.kind !== "string") return null;
  return /** @type {ChatEntry} */ (e);
}

/** The text of `file`, opened without following a link. @param {string} file @returns {string} */
function readNoFollow(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** Session `id`'s saved chat, or null (a bad id or a linked path: nothing is read; no file; a bad
 * file). The timeline cuts it to its window (createTimeline).
 * @param {unknown} id @param {string} [dir] @returns {SavedChat | null} */
export function readChat(id, dir = PROJECT_DIR) {
  try {
    const file = chatPath(id, dir, false);
    if (!file) return null;
    const raw = /** @type {Partial<SavedChat> | null} */ (parseJSON(readNoFollow(file)));
    if (!raw || !Array.isArray(raw.entries)) return null;
    return {
      entries: /** @type {unknown[]} */ (raw.entries).map(entryFrom).filter((e) => e !== null),
      seq: Number.isFinite(raw.seq) ? Number(raw.seq) : 0,
      transcriptAt: Number.isFinite(raw.transcriptAt) ? Number(raw.transcriptAt) : 0,
    };
  } catch {
    return null;
  }
}

/** Only the newest KEEP_CHATS chat files stay. @param {string} folder */
function prune(folder) {
  const files = readdirSync(folder)
    .filter((f) => f.endsWith(".json"))
    .map((f) => ({ f, mtime: lstatSync(path.join(folder, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  for (const { f } of files.slice(KEEP_CHATS)) unlinkSync(path.join(folder, f));
}

/** Replace `file` with `text`: an exclusive temp file beside it (O_EXCL never follows a link), fsync,
 * then one rename, which replaces whatever is at `file` (a link included) without following it.
 * @param {string} file @param {string} text */
function replaceFile(file, text) {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    const fd = openSync(tmp, "wx", 0o600);
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // the temp may not exist; the write error is the one that counts
    }
    throw err;
  }
}

/** Save session `id`'s chat (its owner-only entries left out). A bad id or a linked path writes
 * nothing. @param {unknown} id @param {SavedChat} chat @param {string} [dir]
 * @returns {boolean} whether the file now holds it */
export function writeChat(id, chat, dir = PROJECT_DIR) {
  try {
    const file = chatPath(id, dir, true);
    if (!file) return false;
    const isNew = !lstatOr(file);
    const entries = chat.entries.filter((e) => !e.owner);
    replaceFile(file, JSON.stringify({ entries, seq: chat.seq, transcriptAt: chat.transcriptAt }) + "\n"); // prettier-ignore
    if (isNew) prune(path.dirname(file));
    return true;
  } catch {
    return false;
  }
}

/** A live session's chat as chat-store sees it (a LiveSession fits; a test double without a
 * timeline saves nothing).
 * @typedef {{ id?: string | null, chat?: import("../../lib/chat-timeline.js").ChatTimeline }} ChatHolder */
/** A timer function pair, injectable for tests.
 * @typedef {{ set: (fn: () => void, ms: number) => unknown, clear: (t: unknown) => void }} SaveTimer */
/** @type {SaveTimer} */
const realTimer = {
  set: (fn, ms) => setTimeout(fn, ms).unref(),
  clear: (t) => {
    clearTimeout(/** @type {ReturnType<typeof setTimeout>} */ (t));
  },
};

/** Per holder: its pending save timer and the content it saved last (id + entries + counter).
 * @type {WeakMap<ChatHolder, { timer: unknown, clear: SaveTimer["clear"], last: string }>} */
const saves = new WeakMap();

/** @param {ChatHolder} holder */
function saveState(holder) {
  let s = saves.get(holder);
  if (!s) saves.set(holder, (s = { timer: null, clear: realTimer.clear, last: "" }));
  return s;
}

/** Save a live session's chat under its SDK id now (the flush): a pending save is cancelled, and
 * nothing is written when the content is the one saved last or the session has no id yet.
 * @param {ChatHolder} holder @param {string} [dir] */
export function saveChatOf(holder, dir = PROJECT_DIR) {
  const s = saveState(holder);
  if (s.timer !== null) s.clear(s.timer);
  s.timer = null;
  if (!holder.id || !holder.chat) return;
  const chat = holder.chat.saved();
  const content = JSON.stringify([holder.id, chat.entries, chat.seq]);
  if (content !== s.last && writeChat(holder.id, chat, dir)) s.last = content;
}

/** Save every live session's chat now (the server's shutdown step, project-server.js): a save
 * still waiting on its timer is written before the process exits.
 * @param {Iterable<ChatHolder>} sessions @param {string} [dir] */
export function saveAllChats(sessions, dir = PROJECT_DIR) {
  for (const holder of sessions) saveChatOf(holder, dir);
}

/** Ask for a save of a live session's chat: one save per SAVE_DELAY_MS at most, after the last ask
 * in it (an unref'd timer, so it never holds the process open).
 * @param {ChatHolder} holder @param {{ dir?: string, timer?: SaveTimer, delay?: number }} [opts] */
export function scheduleChatSave(
  holder,
  { dir = PROJECT_DIR, timer = realTimer, delay = SAVE_DELAY_MS } = {},
) {
  const s = saveState(holder);
  if (s.timer !== null) return;
  s.clear = timer.clear;
  s.timer = timer.set(() => {
    s.timer = null;
    saveChatOf(holder, dir);
  }, delay);
}
