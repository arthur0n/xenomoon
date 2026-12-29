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

/** @typedef {{ size: number, mtimeMs: number, title: string | null, at: number | null }} SessionSummary */

/** Summaries by file path, read again only when the size or write time changed.
 * @type {Map<string, SessionSummary>} */
const summaries = new Map();

/** The title (first owner message) and the time of the newest chat message of a transcript.
 * @param {string} text @returns {{ title: string | null, at: number | null }} */
function scanSession(text) {
  /** @type {string | null} */
  let title = null;
  /** @type {number | null} */
  let at = null;
  for (const line of text.split("\n")) {
    if (!line) continue;
    /** @type {import("../../../lib/types.js").TranscriptEntry} */
    let e;
    try {
      e = /** @type {import("../../../lib/types.js").TranscriptEntry} */ (parseJSON(line));
    } catch {
      continue;
    }
    const item = chatItem(e); // the title needs text; the time counts an image-only message too
    if (title === null && item?.role === "user") title = item.text;
    if (!isChatMessage(e) || item?.text.startsWith(INTERRUPT_NOTICE)) continue;
    const t = typeof e.timestamp === "string" ? Date.parse(e.timestamp) : NaN;
    if (!Number.isNaN(t) && (at === null || t > at)) at = t;
  }
  return { title, at };
}

/** The summary of one transcript file, or null when it cannot be stat'ed or read.
 * @param {string} file @returns {SessionSummary | null} */
function sessionSummary(file) {
  try {
    const { size, mtimeMs } = statSync(file);
    const known = summaries.get(file);
    if (known?.size === size && known.mtimeMs === mtimeMs) return known;
    const summary = { size, mtimeMs, ...scanSession(readFileSync(file, "utf8")) };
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

/** The 15 newest titled sessions, newest first. The time of a row is its newest chat message,
 * not the file time: the Claude CLI writes extra lines (cost state, last prompt) on every start
 * and stop, so the file time moves with no new message. No message time: the file time.
 * @param {string} [dir] @returns {import("../../../lib/types.js").RecentSession[]} */
export function recentSessions(dir = TRANSCRIPT_DIR) {
  dir = path.resolve(dir); // cache keys are absolute: a relative dir never reuses another folder's entry
  if (!existsSync(dir)) return [];
  /** @type {Array<{ id: string, title: string, at: number }>} */
  const rows = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".jsonl") || f.startsWith("agent-")) continue;
    const s = sessionSummary(path.join(dir, f));
    if (!s?.title) continue;
    rows.push({ id: f.replace(/\.jsonl$/, ""), title: s.title, at: s.at ?? s.mtimeMs });
  }
  return rows
    .sort((a, b) => b.at - a.at)
    .slice(0, 15)
    .map((r) => ({ id: r.id, title: r.title.slice(0, 80), when: formatWhen(r.at) }));
}

/** Delete a session transcript. Returns false if the id is invalid or the file
 * does not exist.
 * @param {string} id @returns {boolean} */
export function deleteSession(id) {
  if (!/^[\w-]+$/.test(id)) return false;
  const file = path.join(TRANSCRIPT_DIR, `${id}.jsonl`);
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
  const file = path.join(TRANSCRIPT_DIR, `${id}.jsonl`);
  if (!/^[\w-]+$/.test(id) || !existsSync(file)) return [];
  /** @type {import("../../../lib/types.js").TranscriptEntry[]} */
  const entries = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line) continue;
    /** @type {import("../../../lib/types.js").TranscriptEntry} */
    let e;
    try {
      e = /** @type {import("../../../lib/types.js").TranscriptEntry} */ (parseJSON(line));
    } catch {
      continue;
    }
    entries.push(e);
  }
  return historyItems(entries, since); // by time, each message once: a compact repeats old entries
}
