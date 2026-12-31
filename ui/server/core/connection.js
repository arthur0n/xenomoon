// Browser-connection plumbing and lifecycle, split out of session.js (which owns the SDK query and
// message tracking) to keep both under their length caps. A browser connection is NO LONGER the
// session's lifeline: the socket is swappable (Conn), and a disconnect DETACHES rather than aborts,
// so a reconnecting client re-attaches to the same still-running session (registry.js) and its
// sub-agents survive. This module holds the logger/inbox/waitFor primitives plus the
// detach/grace/teardown machinery and the re-attach hooks. It imports no VALUES from session.js
// (only the SessionState type, which is erased), so there is no runtime import cycle.
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { LOG_DIR, PROJECT_DIR } from "./config.js";
import { chatNamed } from "../../lib/own-folder-changes.js";
import { redactImages } from "./user-input.js";
import {
  registerLive,
  dropLive,
  untrackSession,
  nextActivity,
  findByKey,
  liveSessions,
} from "./registry.js";
import { emitRunning } from "./stream.js";
import { onPublishChange, stopPublishesOf } from "./publish-runs.js";
import { createTimeline, withoutOwnerEntries } from "../../lib/chat-timeline.js";
import { features } from "./feature-port.js";
import { readBuildId } from "./app-build.js";
import { handOffLoop } from "./autonomous-holder.js";
import { holdsOpen } from "./session-hold.js";
import { ownerOnly, ownerRulesMsg, saveOnId } from "./owner-rules.js";
import { saveChatOf } from "./chat-store.js";
import { saveRequestsOnId } from "./owner-requests.js";

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/types.js").Reply} Reply */
/** @typedef {import("../../lib/types.js").WaitFor} WaitFor */
/** @typedef {import("../../lib/types.js").RunningAgentWire} RunningChip */
/** @typedef {import("./session.js").SessionState} SessionState */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** @typedef {import("../../lib/types.js").ApplyOutcome} ApplyOutcome */
/** @typedef {import("../../lib/types.js").ReplyResult} ReplyResult */
/** An open card. `apply` (optional) is its tool's own applier: it gets the owner's reply first and
 * says whether it took it; without one, a reply that reaches the card is applied (#132).
 * @typedef {{ type: string, resolve: (value: Reply) => void, msg: OutMsg, apply?: (reply: Reply) => ApplyOutcome }} PendingEntry */
/** @typedef {Map<number, PendingEntry>} Pending */
/** @typedef {ReturnType<typeof createInbox>} Inbox */
/** A swappable browser connection: the live socket (null while detached) plus the queue of
 * outgoing messages buffered while detached, replayed on re-attach. `send` targets this, not a
 * captured `ws`, so a reconnecting client re-binds to the SAME live session.
 * @typedef {{ socket: (import("ws").WebSocket | null), buffer: OutMsg[] }} Conn */
/** A live session, re-bindable across browser connections. Held in the registry (registry.js)
 * keyed by its SDK session id while running; a reconnecting client re-attaches to it instead of
 * cold-resuming from disk, so its in-flight sub-agents survive a disconnect.
 * `key` is a random id set once at creation, never changed (the status `sessionList` entry, #156).
 * @typedef {{
 *   key: string,
 *   id: string | null,
 *   conn: Conn,
 *   inbox: Inbox,
 *   pending: Pending,
 *   abort: AbortController,
 *   session: SessionState,
 *   busy: { value: boolean },
 *   send: (obj: OutMsg) => void,
 *   log: (dir: string, obj: OutMsg) => void,
 *   endLog: () => void,
 *   graceTimer: (ReturnType<typeof setTimeout> | null),
 *   announced: boolean,
 *   done: boolean,
 *   resync: () => void,
 *   lastLine: string,
 *   activity?: string,
 *   runningAgents: number,
 *   activitySeq: number,
 *   chat: import("../../lib/chat-timeline.js").ChatTimeline,
 *   textWait?: import("./turn-end.text-wait.js").TextWait,
 *   ownerRules?: import("../../lib/types.js").OwnerRules,
 *   ownerRequests?: import("./owner-requests.js").OwnerRequest[],
 *   ownerAsks?: import("./owner-requests.js").OwnerRequest[],
 *   ownerTyped?: import("./owner-requests.js").OwnerRequest[],
 *   setupChat?: boolean,
 *   lastTyped?: string,
 *   compactHint?: import("./compact-hint.js").CompactHint,
 *   offPublish?: () => void,
 * }} LiveSession */
