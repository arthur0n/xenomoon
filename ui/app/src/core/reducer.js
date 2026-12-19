// Pure fold of every ServerMsg into the store's State. Snapshots replace a
// slice; events append or fold. This is a port of the old websocket.js
// `handle*` dispatch — "mutate the DOM" became "return new state." Each fold
// keeps a slice's reference stable unless it actually changed, so the store's
// selectors only fire on real changes (see store.js). This file keeps the switch,
// the card fold and the small folds; the history fold is in reducer.history.js, the
// SDK `event` fold in reducer.events.js, the running-strip reconcile in reducer.running.js.
//
// Imports are deliberately DOM-free (format.js + agents.js have no browser
// globals at import time), so this module — and reducer.check.js — run under
// bare node.
import { agentLabel } from "./agents.js";
import { getPersona } from "../../../lib/hermes-personas.js";
import { foldReplyResult } from "./card-reply.js";
import { foldHistory } from "./reducer.history.js";
import { reduceEvent } from "./reducer.events.js";
import { foldRunningSnapshot } from "./reducer.running.js";

export { absorbByText } from "./reducer.history.js";

/** @typedef {import("./state.js").State} State */
/** @typedef {import("./state.js").Approval} Approval */
/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */

/** The four card messages, folded by foldCard. */
const CARD_TYPES = new Set(["ask", "form", "design", "permission"]);
/** @param {ServerMsg} msg @returns {msg is CardMsg} */
const isCard = (msg) => CARD_TYPES.has(msg.type);

/** @typedef {Extract<ServerMsg, { type: "session" | "session_closed" }>} SessionMsg */
/** @param {ServerMsg} msg @returns {msg is SessionMsg} */
const isSessionMsg = (msg) => msg.type === "session" || msg.type === "session_closed";

/** `session`: the reconnect keys (connection.js); a message with no key keeps the held one.
 * `session_closed` (#156): over for this page, nothing runs; connection.js stops reconnecting.
 * Every card still open or sending settles ("The session ended"): no reply can reach the server.
 * @param {State} s @param {SessionMsg} msg @returns {State} */
function foldSession(s, msg) {
  if (msg.type === "session_closed") {
    const approvals = s.approvals.some((a) => !a.settled)
      ? s.approvals.map((a) => (a.settled ? a : settleCard(a, "The session ended")))
      : s.approvals;
    const session = { ...s.session, closed: msg.reason };
    return { ...s, approvals, running: [], busy: false, session };
  }
  const key = msg.key ? { key: msg.key } : {};
  return { ...s, session: { ...s.session, id: msg.id, ...key } };
}

/** @typedef {Extract<ServerMsg, { type: "autonomousMode" | "pulse" | "ownerRules" }>} HeaderSnapshot */
const HEADER_SNAPSHOTS = new Set(["autonomousMode", "pulse", "ownerRules"]);
/** @param {ServerMsg} msg @returns {msg is HeaderSnapshot} */
const isHeaderSnapshot = (msg) => HEADER_SNAPSHOTS.has(msg.type);

/** The top bar's snapshots, each replacing its slice: Autonomous Mode, Pulse and the owner's
 * switches of this session (#222). @param {State} s @param {HeaderSnapshot} msg @returns {State} */
function foldHeaderSnapshot(s, msg) {
  if (msg.type === "autonomousMode") return { ...s, autonomousMode: msg.payload };
  if (msg.type === "pulse") return { ...s, pulse: msg.payload };
  return { ...s, ownerRules: { findings: msg.findings, design: msg.design, lines: msg.lines } };
}

