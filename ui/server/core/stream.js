// Best-effort context-meter helper for the session message stream. Split out of
// session.js to keep that file under its length cap.

import { nextActivity } from "./registry.js";
import { features } from "./feature-port.js";
import { PROJECT_DIR } from "./config.js";
import { publishChips } from "./publish-runs.js";

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/types.js").RunningAgentWire} RunningChip */

/** Build a running-strip chip from a `task_started` system message. The server holds these
 * as the authoritative live set; the client reconciles its strip against them.
 * @param {{ task_id?: string, tool_use_id?: string, subagent_type?: string, description?: string }} message
 * @param {Set<string>} bgSpawns tool_use ids spawned run_in_background @returns {RunningChip} */
export function runningChip(message, bgSpawns) {
  const toolUseId = message.tool_use_id ?? "";
  return {
    taskId: message.task_id ?? "",
    toolUseId,
    label: message.subagent_type ?? "",
    desc: message.description ?? "",
    started: Date.now(),
    background: bgSpawns.has(toolUseId),
  };
}

/** Push the authoritative running-agents snapshot to the browser; the client reconciles its
 * strip against it, so a missed task_started/notification self-heals on the next emit. The running
 * publishes of the project (publish-runs.js) are in every chat's list, each with its part (#345).
 * @param {Map<string, RunningChip>} runningByTask @param {(obj: OutMsg) => void} send */
export function emitRunning(runningByTask, send) {
  send({ type: "running", agents: [...runningByTask.values(), ...publishChips()] });
}

/** The running chip label of the worker a `task_notification` settles, or "" for any other message.
 * @param {{ type?: string, subtype?: string, task_id?: string }} message
 * @param {Map<string, RunningChip>} runningByTask @returns {string} */
export function settledWorker(message, runningByTask) {
  if (message.type !== "system" || message.subtype !== "task_notification") return "";
  return message.task_id ? (runningByTask.get(message.task_id)?.label ?? "") : "";
}

/** Read the session's live context-window usage and push it to the UI meter.
 * Best-effort: getContextUsage is a streaming-mode control request and can throw if the
 * turn raced the session teardown — a missing meter update is harmless, so swallow errors
 * rather than killing the message loop.
 * @param {{ getContextUsage?: () => Promise<{ totalTokens: number, maxTokens: number, percentage: number }> }} q
 * `onRead` gets the percentage after the send (the compact hint's fill level, #243). A reading
 * for which `isCurrent()` is false when it comes (a later result started its own) is dropped.
 * @param {(obj: OutMsg) => void} send @param {(percentage: number) => void} [onRead]
 * @param {() => boolean} [isCurrent] */
export async function emitContextUsage(q, send, onRead, isCurrent = () => true) {
  try {
    const u = await q.getContextUsage?.();
    if (!u || !isCurrent()) return;
    send({
      type: "context",
      percentage: u.percentage,
      totalTokens: u.totalTokens,
      maxTokens: u.maxTokens,
    });
    onRead?.(u.percentage);
  } catch {
    // session ended or control request unsupported — skip this meter update
  }
}

// ── API-529 (Overloaded) deterministic retry ───────────────────────────────────
// The SDK runs the engine as a SUBPROCESS with its own short (seconds-scale) backoff.
// A SUSTAINED overload reaches us as a typed stream message — an `api_retry` with
// error:"overloaded", or a `result` flagged api_error_status 529 — NOT as a thrown
// APIError. So detection lives on the stream (isOverloadMessage); the thrown form
// (isOverloadError) is only a backstop for the rarer case where the subprocess itself
// dies. Contract: on a 529, wait 5 min, resume the same session, retry up to MAX, then
// stop — self-stopping on the first clean turn. The SDK's own backoff is seconds, far
// short of the 5-min interval, so the external loop is still required.

/** @typedef {Awaited<ReturnType<typeof import("@anthropic-ai/claude-agent-sdk").query>>} Query */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKMessage} SDKMessage */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** `session`: the session's SDK id when named (#327), so its board work stays its own.
 * @typedef {{ agentByTool: Map<string, string>, bgSpawns: Set<string>, bgBoard: Map<string, string>, runningByTask: Map<string, RunningChip>, send: (obj: OutMsg) => void, session?: () => string | null }} TrackDeps */
/** The inbox as the stream reads it: the push count of turn-end.js countPushes (absent on a bare
 * inbox, read as 0). @typedef {{ push: (m: SDKUserMessage) => void, readonly pushes?: number }} StreamInbox */