/** What the pending writers need: the Map plus the activity stamp they bump (a LiveSession fits).
 * @typedef {{ pending: Pending, activitySeq: number }} PendingHolder */

// While detached, buffer at most this many outgoing messages for replay on re-attach. A session
// that works for a long time with no client (autonomous mode) would otherwise grow the buffer
// unbounded; keep the most recent ones — the client reconciles snapshots on re-attach anyway
// (resync), so dropping the oldest event chatter is harmless.
const MAX_DETACHED_BUFFER = 2000;

// How long a DETACHED + idle session waits for the client to re-attach before teardown. Grace
// policy = "until idle": while a turn / sub-agent is running the session is kept alive with NO
// timer (evaluateGrace); only once it goes idle with no client attached does this short window
// start — so a quick refresh / phone-wake re-attaches, but a truly-abandoned idle session is reaped.
const IDLE_DETACH_GRACE_MS = 75_000;

/** Each connection's "this page only" delivery (createLogger's `deliver`): a board fan-out and a
 * resync snapshot go through it, so neither fans out again (#156). @type {WeakMap<Conn, (obj: OutMsg) => void>} */
const pageDelivery = new WeakMap();

/** The log copy of a `session` message has no `key` (#312): the key lets a tab take its session
 * back after a restart, and an agent can read the log. Any other message is returned as it is.
 * @param {OutMsg} obj @returns {OutMsg} */
function withoutKey(obj) {
  if (obj.type !== "session" || !("key" in obj)) return obj;
  const { key: _key, ...rest } = obj;
  return /** @type {OutMsg} */ (rest);
}

/** Per-connection NDJSON logger + the `send` that mirrors every outgoing message into it. `send`
 * targets `conn.socket` (swappable) and BUFFERS into `conn.buffer` while detached (socket null),
 * so a reconnecting client re-binds to this same session. `chat`: a resumed session's saved chat
 * (the timeline starts from it, before any send) and the save asked for after each message that
 * places an entry (#176, coalesced by chat-store.js scheduleChatSave). @param {Conn} conn
 * @param {{ saved?: import("../../lib/chat-timeline.js").SavedChat | null, onEntries?: () => void }} [chat] */
