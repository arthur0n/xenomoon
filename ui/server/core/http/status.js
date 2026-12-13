// Per-server status snapshot (#60): one small JSON answer to "what is this install doing right
// now?" — idle / working / waiting on the human — built from the live session registry plus the
// board's blocked flow tasks (#159, read through the task store). The env part
// (name/path/domain/port/pid) is resolved ONCE at module load.
import { PROJECT_DIR, DOMAIN, PORT } from "../config.js";
import { liveSessions } from "../registry.js";
import { hubName } from "./project-state.js";
import { features } from "../feature-port.js";
import { externalRunCount } from "../external-runs.js";
// The name rule lives in project-state.js (one copy for /api/state and /api/status).
export { statusName } from "./project-state.js";

/** @typedef {import("../connection.js").LiveSession} LiveSession */
/** @typedef {import("../connection.js").PendingEntry} PendingEntry */
/** The fields of a LiveSession the status reads (a real LiveSession fits). `lastMessageAt` is the
 * wall-clock ms of the session's last message, kept by stream.js (#130).
 * `textWait.line` is a wait the session wrote only in chat and kept after it was sent back once
 * (turn-end.text-wait.js, #153).
 * `inbox.pushes`, `inbox.settled`, `answeredPushes` and `retry` feed the running count (#168, stream.js Activity).
 * @typedef {Pick<LiveSession, "key" | "id" | "pending" | "busy" | "lastLine" | "activity" | "runningAgents" | "activitySeq" | "textWait"> & { lastMessageAt?: number, inbox?: Pick<LiveSession["inbox"], "push"> & { readonly pushes?: number, readonly settled?: readonly number[] }, answeredPushes?: number, retry?: "waiting" | "held" }} StatusSession */
/** @typedef {{ name: string, path: string, domain: string, port: number, pid: number }} StatusEnv */
/** @typedef {"idle" | "working" | "stuck" | "waiting"} StatusState */
/** One session's own entry: `id` is its SDK session id (null until known), `state` decided for it
 * alone by the merged rules, `activity` absent when it has none, `waiting` the text of its newest
 * card (absent without one).
 * @typedef {{ key: string, id: string | null, state: StatusState, lastLine: string, activity?: string, waiting?: string }} SessionEntry */
/** `since` (ISO time of the stuck session's last message) is present only when state is "stuck".
 * `activity` (the most recently active session's tool in use or last text line, stream.js
 * activityLine) is absent when that session has none. `waitingKey` (present only when state is
 * "waiting") names the card `lastLine` shows, so a reader can tell a new card from the same one again.
 * `sessionList` is always set by statusPayload; optional for a reader of an older server (the hub).
 * `paused` (the owner's pause is on) and `running` (runningCount) are always set (#168); optional
 * for a reader of an older server, which has neither.
 * @typedef {StatusEnv & { state: StatusState, sessions: number, lastLine: string, activity?: string, at: string, since?: string, waitingKey?: string, sessionList?: SessionEntry[], paused?: boolean, running?: number }} StatusPayload */
/** What the status reads beside the sessions: the pause and the live external runs.
 * @typedef {{ paused: boolean, externalRuns: number }} StatusLive */

/** A busy session silent this long is stuck (#130; owner decision: 15 minutes). */
export const STUCK_AFTER_MS = 15 * 60 * 1000;

/** Busy and no message for STUCK_AFTER_MS. @param {StatusSession} s @param {number} now */
const isStuck = (s, now) =>
  s.busy.value && s.lastMessageAt !== undefined && now - s.lastMessageAt >= STUCK_AFTER_MS;

/** @param {unknown} v @returns {string} */
const str = (v) => (typeof v === "string" ? v : "");

/** The human-readable text of a pending card's wire message (`{ type, id, ...payload }`, built in
 * connection.js makeWaitFor). Shapes: ask → `input.questions[].question` (session-permissions.js:42,
 * the SDK AskUserQuestion input); form → `input.title` (form-tool.js:46,69); permission →
 * `reason` when a gate gave one (ui-control.js:446), else `toolName` (session-permissions.js:93,
 * ui-control.js:84). Falls back to the message type.
 * @param {PendingEntry["msg"]} msg @returns {string} */