/** @param {State} s @param {ServerMsg} msg @returns {State} */
export function reduce(s, msg) {
  // The cards, the session messages and the top bar's snapshots go first, so the switch stays
  // inside the complexity limit (one label per message).
  if (isCard(msg)) return foldCard(s, msg);
  if (isSessionMsg(msg)) return foldSession(s, msg);
  if (isHeaderSnapshot(msg)) return foldHeaderSnapshot(s, msg);
  switch (msg.type) {
    case "tasks":
      return { ...s, tasks: msg.tasks }; // SNAPSHOT — replace
    case "task_refused": // the server refused an answer on an open question card (#164)
      return { ...s, taskRefusals: { ...s.taskRefusals, [msg.id]: (s.taskRefusals[msg.id] ?? 0) + 1 } }; // prettier-ignore
    case "running":
      return foldRunningSnapshot(s, msg.agents); // SNAPSHOT — reconcile by id
    case "promotions":
      return { ...s, promotions: msg.items }; // SNAPSHOT — replace
    case "policy":
      return { ...s, policy: msg.value }; // SNAPSHOT — replace
    case "history":
      return foldHistory(s, msg.items ?? []);
    case "user_ack":
      return foldUserAck(s, msg.cid);
    case "status":
      return { ...s, chat: [...s.chat, { kind: "banner", text: msg.text }] };
    case "permission_denied":
      return foldDenied(s, msg);
    case "reply_result":
      return foldReplyResult(s, msg);
    case "ask_card":
      return foldAskCard(s, msg);
    case "idle":
      return foldIdle(s);
    case "context":
      return {
        ...s,
        session: {
          ...s.session,
          contextPct: msg.percentage,
          contextTokens: msg.totalTokens,
          contextMax: msg.maxTokens,
        },
      };
    case "hermes":
      return foldHermes(s, msg);
    case "extAgent":
      return foldExtAgent(s, msg);
    case "event":
      return reduceEvent(s, msg.message);
    case "hello": // checked by connection.js; no state of its own
    case "setup_started": // main.jsx clears needsSetup in the project-info store; no state here
    default:
      return s;
  }
}

/** The server took turn `cid`: it leaves `pendingTurns`; the chat array is untouched (no redraw).
 * @param {State} s @param {string} cid @returns {State} */
function foldUserAck(s, cid) {
  return s.pendingTurns.includes(cid)
    ? { ...s, pendingTurns: s.pendingTurns.filter((c) => c !== cid) }
    : s;
}

/** A relayed progress line from the external Hermes researcher (mcp__ui__hermes). Logs
 * it to the activity stream and, while a run is live (start/progress), shows it in the
 * thinking indicator; "done" clears the indicator. @param {State} s
 * @param {Extract<ServerMsg, { type: "hermes" }>} msg @returns {State} */
function foldHermes(s, msg) {
  const persona = getPersona(msg.persona);
  const detail = msg.text.slice(0, 200);
  return {
    ...s,
    thinking:
      msg.phase === "done"
        ? { active: false, label: "" }
        : { active: true, label: persona.name, detail, endCut: true },
    activity: [
      ...s.activity,
      { kind: "hermes", agent: "hermes", verb: persona.name, detail, color: persona.color },
    ],
  };
}

/** A relayed progress line from any OTHER external agent (the generic, self-describing
 * sibling of foldHermes — e.g. the Kimi coder's mcp__ui__kimi runs). The msg carries its
 * own label + pill color, so new external agents need no client-side registry. @param {State} s
 * @param {Extract<ServerMsg, { type: "extAgent" }>} msg @returns {State} */
function foldExtAgent(s, msg) {
  const detail = msg.text.slice(0, 200);
  return {
    ...s,
    thinking:
      msg.phase === "done"
        ? { active: false, label: "" }
        : { active: true, label: msg.label, detail, endCut: true },
    activity: [
      ...s.activity,
      { kind: msg.agentId, agent: msg.agentId, verb: msg.label, detail, color: msg.color },
    ],
  };
}

/** A tool was auto-denied (no interactive approver). Always log it to the
 * activity stream; for a backgrounded denial — which the user can't see
 * inline — also raise a chat banner so the friction is loud, not silent.
 * @param {State} s @param {Extract<ServerMsg, { type: "permission_denied" }>} msg @returns {State} */
