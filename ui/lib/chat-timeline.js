// A live session's chat timeline (#176): every chat entry gets its place once, at the one send point
// (ui/server/core/connection.js createLogger's deliver): the server time `at` (a board card: its
// task's `created`), then the session's counter `seq`. The page orders its chat by the same rule
// (entryOrder) and adds an entry only through ui/app/src/core/chat-entries.js addEntry. The timeline
// keeps the last TIMELINE_SIZE entries plus every older open card (keptWindow); an entry with a key (the owner's turn, a card, a board
// question, the Plan) keeps its place when a later message carries it again (a replayed card, the
// next board snapshot, a resync). A `history` sends the kept entries as they are, so a reload shows
// the same chat as live; every banner's text is written here, once. Pure: the clock is passed in,
// no I/O.
import { CHAT_WINDOW, chatItem } from "./chat-items.js";
import { opensBoardCard } from "./board-card.js";
import { agentLabel } from "./agent-label.js";

/** @typedef {import("./types.js").ChatEntry} ChatEntry */
/** @typedef {import("./types.js").HistoryItem} HistoryItem */
/** @typedef {import("./types.js").Task} Task */
/** A message on its way out (the server's OutMsg shape). @typedef {{ type?: string, [key: string]: unknown }} Outgoing */
/** A chat entry before its place. `key`: an entry that keeps its place when carried again; `at`: a
 * given time (a board card); `known`: only updates an entry the timeline holds, never makes one.
 * @typedef {Omit<ChatEntry, "at" | "seq"> & { key?: string, at?: number, known?: true }} Draft */

/** How many entries a session keeps: the chat window. */
export const TIMELINE_SIZE = CHAT_WINDOW;

/** The one chat order (#176): server time, then the session's counter.
 * @param {Pick<ChatEntry, "at" | "seq">} a @param {Pick<ChatEntry, "at" | "seq">} b @returns {number} */
export const entryOrder = (a, b) => a.at - b.at || a.seq - b.seq;

/** @param {unknown} v @returns {string} */
const str = (v) => (typeof v === "string" ? v : "");

/** The keys an entry keeps its place by: one function per kind, used when a message makes the
 * entry and when a saved entry comes back (createTimeline `saved`). */
const cardKey = (/** @type {string} */ boot, /** @type {number} */ id) => `card:${boot}#${id}`;
const userKey = (/** @type {string} */ cid) => `u:${cid}`;
const boardKey = (/** @type {string} */ taskId) => `board:${taskId}`;
const PLAN_KEY = "plan";

/** The key of a kept entry, or undefined for an entry that has none (a banner, main's text).
 * @param {ChatEntry} e @returns {string | undefined} */
function keyOf(e) {
  if (e.kind === "user" && e.cid) return userKey(e.cid);
  if (e.kind === "card" && typeof e.id === "number") return cardKey(e.boot ?? "", e.id);
  if (e.kind === "board" && e.taskId) return boardKey(e.taskId);
  return e.kind === "plan" ? PLAN_KEY : undefined;
}

/** The note a saved card that was still open shows on a resume: a card open when the server
 * stopped cannot be answered (its tool call ended with the server). */
export const ENDED_CARD_NOTE = "Ended unanswered: the server restarted while this card was open.";

/** The note of a card answered by a reply that carried none: every answered card is settled, so
 * only a truly open card is kept beyond the window (keptWindow). */
export const ANSWERED_CARD_NOTE = "Answered.";

/** A card message's entry: its place is kept by the card's boot and id (a replay keeps it).
 * @param {Outgoing} o @returns {Draft[]} */
function cardDrafts(o) {
  if (typeof o.id !== "number") return [];
  const boot = str(o.boot);
  return [{ key: cardKey(boot, o.id), kind: "card", id: o.id, boot }];
}

/** The banner of a worker that settled: its name (the server's running chip label, the event's
 * `agent`), its status and the start of its summary. @param {Outgoing} o
 * @param {import("./types.js").SdkEvent} m @returns {string} */
export function workerEndText(o, m) {
  const tail = m.summary ? ` — ${m.summary.slice(0, 160)}` : "";
  return `${agentLabel(str(o.agent) || "agent")} ${m.status ?? "done"}${tail}`;
}

/** The banner of a tool a backgrounded agent could not use (it has no approver). The full target
 * is kept; the page shortens its paths when it draws it (`paths`). @param {Outgoing} o @returns {string} */
export function deniedText(o) {
  // "background" is the server's fallback when the denied worker ran detached and couldn't be
  // attributed — a label, not an agent name.
  const who = o.agent === "background" ? "A background agent" : agentLabel(str(o.agent) || "agent");
  const target = o.target ? ` on \`${str(o.target)}\`` : "";
  return `${who} couldn't use ${str(o.toolName)}${target} — auto-denied: a backgrounded (headless) agent has no approver. Grant the path in \`.xenomoon/write-grants\` and re-dispatch, or run the step foreground.`;
}