export function pendingText(msg) {
  const m = /** @type {Record<string, unknown>} */ (msg);
  const input = /** @type {Record<string, unknown>} */ (m.input ?? {});
  const questions = /** @type {unknown[]} */ (
    Array.isArray(input.questions) ? input.questions : []
  );
  const question = str(/** @type {{ question?: unknown } | undefined} */ (questions[0])?.question);
  return question || str(input.title) || str(m.reason) || str(m.toolName) || str(m.type);
}

/** A number per session object, given the first time the status sees it and kept for its life:
 * card ids restart at 1 in every session (connection.js makeWaitFor), so the session is part of a
 * card's identity. Keyed by identity, so it exists from session start (the SDK id comes later).
 * @type {WeakMap<StatusSession, number>} */
const sessionNo = new WeakMap();
let lastSessionNo = 0;

/** @param {StatusSession} s @returns {number} */
function sessionNumber(s) {
  const known = sessionNo.get(s);
  if (known !== undefined) return known;
  sessionNo.set(s, ++lastSessionNo);
  return lastSessionNo;
}

/** `<boot>:<session number>:<card id>` (boot and id from the card's wire message, makeWaitFor).
 * @param {StatusSession} s @param {PendingEntry} card @returns {string} */
function waitingKeyOf(s, card) {
  const m = /** @type {Record<string, unknown>} */ (card.msg);
  return `${String(m.boot)}:${sessionNumber(s)}:${String(m.id)}`;
}

/** Highest activitySeq wins. @param {StatusSession[]} list @returns {StatusSession | undefined} */
function mostRecent(list) {
  return list.reduce(
    (best, s) => (!best || s.activitySeq > best.activitySeq ? s : best),
    /** @type {StatusSession | undefined} */ (undefined),
  );
}

/** "blocked: #12, #15", or "" for no issue. @param {string[]} issues @returns {string} */
const blockedLineOf = (issues) =>
  issues.length ? `blocked: ${issues.map((n) => `#${n}`).join(", ")}` : "";

/** waiting beats stuck beats working beats idle.
 * @param {boolean} waiting @param {boolean} stuck @param {boolean} working @returns {StatusState} */
function stateOf(waiting, stuck, working) {
  if (waiting) return "waiting";
  if (stuck) return "stuck";
  return working ? "working" : "idle";
}

/** An idle session's text wait when it has no card (#153), or "".
 * @param {StatusSession} s @returns {string} */
const textWaitLine = (s) => (!s.busy.value && s.pending.size === 0 ? (s.textWait?.line ?? "") : "");

/** The text wait of the first session that holds one, or "".
 * @param {StatusSession[]} sessions @returns {string} */
const textWaitOf = (sessions) => sessions.map(textWaitLine).find(Boolean) ?? "";

/** Busy turn or a running sub-agent. @param {StatusSession} s @returns {boolean} */
const isWorking = (s) => s.busy.value || s.runningAgents > 0;

/** One session's running work (#168): its turn, open from the inbox push to the result (a pushed
 * turn counts before any reply, F3; a busy turn counts once; a push settled unanswered, such as a
 * dropped continue turn, does not), plus its running sub-agents. A 529 retry waiting for its delay
 * stands for the failed turn; one held under the pause is not running, but pushes since still are.
 * @param {StatusSession} s @returns {number} */
function sessionRunning(s) {
  const answered = s.answeredPushes ?? 0;
  const settled = (s.inbox?.settled ?? []).filter((n) => n > answered).length;
  const open = Math.max(0, (s.inbox?.pushes ?? 0) - answered - settled);
  if (s.retry === "held") return open + s.runningAgents;
  if (s.retry === "waiting") return 1 + s.runningAgents;
  return Math.max(s.busy.value ? 1 : 0, open) + s.runningAgents;
}

/** The project's running work: every session's (sessionRunning) plus the live Kimi and Hermes
 * runs. 0 means nothing runs. @param {StatusSession[]} sessions @param {number} externalRuns
 * @returns {number} */