export function createLogger(conn, { saved = null, onEntries = () => {} } = {}) {
  const sessionTag = new Date().toISOString().replace(/[:.]/g, "-");
  const logFile = path.join(LOG_DIR, `session-${sessionTag}.ndjson`);
  const logStream = createWriteStream(logFile, { flags: "a" });
  // An open failure (log dir missing or unwritable) is an `error` event: unhandled, it would crash
  // the server on the first connection. Warn once and keep the connection: a write or end on the
  // now-destroyed stream reports ERR_STREAM_DESTROYED through its callback, it does not throw.
  let warned = false;
  logStream.on("error", (/** @type {NodeJS.ErrnoException} */ err) => {
    if (warned) return;
    warned = true;
    console.warn(`session log disabled: ${logFile} (${err.code ?? err.message})`);
  });
  /** @param {string} dir @param {OutMsg} obj */
  const log = (dir, obj) => {
    if (ownerOnly(obj)) return; // the owner's switches and rule notices stay off agent-readable logs (#222)
    const kept = withoutOwnerEntries(obj); // and an owner-only chat entry in any message (#176)
    logStream.write(
      JSON.stringify({ ts: new Date().toISOString(), dir, ...redactImages(withoutKey(kept)) }) +
        "\n",
    );
    const m = obj.message;
    const brief =
      obj.type === "event"
        ? `${m?.type ?? ""}${m?.subtype ? "/" + m.subtype : ""}`
        : (obj.type ?? "");
    console.log(`[${sessionTag}] ${dir} ${brief}`);
  };
  // The session's chat timeline: the one place a chat entry gets its time and counter (#176).
  const timeline = createTimeline({ saved });
  /** This page only: give its chat entries their place (and save them), log it, send it on the
   * socket or buffer it while detached. @param {OutMsg} message */
  const deliver = (message) => {
    const obj = timeline.stamp(message);
    if (obj.entries) onEntries();
    log("out", obj);
    const s = conn.socket;
    if (s && s.readyState === s.OPEN) s.send(JSON.stringify(obj));
    else {
      conn.buffer.push(obj);
      if (conn.buffer.length > MAX_DETACHED_BUFFER) conn.buffer.shift();
    }
  };
  pageDelivery.set(conn, deliver);
  /** @param {OutMsg} obj */
  const send = (obj) => {
    deliver(obj);
    if (obj.type === "tasks" || obj.type === "autonomousMode") fanOutBoard(conn, obj);
  };
  console.log(`session log: ${logFile}`);
  return { log, send, end: () => logStream.end(), timeline };
}

/** A board change and the Autonomous Mode state reach every open page of the project (#156): the
 * same `tasks` / `autonomousMode` message goes to every OTHER tracked live session through its own
 * page-only delivery (a detached one buffers it).
 * @param {Conn} from the sending session's connection @param {OutMsg} obj */
function fanOutBoard(from, obj) {
  for (const other of liveSessions()) {
    if (other.conn !== from) pageDelivery.get(other.conn)?.(obj);
  }
}

/** A board change made with no session behind it (the outside landing sweep, #191): the `tasks`
 * message goes to EVERY tracked live session through its own page-only delivery (a detached one
 * buffers it). @param {OutMsg} obj */
export function broadcastBoard(obj) {
  for (const ls of liveSessions()) pageDelivery.get(ls.conn)?.(obj);
}

/** The user side of the session: an async iterable the SDK consumes, fed by
 * the browser's user_input messages. */
export function createInbox() {
  /** @type {SDKUserMessage[]} */
  const queue = [];
  /** @type {(() => void) | null} */
  let wake = null;
  let closed = false;
  // Re-iterable over a PERSISTENT queue: each [Symbol.asyncIterator]() mints a fresh
  // generator, so a 529-retry's second query() gets a live iterator after the SDK called
  // .return() on the first one at teardown. push/close and the `iterable` property are
  // unchanged, so every other consumer (check loop, hermesPush, board turns) is untouched.
  // Only one query() is ever live at a time, so two iterators never race on queue.shift().
  async function* gen() {
    while (!closed) {
      let next;
      while ((next = queue.shift())) yield next;
      if (closed) return;
      await new Promise((resolve) => {
        wake = () => {
          wake = null; // clear before resolving — a later push must never hit a stale resolver
          resolve(undefined);
        };
      });
    }
  }
  const iterable = { [Symbol.asyncIterator]: () => gen() };
  return {
    iterable,
    /** @param {SDKUserMessage} msg */
    push(msg) {
      queue.push(msg);
      wake?.();
    },
    close() {
      closed = true;
      wake?.();
    },
    /** True once closed (the session's teardown): a push after it is never read. */
    get closed() {
      return closed;
    },
  };
}

/** Register an open interaction and stamp the holder's activity (the status endpoint, #60).
 * @param {PendingHolder} target @param {number} id @param {PendingEntry} entry */
export function addPending(target, id, entry) {
  target.pending.set(id, entry);
  target.activitySeq = nextActivity();
}

/** Drop an open interaction; stamps activity only when an entry was actually removed, so a
 * duplicate or stale reply does not read as activity. @param {PendingHolder} target @param {number} id */
export function removePending(target, id) {
  if (target.pending.delete(id)) target.activitySeq = nextActivity();
}