/** An `event`'s entries: main's text, a worker's end banner and the Plan card, placed by the first
 * non-empty TodoWrite list. A user message (a typed or a server turn) never makes an entry here:
 * the owner's entry comes from `user_ack` only. @param {Outgoing} o @returns {Draft[]} */
function eventDrafts(o) {
  const m = /** @type {import("./types.js").SdkEvent | undefined} */ (o.message);
  if (!m || typeof m !== "object") return [];
  if (m.type === "system" && m.subtype === "task_notification")
    return [{ kind: "banner", text: workerEndText(o, m) }];
  if (m.type !== "assistant") return [];
  /** @type {Draft[]} */
  const out = [];
  const item = chatItem(/** @type {import("./chat-items.js").ChatSource} */ (m));
  // main's text only: a sub-agent's message names its agent or its parent tool call (the page's rule)
  if (item && !m.subagent_type) out.push({ kind: "agent", who: "main", text: item.text });
  const content = m.message?.content; // a string in some messages
  // the Plan carries the message's last non-empty list, so a reload can draw it (`todos`)
  const todos = (Array.isArray(content) ? content : [])
    .filter((b) => b.type === "tool_use" && b.name === "TodoWrite")
    .flatMap((b) => (Array.isArray(b.input?.todos) && b.input.todos.length ? [b.input.todos] : []))
    .at(-1);
  if (todos) out.push({ key: PLAN_KEY, kind: "plan", todos });
  return out;
}

/** A `tasks` snapshot's entries: a question the chat rule shows open gets its board entry at its
 * task's `created`; a board entry already made keeps its place while its task is on the board
 * (answered, it stays as a settled card). @param {Outgoing} o @returns {Draft[]} */
function boardDrafts(o) {
  const tasks = /** @type {Task[]} */ (Array.isArray(o.tasks) ? o.tasks : []);
  return tasks
    .filter((t) => t.kind === "question")
    .map((t) => {
      const created = Date.parse(t.created);
      return {
        key: boardKey(t.id),
        kind: /** @type {const} */ ("board"),
        taskId: t.id,
        text: t.title,
        ...(Number.isFinite(created) ? { at: created } : {}),
        ...(opensBoardCard(t, tasks) ? {} : { known: /** @type {const} */ (true) }),
      };
    });
}

/** The entries each message kind carries. @type {Record<string, (o: Outgoing) => Draft[]>} */
const DRAFTS = {
  status: (o) => [{ kind: "banner", text: str(o.text), ...(o.ownerRule === true ? { owner: true } : {}) }], // prettier-ignore
  event: eventDrafts,
  permission_denied: (o) => (o.background ? [{ kind: "banner", text: deniedText(o), paths: true }] : []), // prettier-ignore
  user_ack: (o) =>
    typeof o.cid === "string"
      ? [{ key: userKey(o.cid), kind: "user", cid: o.cid, text: str(o.text) }]
      : [],
  ask: cardDrafts,
  form: cardDrafts,
  design: cardDrafts,
  permission: cardDrafts,
  // An applied answer settles its card's entry: the note the reply carried, else ANSWERED_CARD_NOTE.
  reply_result: (o) =>
    o.applied === true
      ? cardDrafts(o).map((d) => ({ ...d, note: str(o.note) || ANSWERED_CARD_NOTE, known: /** @type {const} */ (true) })) // prettier-ignore
      : [],
  tasks: boardDrafts,
};

/** The chat entries a message carries, before their place (none for most messages).
 * @param {Outgoing} obj @returns {Draft[]} */
export function chatEntryOf(obj) {
  const make = typeof obj.type === "string" ? DRAFTS[obj.type] : undefined;
  return make ? make(obj) : [];
}

/** The message without its owner-only entries (#222): what a log may hold. Unchanged when it has none.
 * @template {Outgoing} T @param {T} obj @returns {T} */
export function withoutOwnerEntries(obj) {
  const list = /** @type {ChatEntry[] | undefined} */ (obj.entries);
  if (!Array.isArray(list) || !list.some((e) => e.owner)) return obj;
  const kept = list.filter((e) => !e.owner);
  const { entries: _dropped, ...rest } = obj;
  return /** @type {T} */ (kept.length ? { ...rest, entries: kept } : rest);
}