/** @typedef {{ send: (obj: OutMsg) => void, trackMessage: (m: SDKMessage, deps: TrackDeps) => void, trackDeps: TrackDeps, busy: { value: boolean }, sid: { value: string | null }, overload: { value: boolean }, onSessionId?: (id: string) => void, onBusyChange?: () => void, onTurnEnd?: (result: SDKMessage) => void, activity: Activity, inbox: StreamInbox }} StreamDeps */
/** The status-endpoint activity fields streamQuery keeps current (a
 * LiveSession satisfies it). `lastMessageAt`: wall-clock ms of the session's last message of any
 * kind, main turn or sub-agent (#130); in memory only, unset until the first message. `activity`:
 * what the session does now, the later of the tool in use and the last text line (activityLine).
 * #168: `answeredPushes`, the inbox push count at the last result (pushes past it are open turns);
 * `retry`, a 529 retry "waiting" for its delay or "held" under the owner's pause.
 * #243 (compact-hint.js): `contextPct`, the chat's fill level read after its last result (unset
 * from the result until the reading); `reportPending`, a sub-agent ended and the result that reads
 * its report has not come yet; `contextRead`, the count of results, so a fill reading that
 * comes after a later result is dropped.
 * @typedef {{ lastLine: string, activity?: string, runningAgents: number, activitySeq: number, lastMessageAt?: number, answeredPushes?: number, retry?: "waiting" | "held", contextPct?: number, reportPending?: boolean, contextRead?: number }} Activity */

/** @param {StreamInbox} inbox @returns {number} */
const pushesOf = (inbox) => inbox.pushes ?? 0;

/** A result's fill reading: sent to the meter and kept as `contextPct` for the compact hint (#243),
 * unless a later result came first (`contextRead` moved on): then it is dropped.
 * @param {{ getContextUsage?: () => Promise<{ totalTokens: number, maxTokens: number, percentage: number }> }} q
 * @param {(obj: OutMsg) => void} send @param {Activity} activity */
function readContextAfterResult(q, send, activity) {
  const gen = (activity.contextRead = (activity.contextRead ?? 0) + 1);
  return emitContextUsage(
    q,
    send,
    (pct) => {
      activity.contextPct = pct;
      nextActivity(); // the compact hint checks the new reading
    },
    () => activity.contextRead === gen,
  );
}

const RETRY_DELAY_MS = 5 * 60 * 1000; // 5 min between API-529 retries
const MAX_529_RETRIES = 3; // cap so a sustained outage can't loop forever

/** True when an SDK stream message reports an API-529 / overload. @param {SDKMessage} m */
export function isOverloadMessage(m) {
  if (m.type === "system" && m.subtype === "api_retry")
    return m.error === "overloaded" || m.error_status === 529;
  if (m.type === "assistant") return m.error === "overloaded";
  if (m.type === "result" && m.subtype === "success")
    return m.is_error && m.api_error_status === 529;
  if (m.type === "result") return /\b529\b|overloaded/i.test(m.errors.join(" "));
  return false;
}

/** Backstop for the rare case the subprocess dies on overload and the SDK throws.
 * @param {unknown} err */
function isOverloadError(err) {
  const e = /** @type {{ status?: unknown, message?: unknown }} */ (err ?? {});
  return e.status === 529 || /\b529\b|overloaded/i.test(String(e.message ?? err));
}

/** Resolve after `ms`, or early when `signal` aborts (a disconnect/Stop cancels the
 * wait). Resolves, never rejects — the caller checks `signal.aborted` to decide to bail.
 * @param {number} ms @param {AbortSignal} signal @returns {Promise<void>} */
function delay(ms, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(undefined);
      return;
    }
    const onAbort = () => {
      clearTimeout(t);
      resolve(undefined);
    };
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(undefined);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** The releases of the 529 retries held under the owner's pause (#168). @type {Set<() => void>} */
const heldRetries = new Set();

/** Release every 529 retry held under the owner's pause: the owner's continue calls it once the
 * pause is gone. A released retry checks the pause again, so one released too early holds again.
 * @returns {number} how many were released */
export function releaseHeldRetries() {
  const all = [...heldRetries];
  heldRetries.clear();
  for (const release of all) release();
  return all.length;
}

/** Resolve on releaseHeldRetries or when `signal` aborts. @param {AbortSignal} signal
 * @returns {Promise<void>} */
function holdUntilReleased(signal) {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(undefined);
      return;
    }
    const done = () => {
      heldRetries.delete(done);
      signal.removeEventListener("abort", done);
      resolve(undefined);
    };
    heldRetries.add(done);
    signal.addEventListener("abort", done, { once: true });
  });
}

/** Wait out a 529 retry's delay ("waiting", one running piece of work), then, while the owner's
 * pause is on, hold it ("held", not running work) until a release (F10, #168).
 * @param {{ wait: typeof delay, signal: AbortSignal, activity: Activity, paused: () => boolean, send: (obj: OutMsg) => void }} deps */