/** This server process's mark, made once at module load: every card message carries it as `boot`,
 * so a browser can tell a card of this run from a card of an earlier run with the same id (#115). */
export const BOOT = randomUUID();

/** The first message a page gets on every connection, a fresh start or a re-attach (#132): the id
 * of the app build this server serves (readBuildId; null when there is no built dist) and this
 * server run's BOOT, so the page can tell that the server now runs other code or another run.
 * @returns {{ type: "hello", buildId: string | null, boot: string }} */
export function helloMessage() {
  return { type: "hello", buildId: readBuildId(), boot: BOOT };
}

/** `after`: the last card id this server run already gave the session (a resumed session's saved
 * cards, ChatTimeline lastCardId), so a new card never takes a saved card's key (#176).
 * @param {(obj: OutMsg) => void} send @param {PendingHolder} target @param {number} [after]
 * @returns {WaitFor} */
export function makeWaitFor(send, target, after = 0) {
  let nextId = after + 1;
  return (type, payload, apply) => {
    const id = nextId++;
    // Keep the exact wire message: a client that re-attaches (or fully reloads) after the card
    // was raised gets it replayed (replayPending), so an open approval survives a disconnect.
    const msg = { type, id, ...payload, boot: BOOT };
    send(msg);
    return new Promise((resolve) => {
      addPending(target, id, apply ? { type, resolve, msg, apply } : { type, resolve, msg });
    });
  };
}

/** How many answered or ended cards one session keeps a receipt for (#132). A repeat of a reply to
 * one of them gets its first result back; past this bound the oldest receipt is dropped. */
export const MAX_RECEIPTS = 100;

/** Why a reply was not applied, as the page shows it (#132). */
export const NOT_APPLIED = {
  restarted: "the server restarted: this card is from an earlier run",
  unknown: "no open card has this id",
  ended: "the screen ended",
  answered: "the card was already answered",
};

/** @typedef {{ boot: unknown, payload: string, ended: boolean, result: ReplyResult }} Receipt */
/** Receipts per holder (its answered and ended cards, oldest first), beside the holder so no
 * session type changes. @type {WeakMap<PendingHolder, Map<number, Receipt>>} */
const receipts = new WeakMap();

/** @param {PendingHolder} holder @param {number} id @param {Receipt} receipt */
function keepReceipt(holder, id, receipt) {
  /** @type {Map<number, Receipt>} */
  const map = receipts.get(holder) ?? new Map();
  receipts.set(holder, map);
  map.set(id, receipt);
  if (map.size > MAX_RECEIPTS) map.delete(/** @type {number} */ (map.keys().next().value));
}

/** @param {number} id @param {string} reason @returns {ReplyResult} */
const notApplied = (id, reason) => ({ id, applied: false, reason });

/** The answer to a reply for a card that is no longer open: its receipt's result (an ended card, or
 * a repeat of the applied reply), "already answered" (another reply), "unknown" (no receipt).
 * @param {number} id @param {Receipt | undefined} receipt @param {string} said @returns {ReplyResult} */
function receiptAnswer(id, receipt, said) {
  if (!receipt) return notApplied(id, NOT_APPLIED.unknown);
  return receipt.ended || receipt.payload === said
    ? receipt.result
    : notApplied(id, NOT_APPLIED.answered);
}

/** The card's tool's verdict on a reply (a throw is a refusal); a card with no applier takes it.
 * @param {PendingEntry} entry @param {Reply} payload @returns {ApplyOutcome} */