/**
 * @typedef {object} ChatTimeline
 * @property {<T extends Outgoing>(obj: T) => T & { entries?: ChatEntry[] }} stamp The message with its chat entries placed
 *   (`entries`), or the message itself when it carries none. Only createLogger's deliver calls it.
 * @property {() => ChatEntry[]} entries The kept entries, in chat order: what a `history` sends.
 * @property {(items: HistoryItem[]) => void} seed A cold resume's stored transcript turns (the
 *   owner's and main's text, oldest first) become entries placed now, after every kept entry. On a
 *   timeline that started from a saved chat only main's turns are added: the owner's turns are in
 *   the saved chat already, and a server turn (Pulse, a nudge) is never made the owner's.
 * @property {() => number | null} savedAt The saved chat's last transcript time (ms), or null when
 *   the timeline did not start from a saved chat: transcript turns after it are new to it.
 * @property {() => SavedChat} saved What the chat file keeps: the entries without the owner-only
 *   ones, the counter, and the time up to which the transcript is in the entries (now).
 * @property {(boot: string) => number} lastCardId The highest card id of `boot` among the saved
 *   entries (0 when none): a session resumed in the same server run numbers its new cards after it,
 *   so a new card never takes a saved card's key (connection.js makeWaitFor).
 */

/** A session's saved chat (#176, ui/server/core/chat-store.js): the kept window (keptWindow: the
 * last TIMELINE_SIZE entries plus every older open card), the counter, and the last transcript time in ms (`transcriptAt`).
 * @typedef {{ entries: ChatEntry[], seq: number, transcriptAt: number }} SavedChat */

/** A saved entry as a resumed timeline keeps it: a card that was still open has ended.
 * @param {ChatEntry} e @returns {ChatEntry} */
const resumedEntry = (e) => (e.kind === "card" && !e.note ? { ...e, note: ENDED_CARD_NOTE } : e);

/** The kept window of an ordered entry list: the newest TIMELINE_SIZE entries plus every older one
 * `open` names (an open card or board question is never cut, so it keeps its place for good).
 * @param {ChatEntry[]} list in chat order @param {(e: ChatEntry) => boolean} open
 * @returns {ChatEntry[]} */
export function keptWindow(list, open) {
  const from = list.length - TIMELINE_SIZE;
  return from <= 0 ? list : list.filter((e, i) => i >= from || open(e));
}

/** An entry that is open: a card with no answer note, or a board question (`openBoards` says which
 * board questions the last snapshot still shows open; before any snapshot, all of them).
 * @param {ChatEntry} e @param {Set<string> | null} openBoards @returns {boolean} */
function isOpen(e, openBoards) {
  if (e.kind === "card") return !e.note;
  if (e.kind !== "board") return false;
  return !openBoards || openBoards.has(boardKey(e.taskId ?? ""));
}

/** A session's chat timeline; `saved` (a resume) gives its first entries and its counter, before any
 * message is stamped. @param {{ now?: () => number, saved?: SavedChat | null }} [opts]
 * @returns {ChatTimeline} */
export function createTimeline({ now = () => Date.now(), saved = null } = {}) {
  const kept = (saved?.entries ?? []).filter((e) => !e.owner).map(resumedEntry);
  // the counter continues: a new entry never reuses a saved one's
  let seq = Math.max(saved?.seq ?? 0, ...kept.map((e) => e.seq));
  /** @type {Map<string, ChatEntry>} */
  const byKey = new Map();
  for (const e of kept) {
    const key = keyOf(e);
    if (key) byKey.set(key, e);
  }
  /** The board questions the last `tasks` snapshot shows open; null before the first one.
   * @type {Set<string> | null} */
  let openBoards = null;
  const cut = (/** @type {ChatEntry[]} */ l) => keptWindow(l, (e) => isOpen(e, openBoards));
  /** @type {ChatEntry[]} */
  let list = cut(kept.sort(entryOrder));
  /** @param {Draft} draft @returns {ChatEntry | null} */
  const place = ({ key, known, at, ...fields }) => {
    const old = key ? byKey.get(key) : undefined;
    if (!old && known) return null;
    /** @type {ChatEntry} */
    const entry = old
      ? { ...old, ...fields, at: old.at, seq: old.seq }
      : { ...fields, at: at ?? now(), seq: ++seq };
    if (key) byKey.set(key, entry);
    list = cut([...list.filter((e) => e.seq !== entry.seq), entry].sort(entryOrder));
    return entry;
  };
  return {
    stamp(obj) {
      const drafts = chatEntryOf(obj);
      if (obj.type === "tasks")
        openBoards = new Set(drafts.flatMap((d) => (d.key && !d.known ? [d.key] : [])));
      const entries = drafts.flatMap((d) => place(d) ?? []);
      return entries.length ? { ...obj, entries } : obj;
    },
    entries: () => [...list],
    seed(items) {
      for (const it of items.slice(-TIMELINE_SIZE)) {
        if (saved && it.role === "user") continue;
        place(it.role === "user" ? { kind: "user", text: it.text } : { kind: "agent", who: "main", text: it.text }); // prettier-ignore
      }
    },
    savedAt: () => saved?.transcriptAt ?? null,
    saved: () => ({ entries: list.filter((e) => !e.owner), seq, transcriptAt: now() }),
    lastCardId: (boot) =>
      Math.max(0, ...kept.flatMap((e) => (e.kind === "card" && e.boot === boot && typeof e.id === "number" ? [e.id] : []))), // prettier-ignore
  };
}