export const runningCount = (sessions, externalRuns) =>
  sessions.reduce((sum, s) => sum + sessionRunning(s), externalRuns);

/** The running count now, from the live registry and the external-run register. @returns {number} */
export const runningNow = () => runningCount(liveSessions(), externalRunCount());

/** The newest card (Map keeps insertion order). @param {StatusSession | undefined} s */
const newestCard = (s) => [...(s?.pending.values() ?? [])].at(-1);

/** One session's entry, its state by the same rules as the merged one (blocked issues belong to
 * the project, not to a session). @param {StatusSession} s @param {number} now @returns {SessionEntry} */
function sessionEntry(s, now) {
  const card = newestCard(s);
  const waiting = card ? pendingText(card.msg) : "";
  const state = stateOf(!!card || !!textWaitLine(s), isStuck(s, now), isWorking(s));
  return {
    key: s.key,
    id: s.id ?? null,
    state,
    lastLine: s.lastLine,
    ...(s.activity ? { activity: s.activity } : {}),
    ...(waiting ? { waiting } : {}),
  };
}

/** Pure status snapshot. `waiting` (any pending card of any type, an open flow task blocked at
 * Publish: `blocked`, its issues, read off the board by the caller, or an idle session's text
 * wait) beats `stuck` (a busy session
 * silent for STUCK_AFTER_MS; `since` = the oldest such last message) beats `working` (busy turn or
 * a running sub-agent) beats `idle`. A card's text beats "blocked: #N", which beats the text
 * wait's line, as the lastLine. `sessionList` has one entry per session in the order given (the
 * registry's creation order, oldest first).
 * @param {StatusSession[]} sessions @param {number} now @param {StatusEnv} env
 * @param {string[]} [blocked] @param {StatusLive} [live] @returns {StatusPayload} */
export function statusPayload(
  sessions,
  now,
  env,
  blocked = [],
  live = { paused: false, externalRuns: 0 },
) {
  const waiting = sessions.filter((s) => s.pending.size > 0);
  // What waits on the owner without a card: blocked issues first, else a text wait.
  const ownerLine = blockedLineOf(blocked) || textWaitOf(sessions);
  const working = sessions.some(isWorking);
  const stuckAt = sessions.flatMap((s) => (isStuck(s, now) ? [s.lastMessageAt ?? now] : []));
  const state = stateOf(waiting.length > 0 || !!ownerLine, stuckAt.length > 0, working);
  // The newest card of the most recently active waiting session.
  const asker = mostRecent(waiting);
  const card = newestCard(asker);
  const recent = mostRecent(sessions);
  const lastLine = card ? pendingText(card.msg) : ownerLine || (recent?.lastLine ?? "");
  const activity = recent?.activity;
  const { name, path, domain, port, pid } = env;
  return {
    name,
    path,
    domain,
    port,
    pid,
    state,
    sessions: sessions.length,
    lastLine,
    ...(activity ? { activity } : {}),
    at: new Date(now).toISOString(),
    ...(state === "stuck" ? { since: new Date(Math.min(...stuckAt)).toISOString() } : {}),
    ...(asker && card ? { waitingKey: waitingKeyOf(asker, card) } : {}),
    sessionList: sessions.map((s) => sessionEntry(s, now)),
    paused: live.paused,
    running: runningCount(sessions, live.externalRuns),
  };
}

/** @type {StatusEnv} */
const ENV = Object.freeze({
  name: hubName(),
  path: PROJECT_DIR,
  domain: DOMAIN.name,
  port: PORT,
  pid: process.pid,
});

/** The install's static identity, resolved once at module load. @returns {StatusEnv} */
export function statusEnv() {
  return ENV;
}

/** The live snapshot for the route; the board is read through the task store.
 * @param {number} [now] @returns {StatusPayload} */
export function currentStatus(now = Date.now()) {
  return statusPayload(
    liveSessions(),
    now,
    statusEnv(),
    features().tasks.blockedIssues(features().tasks.readTasks()),
    { paused: features().tasks.isPaused(PROJECT_DIR), externalRuns: externalRunCount() },
  );
}