async function retryWhenDue({ wait, signal, activity, paused, send }) {
  activity.retry = "waiting";
  nextActivity();
  await wait(RETRY_DELAY_MS, signal);
  while (!signal.aborted && paused()) {
    if (activity.retry !== "held")
      send({ type: "status", text: "API overloaded (529) — retry held: the project is paused" });
    activity.retry = "held";
    nextActivity();
    await holdUntilReleased(signal);
  }
  delete activity.retry;
  nextActivity();
}

/** A synthetic user turn nudging the resumed model after a 529 — a bare resume with an
 * empty queue would just idle. Same shape as a real user turn / answerTurn.
 * @param {number} attempt @param {number} max @returns {SDKUserMessage} */
function retryTurn(attempt, max) {
  return {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        {
          type: "text",
          text:
            `[System] The previous turn failed with API 529 (Overloaded). Auto-resumed ` +
            `(retry ${attempt}/${max}). Continue exactly where you left off; re-issue any ` +
            `tool call that didn't complete.`,
        },
      ],
    },
  };
}

/** The last non-empty line (trimmed) across an assistant message's `text` content items, cut to
 * `max` characters; null when the message has no text item (the caller then keeps its old line).
 * Shape: SDKAssistantMessage.message is a BetaMessage whose `content` is BetaContentBlock[].
 * @param {SDKMessage} message @param {number} [max] @returns {string | null} */
export function lastTextLine(message, max = 200) {
  if (message.type !== "assistant") return null;
  const texts = (message.message?.content ?? []).flatMap((b) =>
    b.type === "text" ? [b.text] : [],
  );
  if (texts.length === 0) return null;
  return lastLineOf(texts, max);
}

/** The last non-empty trimmed line across `texts`, cut to `max` ("" when none).
 * @param {string[]} texts @param {number} max */