function toolOutcome(entry, payload) {
  try {
    return entry.apply ? entry.apply(payload) : { applied: true };
  } catch (err) {
    return { applied: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/** The one way an owner's reply resolves a card (#132). Checks the reply's boot against the card's,
 * lets the card's tool apply it (PendingEntry.apply), then resolves the card once and keeps its
 * receipt. A repeat of an applied reply gets the first result back and resolves nothing; a reply to
 * a card that ended (teardown, endCard) is not applied, "the screen ended". A reply the tool refuses
 * leaves the card open and is not kept, so a corrected answer can still apply. Synchronous.
 * @param {PendingHolder} holder the session's open cards
 * @param {{ id: number, boot: unknown, payload: Reply }} reply the page's reply message
 * @returns {ReplyResult} `{ id, applied: true }` or `{ id, applied: false, reason }` */
export function applyAnswer(holder, { id, boot, payload }) {
  const entry = holder.pending.get(id);
  const receipt = receipts.get(holder)?.get(id);
  const cardBoot = entry ? entry.msg.boot : (receipt?.boot ?? BOOT);
  if (typeof boot !== "string" || boot !== cardBoot) return notApplied(id, NOT_APPLIED.restarted);
  const said = JSON.stringify(payload ?? null);
  if (!entry) return receiptAnswer(id, receipt, said);
  const outcome = toolOutcome(entry, payload);
  if (!outcome.applied) return notApplied(id, outcome.reason ?? "the answer was refused");
  entry.resolve(payload);
  removePending(holder, id);
  /** @type {ReplyResult} */
  const result = { id, applied: true };
  keepReceipt(holder, id, { boot: cardBoot, payload: said, ended: false, result });
  return result;
}

/** End an open card without the owner (teardown): resolve it with `value` and keep the receipt
 * that answers any later reply to it "not applied: the screen ended" (#132).
 * @param {PendingHolder} holder @param {number} id @param {Reply} value */
export function endCard(holder, id, value) {
  const entry = holder.pending.get(id);
  if (!entry) return;
  entry.resolve(value);
  removePending(holder, id);
  const result = notApplied(id, NOT_APPLIED.ended);
  keepReceipt(holder, id, { boot: entry.msg.boot ?? BOOT, payload: "", ended: true, result });
}

/** The session holds open now (session-hold.js), the board read through the tasks feature.
 * @param {LiveSession} ls @returns {boolean} */
const heldNow = (ls) => holdsOpen(ls, features().tasks.readTasksChecked());

/** `held(ls)` inside the grace timer, which catches nothing: a check that throws counts as held
 * (unreadable = held, #192), so it can never end the server. @param {(ls: LiveSession) => boolean} held
 * @param {LiveSession} ls */
function heldSafely(held, ls) {
  try {
    return held(ls);
  } catch {
    return true;
  }
}

/** Decide a detached session's fate. Attached OR actively working → keep alive (cancel any pending
 * teardown). Detached AND idle → arm the short idle-grace; when it ends, a session that still holds
 * open (`held`: agents, input, a card, a text wait, its board question, an unreadable board; #192)
 * waits another grace, else teardown fires. Idempotent; called on detach, on every turn boundary
 * (busy flips), and on re-attach. @param {LiveSession} ls @param {(ls: LiveSession) => boolean} [held] */
export function evaluateGrace(ls, held = heldNow) {
  if (ls.conn.socket || ls.busy.value) {
    if (ls.graceTimer) {
      clearTimeout(ls.graceTimer);
      ls.graceTimer = null;
    }
    return;
  }
  ls.graceTimer ??= setTimeout(() => {
    ls.graceTimer = null;
    if (!ls.done && heldSafely(held, ls)) evaluateGrace(ls, held);
    else teardown(ls);
  }, IDLE_DETACH_GRACE_MS);
}

/** End a session for good (idle grace expired, or the stream terminated). Settle every pending
 * interaction so canUseTool / the form handler return — an unresolved promise leaves an orphaned
 * process whose transcript ends mid-tool_use (which 400s any later resume). Then stop the check
 * loop, drop the session as a Pulse delivery target, abort the CLI (this is what finally kills the
 * sub-agents), close the log, and drop it from the registry so a reconnect falls back to
 * disk-resume. Idempotent via the `done` flag — it runs from both the grace timer and runSession's
 * terminal `finally`. @param {LiveSession} ls */
export function teardown(ls) {
  if (ls.done) return;
  ls.done = true;
  if (ls.graceTimer) {
    clearTimeout(ls.graceTimer);
    ls.graceTimer = null;
  }
  // The stream ended with a page still attached: it is told and closed. stopSession and the idle
  // grace come here with no socket, so a page is told once.
  const ws = ls.conn.socket;
  ls.conn.socket = null;
  if (ws) closeForGood(ws, "gone");
  handOffLoop(ls); // a holder's end passes the project's one check loop on (autonomous-holder.js)
  // Pulse is a process singleton; only a DEAD session stops being a delivery target — a merely
  // detached one keeps receiving beats (its inbox is alive and the turn output buffers for replay).
  if (ls.session.pulseId != null) features().pulse.unregisterSession(ls.session.pulseId);
  ls.inbox.close();
  for (const [id, { type }] of ls.pending) {
    endCard(ls, id, type === "permission" ? { allow: false } : { cancelled: true });
  }
  saveChatOf(ls); // the session's last coalesced save, at once (#176)
  untrackSession(ls);
  ls.offPublish?.();
  stopPublishesOf(ls.id); // a publish this chat started ends with it (#345)
  ls.abort.abort();
  ls.endLog();
  console.log(`[${ls.id ?? "pre-id"}] teardown — session ended`);
  if (ls.id) dropLive(ls.id);
}

/** Why a page's session is over for it (#156): stopped (the stop route), replaced (another socket
 * took the session over), gone (the session ended, or no live session has the page's key).
 * @typedef {"stopped" | "replaced" | "gone"} ClosedReason */

/** Tell a page its session is over for it, then close its socket. The page does not reconnect.
 * @param {import("ws").WebSocket} ws @param {ClosedReason} reason
 * @param {number} [code] @param {string} [text] */
export function closeForGood(ws, reason, code = 1000, text = `session ${reason}`) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: "session_closed", reason }));
  ws.close(code, text);
}

