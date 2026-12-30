// The recent-sessions names (#313): each listed session is named by one small Claude call over its
// newest chat messages, never by a message of the chat or by Claude Code's own title. The names are
// kept in `<project>/.xenomoon/session-names.json` ({ [id]: { name, at, tried } }, `at`: the time of
// the newest message the name covers, "" and 0 before any name; `tried`: the newest message time at
// the last attempt, whatever it gave), written only here. A session is named again only when it has
// a message newer than both. Newest first, PARALLEL at once, never one twice, nothing while the
// project is paused; a call stops after DEADLINE_MS and frees its place; a failure keeps the old
// name. Each attempt's end is announced to every open page (`session_names`). Deleting a session
// drops its name in the same action. project-server.js wires it: the routes, the list's view, the idle run.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseJSON } from "../../../lib/json.js";
import { chatFolders, chatIds } from "../../core/chat-folder.js";
import { chatItem, historyItems } from "../../../lib/chat-items.js";
import { TEXT_WAIT_SENTENCE } from "../../core/turn-end.text-wait.js";
import { runFreshAgent } from "../../integrations/fresh-agent/run.js";
import { deleteSession, scanEntries, sessionEntries, sessionRows } from "./transcripts.js";

/** @typedef {import("../../../lib/types.js").TranscriptEntry} TranscriptEntry */
/** @typedef {{ name: string, at: number, tried: number }} SavedName */
/** @typedef {Record<string, SavedName>} SavedNames */
/** The naming call: the text of the messages in, the name (any text) out; null or a throw = no name.
 * @typedef {(text: string, signal: AbortSignal) => Promise<string | null>} Namer */

/** How many sessions are named at once. */
export const PARALLEL = 3;
/** A naming call stops after this long and frees its place. */
export const DEADLINE_MS = 60_000;
/** Each chat message is cut at PER_MESSAGE characters, TOTAL in all (the newest kept); the
 * messages are the last 50 (CHAT_WINDOW, historyItems). */
export const PER_MESSAGE = 1000;
export const TOTAL = 16_000;
/** The idle run: this long after the project's work stopped, unless paused. */
export const IDLE_MS = 5 * 60_000;
/** The longest name kept. */
const NAME_MAX = 100;

/** The hub's own texts with no bracket tag: the text-wait send-back, the compact control and the
 * hub-built proof start (features/tasks/proof-run.js proofStartText). */
const HUB_BARE = [TEXT_WAIT_SENTENCE.slice(0, 32), "/compact", "run Proof for #"];

/** A text the hub sends into a session: it opens with a bracket tag ("[System] …", "[Continue] …",
 * "[pulse · beat 3] …", "[User answered question …]"), or is one of HUB_BARE.
 * @param {string} text */
export const isHubText = (text) => /^\[[A-Za-z]/.test(text) || HUB_BARE.some((p) => text.startsWith(p)); // prettier-ignore

/** The text a name is made from: the last 50 chat messages by time (each once), no hub text, each
 * cut at PER_MESSAGE characters, at most TOTAL in all with the newest kept.
 * @param {TranscriptEntry[]} entries @returns {string} */
export function namingText(entries) {
  const own = entries.filter((e) => {
    const item = chatItem(e);
    return !(item?.role === "user" && isHubText(item.text));
  });
  const lines = historyItems(own).map(
    (i) => `${i.role === "user" ? "Owner" : "Agent"}: ${i.text.slice(0, PER_MESSAGE)}`,
  );
  /** @type {string[]} */
  const kept = [];
  let size = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = /** @type {string} */ (lines[i]);
    if (size + line.length > TOTAL) break;
    kept.unshift(line);
    size += line.length;
  }
  return kept.join("\n\n");
}

/** The name in an answer: its first line with text, without quotes or marks around it, cut at
 * NAME_MAX; "" when there is none. @param {string | null | undefined} answer */
