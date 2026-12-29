// Session listing & replay, read from Claude Code's own .jsonl transcript
// store — so EVERY session in this project is resumable, terminal ones
// included (agent-*.jsonl = sub-agent transcripts, skipped).
import { readFileSync, readdirSync, existsSync, statSync, rmSync } from "node:fs";
import path from "node:path";
import { parseJSON } from "../../../lib/json.js";
import { chatItem, historyItems, isChatMessage } from "../../../lib/chat-items.js";
import { TRANSCRIPT_DIR } from "../../core/config.js";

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
 * @param {string} [dir] @returns {Array<{ id: string, at: number }>} */
export function sessionRows(dir = TRANSCRIPT_DIR) {
  dir = path.resolve(dir); // cache keys are absolute: a relative dir never reuses another folder's entry
  if (!existsSync(dir)) return [];
  /** @type {Array<{ id: string, at: number }>} */
  const rows = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".jsonl") || f.startsWith("agent-")) continue;
    const s = sessionSummary(path.join(dir, f));
    if (!s?.asked) continue;
    rows.push({ id: f.replace(/\.jsonl$/, ""), at: s.at ?? s.mtimeMs });
  }
  return rows.sort((a, b) => b.at - a.at).slice(0, 15);
}

/** What the list reads of the session names (#313, session-names.js): the saved names and
 * whether a session is being named now. @typedef {{ saved: () => Record<string, { name: string, at: number }>,
 *   naming: (id: string) => boolean }} NamesView */

/** The 15 newest sessions (sessionRows) as the page lists them. The title is the session's saved
 * name only (#313), "" while it has none; `naming`: a name is being made now. Starts nothing.
 * @param {string} [dir] @param {NamesView} [names]
 * @returns {import("../../../lib/types.js").RecentSession[]} */
export function recentSessions(dir = TRANSCRIPT_DIR, names = undefined) {
  const saved = names?.saved() ?? {};
  return sessionRows(dir).map((r) => ({
    id: r.id,
    title: saved[r.id]?.name ?? "",
    when: formatWhen(r.at),
    naming: names?.naming(r.id) ?? false,
  }));
}

/** Delete a session transcript in `dir`. Returns false if the id is invalid or the file
 * does not exist. The delete route calls it through session-names.js, which also drops the name.
 * @param {string} id @param {string} [dir] @returns {boolean} */
export function deleteSession(id, dir = TRANSCRIPT_DIR) {
  if (!/^[\w-]+$/.test(id)) return false;
  const file = path.join(dir, `${id}.jsonl`);
  if (!existsSync(file)) return false;
  rmSync(file);
  return true;
}

// Chat history (main-loop messages only) for replay when resuming. Tool calls
// and sub-agent chatter are skipped — the activity log is live-only; the chat
// is what gives continuity. With `since` (ms): only the turns written after it (#176).
/** @param {string} id @param {number | null} [since]
 * @returns {import("../../../lib/types.js").HistoryItem[]} */
export function sessionHistory(id, since = null) {
  return historyItems(sessionEntries(id), since); // by time, each message once: a compact repeats old entries
}

/** The parsed entries of session `id`'s transcript in `dir`, in file order; [] when the id is
 * invalid or the file is missing. A line that does not parse is skipped.
 * @param {string} id @param {string} [dir]
 * @returns {import("../../../lib/types.js").TranscriptEntry[]} */
export function sessionEntries(id, dir = TRANSCRIPT_DIR) {
  const file = path.join(dir, `${id}.jsonl`);
  if (!/^[\w-]+$/.test(id) || !existsSync(file)) return [];
  return parseEntries(readFileSync(file, "utf8"));
}
