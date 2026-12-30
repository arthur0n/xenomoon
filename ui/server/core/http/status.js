// Per-server status snapshot (#60): one small JSON answer to "what is this install doing right
// now?" — idle / working / waiting on the human — built from the live session registry plus the
// board's blocked flow tasks (#159, read through the task store). The env part
// (name/path/domain/port/pid) is resolved ONCE at module load.
import { PROJECT_DIR, DOMAIN, PORT } from "../config.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { liveSessions } from "../registry.js";
import { hubName } from "./project-state.js";
import { features } from "../feature-port.js";
import { externalRunCount } from "../external-runs.js";
import { askedCard, openPushes } from "../session-hold.js";
import { isAsyncTodo } from "../../../lib/async-todo.js";
import { PASS_TOOL } from "../../../lib/permission-buttons.js";
import { presetFields } from "../../../lib/question-preset.js";
import { issueTitle } from "../../../lib/issue-title.js";
import { flowIssueOf, isOpenFlow } from "../../../lib/flow-key.js";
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
 * card (absent without one), `issues` the open flows the session holds (#271, heldIssues; absent
 * when it holds none, and from an older server), `card` true when `waiting` is a card in its chat (a
 * permission or a form, #327: another session's page shows a line with an Open link; absent else).
 * @typedef {{ key: string, id: string | null, state: StatusState, lastLine: string, activity?: string, waiting?: string, card?: true, issues?: (number | string)[] }} SessionEntry */
/** `since` (ISO time of the stuck session's last message) is present only when state is "stuck".
 * `activity` (the most recently active session's tool in use or last text line, stream.js
 * activityLine) is absent when that session has none. `waitingKey` (present only when state is
 * "waiting") names the card `lastLine` shows, so a reader can tell a new card from the same one again;
 * with no card and no other owner line it is the first open board question's alert key `q:<id>` (#216).
 * `sessionList` is always set by statusPayload; optional for a reader of an older server (the hub).
 * `paused` (the owner's pause is on) and `running` (runningCount) are always set (#168); optional
 * for a reader of an older server, which has neither. `openKey` (#192, rowPick) is the key of the
 * session `lastLine` comes from, where row Open goes; null with no live session, absent from an older server.
 * `alerts` (#216, alertsOf) is always set by statusPayload; absent from an older server, read as empty.
 * `waitingIssue` (#211, beside `waitingKey`) is the issue that card names (cardIssue), absent when it names none.
 * @typedef {StatusEnv & { state: StatusState, sessions: number, lastLine: string, openKey?: string | null, activity?: string, at: string, since?: string, waitingKey?: string, waitingIssue?: number | string, sessionList?: SessionEntry[], paused?: boolean, running?: number, cardOpen?: true, alerts?: StatusAlert[] }} StatusPayload */
/** One thing on the board the owner gets a laptop alert for (#216): `key` is `q:<task id>` for an
 * open unanswered question, `todo:<task id>` for an open ASYNC TODO; `text` is the task's title;
 * `issue` the issue the task names (#211), absent when it names none: a number, or a repo key's
 * text (`"x#12"`, #265). `notice` (#241): a laptop notice with nothing to answer (the proof run's).
 * @typedef {{ key: string, kind: "question" | "todo" | "notice", text: string, issue?: number | string }} StatusAlert */
/** What the status reads beside the sessions: the pause, the live external runs and the board's
 * tasks (a session's own board question, #192; none when absent).
 * @typedef {{ paused: boolean, externalRuns: number, tasks?: Task[] }} StatusLive */
/** @typedef {import("../../../lib/types.js").Task} Task */

/** A busy session silent this long is stuck (#130; owner decision: 15 minutes). */
export const STUCK_AFTER_MS = 15 * 60 * 1000;

/** Busy and no message for STUCK_AFTER_MS. @param {StatusSession} s @param {number} now */
const isStuck = (s, now) =>
  s.busy.value && s.lastMessageAt !== undefined && now - s.lastMessageAt >= STUCK_AFTER_MS;

/** @param {unknown} v @returns {string} */
const str = (v) => (typeof v === "string" ? v : "");

/** What a Design screen that names its issue asks the owner to do (#211), by its `screen`. */
const SCREEN_ASKS = /** @type {Record<string, string>} */ ({
  design: "Approve or change the Design.",
  findings: "Answer the findings on the Design.",
});

/** The issue a chat card names (#211): a form's (form-tool.js), a Design or findings screen's
 * (design-tool.js) or the pass card's (pass-tool.js), all in `input.issue`; 0 for every other card,
 * whose tool input may hold an `issue` of its own. A repo key stays its text (`"x#12"`, #265).
 * @param {PendingEntry["msg"]} msg @returns {number | string} */
export function cardIssue(msg) {
  const m = /** @type {Record<string, unknown>} */ (msg);
  const pass = m.type === "permission" && m.toolName === PASS_TOOL;
  if (m.type !== "form" && m.type !== "design" && !pass) return 0;
  const input = /** @type {{ issue?: unknown }} */ (m.input ?? {});
  return presetFields({ issue: input.issue }).issue ?? 0;
}

/** The human-readable text of a pending card's wire message (`{ type, id, ...payload }`, built in
 * connection.js makeWaitFor). Shapes: ask → `input.questions[].question` (session-permissions.js:42,
 * the SDK AskUserQuestion input); form → `input.title` (form-tool.js:46,69); permission →
 * `reason` when a gate gave one (ui-control.js:446), else `toolName` (session-permissions.js:93,
 * ui-control.js:84). Falls back to the message type. A card that names its issue (cardIssue)
 * reads "#N: <what to do>": a Design screen's ask (SCREEN_ASKS), else that text (#211).
 * @param {PendingEntry["msg"]} msg @returns {string} */
export function pendingText(msg) {
  const m = /** @type {Record<string, unknown>} */ (msg);
  const input = /** @type {Record<string, unknown>} */ (m.input ?? {});
  const questions = /** @type {unknown[]} */ (
    Array.isArray(input.questions) ? input.questions : []
  );
  const question = str(/** @type {{ question?: unknown } | undefined} */ (questions[0])?.question);
  const text = question || str(input.title) || str(m.reason) || str(m.toolName) || str(m.type);
  const issue = cardIssue(msg);
  return issue ? issueTitle(issue, SCREEN_ASKS[str(input.screen)] ?? text) : text;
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
  issues.length ? `blocked: ${issues.map((n) => issueLabel(n)).join(", ")}` : "";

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
  const open = openPushes(s);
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

/** The newest card of the most recently active session with a card, and that session.
 * @param {StatusSession[]} sessions */
function cardAsker(sessions) {
  const asker = mostRecent(sessions.filter((s) => s.pending.size > 0));
  return { asker, card: newestCard(asker) };
}

/** The row's text and the session it comes from, picked together (#192), so row Open goes to the
 * session the row shows: a card asker (the card's text); a blocked line (the newest live session);
 * a text wait (its session); a board asker (its question); else the newest live session's last
 * line. `openKey` is null only with no live session.
 * @param {StatusSession[]} sessions @param {string} blockedLine @param {Task[]} tasks
 * @returns {{ lastLine: string, openKey: string | null }} */
export function rowPick(sessions, blockedLine, tasks) {
  const recent = mostRecent(sessions);
  const { asker, card } = cardAsker(sessions);
  if (asker && card) return { lastLine: pendingText(card.msg), openKey: asker.key };
  if (blockedLine) return { lastLine: blockedLine, openKey: recent?.key ?? null };
  const waiter = sessions.find((s) => textWaitLine(s));
  if (waiter) return { lastLine: textWaitLine(waiter), openKey: waiter.key };
  return boardPick(sessions, tasks, recent);
}

/** rowPick's tail: a board asker (its question), else a board question no live session asked
 * (its title, #216), else the newest live session's last line.
 * @param {StatusSession[]} sessions @param {Task[]} tasks @param {StatusSession | undefined} recent
 * @returns {{ lastLine: string, openKey: string | null }} */
function boardPick(sessions, tasks, recent) {
  // A board question no live session asked still names what the row waits on (#216).
  const { question, asker } = openQuestion(sessions, tasks);
  if (question) return { lastLine: question.text, openKey: asker?.key ?? recent?.key ?? null };
  return { lastLine: recent?.lastLine ?? "", openKey: recent?.key ?? null };
}

/** One session's entry, its state by the same rules as the merged one (blocked issues belong to
 * the project, not to a session). An open board question the session asked (askedCard) makes it
 * waiting too, with the question as `waiting` when it has no card (#192).
 * @param {StatusSession} s @param {number} now @param {Task[]} tasks @returns {SessionEntry} */
function sessionEntry(s, now, tasks) {
  const card = newestCard(s);
  const asked = askedCard(s.id, tasks);
  const waiting = card ? pendingText(card.msg) : (asked?.title ?? "");
  const state = stateOf(!!card || !!asked || !!textWaitLine(s), isStuck(s, now), isWorking(s));
  const issues = s.id ? heldIssues(s.id, tasks) : [];
  return {
    key: s.key,
    id: s.id ?? null,
    state,
    lastLine: s.lastLine,
    ...(s.activity ? { activity: s.activity } : {}),
    ...(waiting ? { waiting } : {}),
    ...(card ? { card: /** @type {const} */ (true) } : {}),
    ...(issues.length ? { issues } : {}),
  };
}

/** The open (not Done) flows on the board the session with SDK id `key` holds (#271, #327), in
 * board order, each as issueField gives it: a number, or a repo key's text (`"x#12"`).
 * @param {string} key @param {Task[]} tasks @returns {(number | string)[]} */
const heldIssues = (key, tasks) =>
  tasks.flatMap((t) => {
    if (!isOpenFlow(t) || t.flow?.session !== key) return [];
    const { issue } = issueField({ issue: flowIssueOf(t) });
    return issue ? [issue] : [];
  });

/** The `issue` field of a status item: the task's issue when it names one (#211), a repo key as its
 * text (#265, presetFields), else nothing.
 * @param {{ issue?: unknown }} t @returns {{ issue?: number | string }} */
export const issueField = (t) => {
  const { issue } = presetFields({ issue: t.issue });
  return issue ? { issue } : {};
};

/** The `waitingIssue` of the status: the issue the card `lastLine` shows names (#211), else nothing.
 * @param {PendingEntry} card @returns {{ waitingIssue?: number | string }} */
function waitingIssueOf(card) {
  const issue = cardIssue(card.msg);
  return issue ? { waitingIssue: issue } : {};
}

/** One alert per open unanswered board question, per open ASYNC TODO and per open flow task with
 * a proof-run notice (#241), in board order (#216), with the issue the task names (#211).
 * @param {Task[]} tasks @returns {StatusAlert[]} */
export function alertsOf(tasks) {
  return tasks.flatMap((t) => {
    /** @type {StatusAlert[]} */
    const none = [];
    if (t.status === "done") return none;
    if (t.kind === "question" && !t.answer) return [questionAlert(t)];
    // A notice of the proof run (#241): one laptop notice, nothing to answer.
    const notice = t.kind === "flow" ? t.flow?.proofRun?.notice : undefined;
    if (notice) return [{ key: `notice:${t.id}:${notice.at}`, kind: "notice", text: notice.text, ...noticeIssue(t) }]; // prettier-ignore
    if (isAsyncTodo(t))
      return [{ key: `todo:${t.id}`, kind: "todo", text: t.title, ...issueField(t) }];
    return none;
  });
}

/** The issue of a flow task's notice (#241), as issueField gives it. @param {Task} t */
const noticeIssue = (t) => issueField({ issue: t.flow?.issue });

/** A board question's alert. @param {Task} t @returns {StatusAlert} */
const questionAlert = (t) => ({
  key: `q:${t.id}`,
  kind: "question",
  text: t.title,
  ...issueField(t),
});

/** The row's one open board question (#216), the one its text, `waitingKey` and `waitingIssue`
 * all come from, always one of the question alerts (alertsOf: open and unanswered): the first
 * one the newest live session among their askers asked (with that asker), else the first one,
 * else none.
 * @param {StatusSession[]} sessions @param {Task[]} tasks
 * @returns {{ question?: StatusAlert, asker?: StatusSession }} */
function openQuestion(sessions, tasks) {
  const questions = alertsOf(tasks).filter((a) => a.kind === "question");
  const askedBy = new Map(tasks.map((t) => [`q:${t.id}`, t.askedBy]));
  const asker = mostRecent(
    sessions.filter((s) => s.id && questions.some((a) => askedBy.get(a.key) === s.id)),
  );
  const asked = asker && questions.find((a) => askedBy.get(a.key) === asker.id);
  if (asker && asked) return { question: asked, asker };
  return { question: questions[0] };
}

/** `waitingKey` and `waitingIssue` of a waiting status: the card's when there is one; else, when
 * nothing else waits (no blocked issue, no text wait), the row's open board question's alert key
 * `q:<id>` and its issue (openQuestion, #216); else nothing.
 * @param {StatusSession | undefined} asker @param {PendingEntry | undefined} card
 * @param {StatusAlert | undefined} question @returns {{ waitingKey?: string, waitingIssue?: number | string }} */
function waitingOf(asker, card, question) {
  if (asker && card) return { waitingKey: waitingKeyOf(asker, card), ...waitingIssueOf(card) };
  if (!question) return {};
  return { waitingKey: question.key, ...(question.issue ? { waitingIssue: question.issue } : {}) };
}

/** Pure status snapshot. `waiting` (any pending card of any type, an open flow task blocked at
 * Publish: `blocked`, its issues, read off the board by the caller, an idle session's text
 * wait, or an open unanswered board question, #216; an ASYNC TODO alone never waits) beats `stuck` (a busy session
 * silent for STUCK_AFTER_MS; `since` = the oldest such last message) beats `working` (busy turn,
 * a running sub-agent or a live Kimi or Hermes run; working by a run alone drops the top
 * `activity`, #220) beats `idle`. A card's text beats "blocked: #N", which beats the text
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
  // What waits on the owner without a card: blocked issues first, else a text wait.
  const blockedLine = blockedLineOf(blocked);
  const ownerLine = blockedLine || textWaitOf(sessions);
  const sessionWorks = sessions.some(isWorking);
  const stuckAt = sessions.flatMap((s) => (isStuck(s, now) ? [s.lastMessageAt ?? now] : []));
  const { asker, card } = cardAsker(sessions);
  const runs = live.externalRuns > 0; // a live Kimi or Hermes run works too (#220)
  const tasks = live.tasks ?? [];
  const { question } = openQuestion(sessions, tasks); // an open board question waits on the owner too (#216)
  const waits = !!card || !!ownerLine || !!question;
  const state = stateOf(waits, stuckAt.length > 0, sessionWorks || runs);
  const { lastLine, openKey } = rowPick(sessions, blockedLine, tasks);
  // Working only by a run: an idle session's old tool line would read as the work (#220).
  const runOnly = state === "working" && !sessionWorks;
  const activity = runOnly ? undefined : mostRecent(sessions)?.activity;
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
    openKey,
    ...(activity ? { activity } : {}),
    at: new Date(now).toISOString(),
    ...(state === "stuck" ? { since: new Date(Math.min(...stuckAt)).toISOString() } : {}),
    ...waitingOf(asker, card, ownerLine ? undefined : question),
    sessionList: sessions.map((s) => sessionEntry(s, now, tasks)),
    paused: live.paused,
    running: runningCount(sessions, live.externalRuns),
    // A card waits for the owner's answer: `xenomoon idle` names it, since its turn still counts as running.
    ...(card ? { cardOpen: true } : {}),
    alerts: alertsOf(tasks),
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
  const tasks = features().tasks.readTasks();
  return statusPayload(liveSessions(), now, statusEnv(), features().tasks.blockedIssues(tasks), {
    paused: features().tasks.isPaused(PROJECT_DIR),
    externalRuns: externalRunCount(),
    tasks,
  });
}