function lastLineOf(texts, max) {
  const lines = texts
    .join("\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return cutTo(lines.at(-1) ?? "", max);
}

/** `s` cut to `max` UTF-16 units, minus a high surrogate the cut left without its low half, so
 * the status `activity` and `lastLine` never end on half an emoji.
 * @param {string} s @param {number} max @returns {string} */
function cutTo(s, max) {
  const cut = s.slice(0, Math.max(0, max));
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** @typedef {{ file_path?: string, notebook_path?: string, command?: string }} ToolTargetInput */

/** A tool call's target:its file or notebook path, else its command; undefined when it has none.
 * The one home of the rule for the tracker's denial display and the status activity line.
 * @param {ToolTargetInput | undefined} input
 * @returns {string | undefined} */
export function toolTarget(input) {
  const target = input?.file_path ?? input?.notebook_path ?? input?.command;
  return target ? String(target) : undefined;
}

/** The activity an assistant message ends on: its last block in order, a tool call as
 * `"<Tool> <target>"` or a text item as its last non-empty line, cut to `max`; null when no block
 * gives one (the caller then keeps its old activity).
 * @param {SDKMessage} message @param {number} [max] @returns {string | null} */
export function activityLine(message, max = 200) {
  if (message.type !== "assistant") return null;
  for (const b of [...(message.message?.content ?? [])].reverse()) {
    if (b.type === "tool_use") {
      const target = toolTarget(/** @type {ToolTargetInput | undefined} */ (b.input));
      return cutTo(target ? `${b.name} ${target}` : b.name, max);
    }
    if (b.type === "text") {
      const line = lastLineOf([b.text], max);
      if (line) return line;
    }
  }
  return null;
}

/** Stream one query's messages to the browser: capture the live session id (for resume),
 * flag a sustained overload (so runWithRetry can act on it), keep the autonomous turn-busy
 * flag in sync, and refresh the context meter at each turn end. @param {Query} q
 * @param {StreamDeps} deps */
async function streamQuery(
  q,
  {
    send,
    trackMessage,
    trackDeps,
    busy,
    sid,
    overload,
    onSessionId,
    onBusyChange,
    onTurnEnd,
    activity,
    inbox,
  },
) {
  for await (const message of q) {
    activity.lastMessageAt = Date.now(); // any message resets the stuck clock (#130)
    const sessionId = /** @type {{ session_id?: string }} */ (message).session_id;
    if (sessionId) {
      sid.value = sessionId; // live id so a 529 retry can resume this session
      onSessionId?.(sessionId); // register in the live-session registry so a client can re-attach
    }
    if (isOverloadMessage(message)) overload.value = true; // sustained 529 surfaces here, not a throw
    // A settled worker's name, read before trackMessage drops its chip: its chat banner names it (#176).
    const agent = settledWorker(message, trackDeps.runningByTask);
    trackMessage(message, trackDeps);
    const running = trackDeps.runningByTask.size;
    if (running !== activity.runningAgents) {
      if (running < activity.runningAgents) activity.reportPending = true; // its report is read at the next result
      activity.runningAgents = running;
      activity.activitySeq = nextActivity();
    }
    send({ type: "event", message, ...(agent ? { agent } : {}) });
    // busy flips drive the detach grace policy (onBusyChange): keep a detached session alive while
    // a turn runs, start the idle window the moment it goes quiet.
    if (message.type === "assistant") {
      // main's text enters the chat timeline as the event is sent (createLogger's deliver, #176)
      const line = lastTextLine(message);
      if (line !== null) activity.lastLine = line;
      const now = activityLine(message);
      if (now !== null) activity.activity = now; // the tool in use or the last text, whichever is later
      activity.activitySeq = nextActivity(); // every assistant message is activity, text or not
      busy.value = true;
      onBusyChange?.();
    }
    if (message.type === "result") {
      activity.answeredPushes = pushesOf(inbox); // every turn pushed so far is answered (#168)
      delete activity.contextPct; // the old fill level is stale until the new reading (#243)
      delete activity.reportPending;
      activity.activitySeq = nextActivity();
      busy.value = false;
      onBusyChange?.();
      void readContextAfterResult(q, send, activity);
      onTurnEnd?.(message); // the turn-end nudge decision (turn-end.js, #112)
    }
  }
}

/** Drive the streaming session with deterministic API-529 retry. Builds the query via
 * `makeQuery(resume)`, streams it through the passed `streamQuery`, captures the live
 * session id (sid) for resume, and on a sustained overload waits 5 min then resumes the
 * SAME session — up to MAX_529_RETRIES, self-stopping on the first clean turn. Sets
 * `session.query` each attempt (the interrupt/stop handle). Non-overload errors re-throw
 * to the caller's terminal handling.
 * @param {{
 *   makeQuery: (resume: string | null) => Query,
 *   trackMessage: (m: SDKMessage, deps: TrackDeps) => void,
 *   trackDeps: TrackDeps,
 *   send: (obj: OutMsg) => void,
 *   abort: AbortController,
 *   busy: { value: boolean },
 *   session: { query?: unknown },
 *   inbox: StreamInbox,
 *   resumeId: string | null,
 *   onSessionId?: (id: string) => void,
 *   onBusyChange?: () => void,
 *   onTurnEnd?: (result: SDKMessage) => void,
 *   activity: Activity,
 *   paused?: () => boolean,
 *   wait?: typeof delay,
 * }} deps
 * `paused` (default: the project's pause file) holds a due retry (#168); `wait` is the retry
 * delay (a test passes one that does not sleep). */
export async function runWithRetry({
  makeQuery,
  trackMessage,
  trackDeps,
  send,
  abort,
  busy,
  session,
  inbox,
  resumeId,
  onSessionId,
  onBusyChange,
  onTurnEnd,
  activity,
  paused = () => features().tasks.isPaused(PROJECT_DIR),
  wait = delay,
}) {
  const sid = { value: resumeId };
  let retries = 0;
  for (;;) {
    const overload = { value: false };
    const q = makeQuery(sid.value);
    session.query = q;
    try {
      await streamQuery(q, {
        send,
        trackMessage,
        trackDeps,
        busy,
        sid,
        overload,
        onSessionId,
        onBusyChange,
        onTurnEnd,
        activity,
        inbox,
      });
    } catch (err) {
      if (isOverloadError(err)) overload.value = true;
      else throw err; // genuine terminal error → caller's catch reports it
    }
    if (!overload.value) {
      send({ type: "status", text: retries > 0 ? "resumed after overload" : "session ended" });
      return;
    }
    retries += 1;
    activity.answeredPushes = pushesOf(inbox); // the failed turn is over, also on a throw (#168)
    if (retries > MAX_529_RETRIES || abort.signal.aborted) {
      send({
        type: "status",
        text: `API overloaded (529) — gave up after ${retries - 1} ${retries - 1 === 1 ? "retry" : "retries"}`,
      });
      return;
    }
    send({
      type: "status",
      text: `API overloaded (529) — retry ${retries}/${MAX_529_RETRIES} in 5m…`,
    });
    await retryWhenDue({ wait, signal: abort.signal, activity, paused, send });
    if (abort.signal.aborted) return; // user disconnected/stopped during the wait
    if (!sid.value) {
      send({ type: "status", text: "overload before session id — cannot resume; stopping" });
      return;
    }
    inbox.push(retryTurn(retries, MAX_529_RETRIES)); // give the resumed model a turn to act on
  }
}