/** End one live session for good (#156): its page gets `session_closed` "stopped" and its socket
 * closes (detached first, so the close is not a detach), then teardown runs. @param {LiveSession} ls */
export function stopSession(ls) {
  const ws = ls.conn.socket;
  ls.conn.socket = null;
  if (ws) closeForGood(ws, "stopped");
  teardown(ls);
}

/** The stop route's call: stop the live session with this key. False when no session has it.
 * @param {string} key @returns {boolean} */
export function stopSessionByKey(key) {
  const ls = findByKey(key);
  if (!ls) return false;
  stopSession(ls);
  return true;
}

/** A browser socket closed. DON'T abort — DETACH: null the socket (so `send` buffers) and let the
 * grace policy decide whether/when to tear down. The autonomous loop and all pending approvals are
 * left intact so the session keeps running. Guarded by socket identity, so a stale `close` from a
 * socket that has already been replaced is a no-op. @param {import("ws").WebSocket} ws @param {LiveSession} ls */
export function onSocketDetach(ws, ls) {
  if (ls.conn.socket !== ws) return;
  ls.conn.socket = null;
  evaluateGrace(ls);
  // One readable trail for the reconnect path: detach → reattach (recovered) vs detach → teardown
  // (reaped). The device test (background a mobile tab mid-subagent) watches for these.
  console.log(`[${ls.id ?? "pre-id"}] detach — kept alive (${ls.busy.value ? "working" : "idle"})`);
}

/** Re-send the open approval cards (ask / form / permission) to a (re)attached client, so a card
 * raised before the disconnect — and lost on a full page reload — reappears. The client de-dupes by
 * id, so an in-page reconnect that still shows the card won't double-render. @param {LiveSession} ls */
export function replayPending(ls) {
  for (const { msg } of ls.pending.values()) ls.send(msg);
}

/** A buffered message as the flush sends it, the chat timeline having been sent just before it: a
 * `history` is dropped (null), since the newer one supersedes it; anything else is sent as it is.
 * Its chat entries carry their counter, so an entry the history holds replaces itself on the page,
 * never doubles (#176). Pure. @param {OutMsg} obj @returns {OutMsg | null} */