function foldDenied(s, msg) {
  const reason = msg.background ? "background" : (msg.reason ?? "denied");
  const row = {
    kind: "deny",
    agent: msg.agent ?? "main",
    verb: "Denied",
    detail: `${msg.toolName}${msg.target ? ` · ${msg.target}` : ""} · ${reason}`,
  };
  const next = { ...s, activity: [...s.activity, row] };
  if (!msg.background) return next;
  // "background" is the server's fallback when the denied worker ran detached and
  // couldn't be attributed — it is a label, not an agent name.
  const who = msg.agent === "background" ? "A background agent" : agentLabel(msg.agent ?? "agent");
  // The full target is kept; the view shortens the paths in the text when it draws it.
  const target = msg.target ? ` on \`${msg.target}\`` : "";
  const text = `${who} couldn't use ${msg.toolName}${target} — auto-denied: a backgrounded (headless) agent has no approver. Grant the path in \`.xenomoon/write-grants\` and re-dispatch, or run the step foreground.`;
  return { ...next, chat: [...next.chat, { kind: "banner", text, paths: true }] };
}

/** Session/turn truly settled (every SDK stream exit path emits this). Clear the
 * busy flag, the thinking indicator and the whole running strip — the backstop
 * for any turn that ended without a `result` event (error, abort, early end), the
 * main cause of a stuck "agent running". Identity-preserving when nothing is live.
 * @param {State} s @returns {State} */
function foldIdle(s) {
  if (!s.busy && !s.running.length && !s.thinking.active) return s;
  return {
    ...s,
    busy: false,
    thinking: { active: false, label: "" },
    running: [],
    session: { ...s.session, status: s.session.status || "idle" },
  };
}

/** A board question card was asked: a "board" chat entry marks its place in the timeline, once per
 * task id (a re-ask of the same task keeps its first place; the card there reads the live task).
 * @param {State} s @param {Extract<ServerMsg, { type: "ask_card" }>} msg @returns {State} */
function foldAskCard(s, msg) {
  if (s.chat.some((e) => e.kind === "board" && e.taskId === msg.taskId)) return s;
  return { ...s, chat: [...s.chat, { kind: "board", text: msg.question, taskId: msg.taskId }] };
}

/** @typedef {Extract<ServerMsg, { type: "ask" | "form" | "design" | "permission" }>} CardMsg */

/** The reconnect rule of `admitCard`: a replay
 * of the exact message a pending card was drawn from changes nothing; the same id with another
 * message settles the pending card ("Replaced by a newer screen") and appends the new one; no
 * pending card with that id (none, or only settled ones) appends. @param {State} s
 * @param {CardMsg} msg @returns {State} */
function foldCard(s, msg) {
  const replay = JSON.stringify(msg);
  const old = s.approvals.find((a) => a.id === msg.id && !a.settled);
  if (old?.replay === replay) return s;
  const kept = old
    ? s.approvals.map((a) => (a === old ? settleCard(a, "Replaced by a newer screen") : a))
    : s.approvals;
  return { ...s, approvals: [...kept, toApproval(s, msg, replay)] };
}

/** A card the page can no longer answer: settled with `note` (settled wins over `sending`,
 * card-view.js). @param {Approval} a @param {string} note @returns {Approval} */
function settleCard(a, note) {
  return { ...a, settled: { note } };
}

/** `key` is `${boot}#${id}#${n}`, n = how many approvals with this boot and id the state already
 * holds: unique while the slice is append-only (the reducer never removes an approval).
 * @param {State} s @param {CardMsg} msg @param {string} replay @returns {Approval} */
function toApproval(s, msg, replay) {
  const boot = msg.boot ?? "";
  const n = s.approvals.filter((a) => a.id === msg.id && a.boot === boot).length;
  const base = { id: msg.id, agent: msg.agent, boot, replay, at: s.chat.length };
  const key = `${boot}#${msg.id}#${n}`;
  if (msg.type === "ask") return { ...base, key, kind: "ask", questions: msg.input?.questions };
  if (msg.type === "form") return { ...base, key, kind: "form", form: msg.input };
  if (msg.type === "design") return { ...base, key, kind: "design", design: msg.input };
  return {
    ...base,
    key,
    kind: "permission",
    toolName: msg.toolName,
    toolInput: msg.input,
    ...(msg.reason !== undefined ? { reason: msg.reason } : {}),
    ...(msg.buttons !== undefined ? { buttons: msg.buttons } : {}),
  };
}
