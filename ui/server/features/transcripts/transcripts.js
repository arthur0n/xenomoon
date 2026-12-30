// Session listing & replay, read from Claude Code's own .jsonl transcript
// store — so EVERY session in this project is resumable, terminal ones
// included (agent-*.jsonl = sub-agent transcripts, skipped).
import { readFileSync, readdirSync, existsSync, statSync, rmSync } from "node:fs";
import path from "node:path";
import { parseJSON } from "../../../lib/json.js";
import { chatItem, historyItems, isChatMessage } from "../../../lib/chat-items.js";
import { chatFolders, folderList } from "../../core/chat-folder.js";

/** The text the Claude CLI writes as a user message when a turn is stopped: not a chat message. */
const INTERRUPT_NOTICE = "[Request interrupted by user";

/** @typedef {{ size: number, mtimeMs: number, asked: boolean, at: number | null }} SessionSummary */

/** Summaries by file path, read again only when the size or write time changed.
 * @type {Map<string, SessionSummary>} */
const summaries = new Map();

/** The parsed entries of a transcript's text, in file order; a line that does not parse is skipped.
 * @param {string} text @returns {import("../../../lib/types.js").TranscriptEntry[]} */
function parseEntries(text) {
  /** @type {import("../../../lib/types.js").TranscriptEntry[]} */
  const entries = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      entries.push(
        /** @type {import("../../../lib/types.js").TranscriptEntry} */ (parseJSON(line)),
      );
    } catch {
      // not a JSON line: skipped
    }
  }
  return entries;
}

/** Whether the entries hold an owner message with text (`asked`) and the time of the newest chat
 * message (null when none has a time). The list (sessionRows) and the naming (session-names.js)
 * read the time by this one rule.
 * @param {import("../../../lib/types.js").TranscriptEntry[]} entries
 * @returns {{ asked: boolean, at: number | null }} */
export function scanEntries(entries) {
  let asked = false;
  /** @type {number | null} */
  let at = null;
  for (const e of entries) {
    const item = chatItem(e); // a listed session needs text; the time counts an image-only message too
    if (item?.role === "user") asked = true;
    if (!isChatMessage(e) || item?.text.startsWith(INTERRUPT_NOTICE)) continue;
    const t = typeof e.timestamp === "string" ? Date.parse(e.timestamp) : NaN;
    if (!Number.isNaN(t) && (at === null || t > at)) at = t;
  }
  return { asked, at };
}

/** The summary of one transcript file, or null when it cannot be stat'ed or read.
 * @param {string} file @returns {SessionSummary | null} */
function sessionSummary(file) {
  try {
    const { size, mtimeMs } = statSync(file);
    const known = summaries.get(file);
    if (known?.size === size && known.mtimeMs === mtimeMs) return known;
    const summary = { size, mtimeMs, ...scanEntries(parseEntries(readFileSync(file, "utf8"))) };
    summaries.set(file, summary);
    return summary;
  } catch {
    summaries.delete(file);
    return null;
  }
}

/** @param {number} ms @returns {string} local time as YYYY-MM-DDTHH:MM */
function formatWhen(ms) {
  const d = new Date(ms);
  /** @param {number} n */
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The 15 newest sessions with an owner message, newest first, with the time of each (ms). The
 * time of a row is its newest chat message, not the file time: the Claude CLI writes extra lines
 * (cost state, last prompt) on every start and stop, so the file time moves with no new message.
 * No message time: the file time.
 * Every chat folder is read (#339); an unreadable one gives no rows.
 * @param {string | string[]} [dirs] @returns {Array<{ id: string, at: number }>} */
export function sessionRows(dirs = chatFolders()) {
  /** Each id once: the first folder that has it (the custom one first, #339). @type {Map<string, number>} */
  const rows = new Map();
  for (const dir of folderList(dirs).map((d) => path.resolve(d))) {
    // cache keys are absolute: a relative dir never reuses another folder's entry
    for (const f of listFolder(dir)) {
      if (!f.endsWith(".jsonl") || f.startsWith("agent-")) continue;
      const id = f.replace(/\.jsonl$/, "");
      if (rows.has(id)) continue;
      const s = sessionSummary(path.join(dir, f));
      if (s?.asked) rows.set(id, s.at ?? s.mtimeMs);
    }
  }
  return [...rows]
    .map(([id, at]) => ({ id, at }))
    .sort((a, b) => b.at - a.at)
    .slice(0, 15);
}

/** The file names in `dir`; [] when it is missing or cannot be read (#339: the list never fails).
 * @param {string} dir @returns {string[]} */
function listFolder(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** What the list reads of the session names (#313, session-names.js): the saved names and
 * whether a session is being named now. @typedef {{ saved: () => Record<string, { name: string, at: number }>,
 *   naming: (id: string) => boolean }} NamesView */

/** The 15 newest sessions (sessionRows) as the page lists them. The title is the session's saved
 * name only (#313), "" while it has none; `naming`: a name is being made now. Starts nothing.
 * @param {string | string[]} [dirs] @param {NamesView} [names]
 * @returns {import("../../../lib/types.js").RecentSession[]} */
export function recentSessions(dirs = chatFolders(), names = undefined) {
  const saved = names?.saved() ?? {};
  return sessionRows(dirs).map((r) => ({
    id: r.id,
    title: saved[r.id]?.name ?? "",
    when: formatWhen(r.at),
    naming: names?.naming(r.id) ?? false,
  }));
}

/** Delete a session transcript in each of `dirs` that has it (#339). Returns false if the id is
 * invalid or no folder has the file. The delete route calls it through session-names.js, which
 * also drops the name. @param {string} id @param {string | string[]} [dirs] @returns {boolean} */
export function deleteSession(id, dirs = chatFolders()) {
  if (!/^[\w-]+$/.test(id)) return false;
  let deleted = false;
  for (const dir of folderList(dirs)) {
    const file = path.join(dir, `${id}.jsonl`);
    if (!existsSync(file)) continue;
    rmSync(file);
    deleted = true;
  }
  return deleted;
}

// Chat history (main-loop messages only) for replay when resuming. Tool calls
// and sub-agent chatter are skipped — the activity log is live-only; the chat
// is what gives continuity. With `since` (ms): only the turns written after it (#176).
/** @param {string} id @param {number | null} [since]
 * @returns {import("../../../lib/types.js").HistoryItem[]} */
export function sessionHistory(id, since = null) {
  return historyItems(sessionEntries(id), since); // by time, each message once: a compact repeats old entries
}

/** The parsed entries of session `id`'s transcript, from the first of `dirs` that has it (the
 * custom folder first, #339), in file order; [] when the id is invalid or no folder has the file.
 * A line that does not parse is skipped.
 * @param {string} id @param {string | string[]} [dirs]
 * @returns {import("../../../lib/types.js").TranscriptEntry[]} */
export function sessionEntries(id, dirs = chatFolders()) {
  if (!/^[\w-]+$/.test(id)) return [];
  const file = folderList(dirs)
    .map((dir) => path.join(dir, `${id}.jsonl`))
    .find((f) => existsSync(f));
  return file ? parseEntries(readFileSync(file, "utf8")) : [];
}