export function flushedMessage(obj) {
  return obj.type === "history" ? null : obj;
}

/** Flush messages buffered while detached to the freshly-attached socket, in order, each passed
 * through flushedMessage. A socket that is not OPEN leaves the buffer as it is. @param {LiveSession} ls */
export function flushBuffer(ls) {
  const s = ls.conn.socket;
  if (!s || s.readyState !== s.OPEN) return;
  const buffered = ls.conn.buffer;
  ls.conn.buffer = [];
  for (const obj of buffered) {
    const out = flushedMessage(obj);
    if (out) s.send(JSON.stringify(out));
  }
}

/** Build the three reconnect hooks for a live session: `resync` (re-emit snapshots so a (re)attached
 * client rebuilds its view), `onSessionId` (register in the registry + announce the id once), and
 * `onBusyChange` (drive the detach grace at turn boundaries). Extracted from runSession to keep it
 * under its line cap and to colocate the re-attach machinery.
 * @param {{ ls: LiveSession, send: (obj: OutMsg) => void, session: SessionState, runningByTask: Map<string, RunningChip> }} deps
 * @returns {{ resync: () => void, onSessionId: (id: string) => void, onBusyChange: () => void }} */
export function buildSessionHooks({ ls, send, session, runningByTask }) {
  // Re-emit every authoritative snapshot the client needs to rebuild its view from scratch — used
  // at startup AND when a reconnecting client re-attaches (reattach calls ls.resync). The snapshots
  // are for this page only (its page-only delivery), so the board snapshot does not fan out (#156).
  const resync = () => {
    const page = pageDelivery.get(ls.conn) ?? send;
    page({ type: "policy", value: session.policy });
    page({ type: "tasks", tasks: features().tasks.readTasks() });
    emitRunning(runningByTask, page);
    page({ type: "promotions", items: features().promotions.readPromotions() });
    page({ type: "autonomousMode", payload: features().autonomous.readAutonomous() });
    page(ownerRulesMsg(ls.ownerRules)); // this session's own switches (#222)
    if (ls.compactHint?.visible) page({ type: "compactHint", show: true }); // visible now only (#243)
  };
  ls.resync = resync;
  // A publish's start, part and end re-send this chat's running list (#345).
  ls.offPublish = onPublishChange(() => {
    emitRunning(runningByTask, send);
  });
  // Register in the live-session registry the moment the SDK reveals the session id (mid-stream),
  // so a reconnecting client can re-attach. Idempotent across 529-resumes (same id); re-keys if it
  // ever changes. Announce the id once so a fresh page learns its reconnect key.
  const onSessionId = (/** @type {string} */ id) => {
    if (ls.announced && ls.id === id) return;
    if (ls.id && ls.id !== id) {
      dropLive(ls.id);
      // A resumed chat the SDK names anew keeps its tasks, goal, questions and issues (#327).
      const moved = features().tasks.moveSession(ls.id, id);
      if (moved) broadcastBoard({ type: "tasks", tasks: moved });
    }
    ls.id = id;
    registerLive(id, ls);
    saveOnId(ls); // a switch clicked before the id is kept under this session's id (#222)
    saveRequestsOnId(ls); // and a bug request typed before it (#319)
    chatNamed(PROJECT_DIR, id, ls.setupChat === true); // the setup chat's id, or another chat ends setup (#334)
    saveChatOf(ls); // and the chat placed before it (#176)
    // The page learns its id the first time and again whenever the SDK names the chat anew (#327):
    // its Tasks list filters by this id.
    ls.announced = true;
    send({ type: "session", id, key: ls.key });
  };
  // Re-evaluate the detach grace at each turn boundary (busy flips): keep a detached session alive
  // while a sub-agent runs, start the idle window once it goes quiet.
  const onBusyChange = () => {
    evaluateGrace(ls);
  };
  return { resync, onSessionId, onBusyChange };
}