export function cleanName(answer) {
  const line = (answer ?? "").split("\n").find((l) => l.trim()) ?? "";
  return line
    .trim()
    .replace(/^[#*\-\s"'`]+|["'`*\s.]+$/g, "")
    .slice(0, NAME_MAX);
}

/** The saved names; {} when the file is missing or cannot be read. @param {string} file
 * @returns {SavedNames} */
export function readNames(file) {
  try {
    const raw = /** @type {unknown} */ (parseJSON(readFileSync(file, "utf8")));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    /** @type {SavedNames} */
    const out = {};
    for (const [id, v] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
      const e = /** @type {{ name?: unknown, at?: unknown, tried?: unknown } | null} */ (v);
      if (typeof e?.name !== "string" || typeof e.at !== "number") continue;
      out[id] = { name: e.name, at: e.at, tried: typeof e.tried === "number" ? e.tried : e.at };
    }
    return out;
  } catch {
    return {};
  }
}

/** The system prompt of the naming call. */
export const NAMING_PROMPT =
  "You name a work session between an owner and a coding agent, for a list of recent sessions. " +
  "Answer with one short line of at most 8 words that says what was worked on, " +
  "the newest subject when the subject changed. Plain words: no quotes, no full stop, nothing else.";

/** The real naming call: one locked-down Claude run on the owner's plan, model sonnet, no tools,
 * no thinking, nothing saved. @param {string} cwd @returns {Namer} */
export function claudeNamer(cwd) {
  return async (text, signal) => {
    const r = await runFreshAgent({
      prompt: `The session's newest messages:\n\n${text}\n\nThe name:`,
      cwd,
      signal,
      model: "sonnet",
      tools: [],
      systemPrompt: NAMING_PROMPT,
      thinking: { type: "disabled" },
      maxTurns: 1,
    });
    return r.ok ? r.text : null;
  };
}

/** @param {unknown} h */
const clearTimer = (h) => {
  clearTimeout(/** @type {ReturnType<typeof setTimeout>} */ (h));
};

/** The naming call, stopped after `deadlineMs` (its signal aborts): null on a failure or at the
 * deadline, so the place is freed either way.
 * @param {{ name: Namer, text: string, deadlineMs: number,
 *   later: (fn: () => void, ms: number) => unknown, cancel: (h: unknown) => void }} o
 * @returns {Promise<string | null>} */
async function callWithDeadline({ name, text, deadlineMs, later, cancel }) {
  const ac = new AbortController();
  /** @type {unknown} */
  let handle = null;
  /** @type {Promise<null>} */
  const deadline = new Promise((resolve) => {
    handle = later(() => {
      ac.abort();
      resolve(null);
    }, deadlineMs);
  });
  const answer = Promise.resolve()
    .then(() => name(text, ac.signal))
    .catch(() => null);
  const got = await Promise.race([answer, deadline]);
  cancel(handle);
  return got;
}

/** The names of chats still on disk in `dirs`. When no folder is there or one cannot be read
 * (#339), every name is kept: a chat is never taken as deleted on a read that did not work.
 * @param {SavedNames} all @param {string | string[]} dirs @returns {SavedNames} */
function knownNames(all, dirs) {
  const ids = chatIds(dirs);
  if (!ids) return all;
  return Object.fromEntries(Object.entries(all).filter(([k]) => ids.has(k)));
}

/**
 * The session namer of one project. `file`: the names file; `dir`: the chat folder or folders,
 * the project's chat folders (chat-folder.js, asked each time) when not given (#339).
 * `paused`: the project is paused now; then nothing is queued and no queued call starts.
 * @param {{ file: string, dir?: string | string[], name: Namer, broadcast: (msg: { type: "session_names" }) => void,
 *   paused?: () => boolean, deadlineMs?: number, later?: (fn: () => void, ms: number) => unknown,
 *   cancel?: (h: unknown) => void }} deps
 */
export function makeSessionNames(deps) {
  const { file, name, broadcast, deadlineMs = DEADLINE_MS } = deps;
  const dirs = () => deps.dir ?? chatFolders();
  const paused = deps.paused ?? (() => false);
  const later = deps.later ?? setTimeout;
  const cancel = deps.cancel ?? clearTimer;
  /** Waiting, newest first. @type {Array<{ id: string, at: number }>} */
  const queue = [];
  /** @type {Set<string>} */
  const running = new Set();
  /** Every run not finished, for a test to wait on. @type {Set<Promise<void>>} */
  const runs = new Set();

  /** Write the names, without the entries of deleted sessions. @param {SavedNames} all */
  const write = (all) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(knownNames(all, dirs()), null, 2)}\n`);
  };

  /** Record one attempt for `row`: a new name covers its messages; none keeps the old name.
   * @param {{ id: string, at: number }} row @param {string} got */
  const record = (row, got) => {
    const all = readNames(file);
    const old = all[row.id];
    all[row.id] = got
      ? { name: got, at: row.at, tried: row.at }
      : { name: old?.name ?? "", at: old?.at ?? 0, tried: row.at };
    write(all);
  };

  /** @param {string} text */
  const call = (text) => callWithDeadline({ name, text, deadlineMs, later, cancel });

  /** One attempt. The naming text and the newest message time come from the same transcript read,
   * when the call starts (a message that came while the session waited is in both); the queued
   * time is used only when no message has a time. @param {{ id: string, at: number }} row */
  const run = async (row) => {
    try {
      const entries = sessionEntries(row.id, dirs());
      const at = scanEntries(entries).at ?? row.at;
      const text = namingText(entries);
      const got = text ? cleanName(await call(text)) : "";
      record({ id: row.id, at }, got); // a failure keeps the old name; the attempt is kept either way
      broadcast({ type: "session_names" });
    } catch (e) {
      console.warn(`session names: ${row.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const pump = () => {
    if (paused()) queue.length = 0; // asked again at the next start after the pause
    while (running.size < PARALLEL && queue.length) {
      const row = /** @type {{ id: string, at: number }} */ (queue.shift());
      running.add(row.id);
      const p = run(row).finally(() => {
        running.delete(row.id);
        runs.delete(p);
        pump();
      });
      runs.add(p);
    }
  };

  /** Queue every listed session with a message newer than its name and its last attempt; returns
   * how many were added (0 while paused). */
  const start = () => {
    if (paused()) return 0;
    const saved = readNames(file);
    let added = 0;
    for (const row of sessionRows(dirs())) {
      const known = saved[row.id];
      if (known && Math.max(known.at, known.tried) >= row.at) continue;
      if (running.has(row.id) || queue.some((q) => q.id === row.id)) continue;
      queue.push(row);
      added += 1;
    }
    queue.sort((a, b) => b.at - a.at);
    pump();
    return added;
  };

  /** Resolves once nothing runs or waits (tests). */
  const settled = async () => {
    while (runs.size) await Promise.all([...runs]);
  };

  /** @type {import("./transcripts.js").NamesView} */
  const view = {
    saved: () => readNames(file),
    naming: (id) => running.has(id) || queue.some((q) => q.id === id),
  };

  /** The delete route's call: delete session `id`'s transcript and its saved name in the same
   * action. The name goes also when the transcript was already gone (a retry); a names file that
   * cannot be written is logged and never fails the route. The answer is the transcript's delete:
   * false when the id is invalid or the transcript does not exist.
   * @param {string} id @returns {boolean} */
  const deleteWithName = (id) => {
    const deleted = deleteSession(id, dirs());
    try {
      const all = readNames(file);
      if (Object.hasOwn(all, id)) {
        delete all[id];
        write(all);
      }
    } catch (e) {
      console.warn(`session names: ${id}: the name stays: ${e instanceof Error ? e.message : String(e)}`); // prettier-ignore
    }
    return deleted;
  };
  return { start, settled, view, deleteSession: deleteWithName };
}

/** `POST /api/session-names`: starts the naming of the listed sessions that need it and answers
 * at once with how many were added. @param {{ start: () => number }} names
 * @returns {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void} */
export function makeSessionNamesPost(names) {
  return (req, res) => {
    req.resume(); // no body is read
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ started: names.start() }));
  };
}

/**
 * The idle run: IDLE_MS after the project's work stopped (`running` 0 at a status change after
 * work), `start` is called (the namer's start, which itself does nothing while the project is
 * paused). Work meanwhile cancels the wait.
 * @param {{ subscribe: (listener: () => void) => () => void, running: () => number,
 *   start: () => unknown, idleMs?: number,
 *   later?: (fn: () => void, ms: number) => unknown, cancel?: (h: unknown) => void }} deps
 * @returns {{ stop: () => void }}
 */
export function startIdleNaming(deps) {
  const { subscribe, running, start, idleMs = IDLE_MS } = deps;
  const later = deps.later ?? setTimeout;
  const cancel = deps.cancel ?? clearTimer;
  let working = false;
  /** @type {unknown} */
  let timer = null;
  const off = subscribe(() => {
    if (running() > 0) {
      working = true;
      if (timer !== null) cancel(timer);
      timer = null;
      return;
    }
    if (!working) return;
    working = false;
    timer = later(() => {
      timer = null;
      start();
    }, idleMs);
  });
  return {
    stop: () => {
      off();
      if (timer !== null) cancel(timer);
      timer = null;
    },
  };
}
