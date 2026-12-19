// The turn-end nudge (#112 R12): when the main turn ends while an issue of the flow is mid-work and
// nothing waits on the owner, the session gets one message telling it to go on or open a card, so
// a turn never ends on a plain-text "say go". `turnEndNudge` is the pure decision; `makeTurnEnd`
// wires it to the session (stream.js calls the hook on each main-turn `result`).

import { features } from "./feature-port.js";
import { PROJECT_DIR } from "./config.js";
import { readBuildOutside } from "../../lib/project-settings.js";
import { resultText, textWaitDecision } from "./turn-end.text-wait.js";

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKMessage} SDKMessage */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** @typedef {import("./turn-end.text-wait.js").TextWait} TextWait */
/** How the main turn ended: "done" (a clean success), "error" or "interrupted".
 * @typedef {"done" | "error" | "interrupted"} TurnEnd */
/** The nudge and the change key of the issue it names. @typedef {{ nudge: string, key: string, issue: string }} Nudge */
/** The last nudged change key of each issue (#112 R12b). @typedef {Map<string, string>} Nudged */
/** The session inbox with its push count (countPushes).
 * @typedef {ReturnType<typeof import("./connection.js").createInbox> & { readonly pushes: number }} CountedInbox */

/** Wait this long after a turn ends before the nudge is pushed; a message of the owner (or any
 * other input) that arrives in the meantime drops it. */
export const NUDGE_GRACE_MS = 1500;

/** How a `result` message ended the turn. Fields: SDKResultSuccess / SDKResultError `subtype`,
 * `is_error`, `terminal_reason` (sdk.d.ts SDKResultError, SDKResultSuccess, TerminalReason).
 * @param {SDKMessage} m @returns {TurnEnd} */
export function turnEndOf(m) {
  const r = /** @type {{ subtype?: string, is_error?: boolean, terminal_reason?: string }} */ (m);
  if (String(r.terminal_reason ?? "").startsWith("aborted")) return "interrupted";
  if (r.subtype !== "success" || r.is_error) return "error";
  return r.terminal_reason == null || r.terminal_reason === "completed" ? "done" : "error";
}

/** The nudge text for issue `n`. @param {string} n @returns {string} */
export const nudgeText = (n) =>
  `[System] The turn ended while issue #${n} is mid-work with nothing waiting on the owner. ` +
  `Continue the work, or open a card with mcp__ui__ask (issue ${n}) if the owner must decide.`;

/** An open board question about issue `n`: one that names `n`, or names none (a free question
 * carries no issue, so it may be about `n`). @param {Task} t @param {string} n */
const openQuestionOn = (t, n) =>
  t.kind === "question" && t.status !== "done" && (t.issue == null || String(t.issue) === n);

/** What must change before the same issue is nudged again: its flow state and counters, the
 * number of answered questions that may be about it (a card opened and closed), and its Build
 * progress (the finished slices and each slice's reds of its Design record). Nothing in it changes
 * on a turn without real progress (no timestamps).
 * @param {Task[]} list @param {Task} flow @param {string} n @returns {string} */
function changeKey(list, flow, n) {
  const f = flow.flow;
  const answered = list.filter(
    (t) =>
      t.kind === "question" && t.status === "done" && (t.issue == null || String(t.issue) === n),
  ).length;
  // The board file is read without field validation: anything but an array of objects is no slices.
  const raw = /** @type {unknown} */ (f?.design?.slices);
  const slices = /** @type {{ done?: unknown, reds?: unknown }[]} */ (
    Array.isArray(raw) ? raw.filter((s) => s !== null && typeof s === "object") : []
  );
  const done = slices.filter((s) => s.done === true).length;
  const reds = slices.map((s) => (typeof s.reds === "number" ? s.reds : 0)).join(",");
  // A blocked record's tries, key and time (#177): a new first refusal after a passed push re-arms.
  const b = f?.blocked;
  const blocked = b ? `${b.tries ?? 1}|${b.key}|${b.at}` : "";
  return `${n}|${f?.at}|${f?.triage}|${f?.fix}|${f?.prFix}|${f?.fixBy}|${answered}|${done}|${reds}|${blocked}`; // prettier-ignore
}

/** The issue of an open flow task that is mid-work: its state known, not an owner stop, not
 * waiting for another issue (#153: that issue's landing moves it on), and not blocked (reported once, flow-blocked.js, #159),
 * unless the record is a self-retry push refusal still under its try limit (the agent's work, #177), and not at Build
 * in a project built outside the hub (`buildOutside`: it waits quietly for its commit, #191); undefined otherwise.
 * @param {Task} t @param {boolean | undefined} buildOutside */
function midWorkIssue(t, buildOutside) {
  const { isOpenFlow, flowIssueOf, OWNER_STOPS, WAITING_ISSUE, selfRetryPending } =
    features().tasks;
  const n = isOpenFlow(t) ? flowIssueOf(t) : undefined;
  const at = t.flow?.at;
  const b = t.flow?.blocked;
  if (!at || OWNER_STOPS.includes(at) || at === WAITING_ISSUE) return undefined;
  if (buildOutside && at === "build") return undefined;
  if (b && !selfRetryPending(b)) return undefined;
  return n;
}

/**
 * The turn-end decision: the nudge for the first open flow issue that is mid-work (its flow state
 * known and not an owner stop, no blocked record), has no open question that may be about it, and was not already
 * nudged in this same state (`nudged`, per issue: an issue is re-armed only when its own key
 * changes); null when the turn did not end cleanly, the owner typed during the turn, a page card
 * is open, a sub-agent runs, or no issue qualifies. `buildOutside`: the project is built outside
 * the hub, so an issue at Build is not mid-work here (#191).
 * @param {{ tasks: Task[], pendingCards: number, runningAgents: number, ended: TurnEnd,
 *   ownerTyped?: boolean, nudged?: Nudged, buildOutside?: boolean }} input
 * @returns {Nudge | null}
 */
export function turnEndNudge({
  tasks,
  pendingCards,
  runningAgents,
  ended,
  ownerTyped,
  nudged,
  buildOutside,
}) {
  if (ended !== "done" || ownerTyped || pendingCards > 0 || runningAgents > 0) return null;
  for (const t of tasks) {
    const n = midWorkIssue(t, buildOutside);
    if (n === undefined) continue;
    if (tasks.some((q) => openQuestionOn(q, n))) continue;
    const key = changeKey(tasks, t, n);
    if (nudged?.get(n) === key) continue;
    return { nudge: nudgeText(n), key, issue: n };
  }
  return null;
}

/** A user turn carrying `text`, the shape every injected turn uses (stream.js retryTurn).
 * @param {string} text @returns {SDKUserMessage} */
const userTurn = (text) => ({
  type: "user",
  parent_tool_use_id: null,
  message: { role: "user", content: [{ type: "text", text }] },
});

/** Each counted message: its inbox's `settled` list and its place in the push order (settlePush).
 * @type {WeakMap<object, { settled: number[], index: number }>} */
const pushedAt = new WeakMap();

/** The inbox with a count of every message pushed into it (`pushes`), so the turn-end hook sees
 * whether input arrived during a turn or while the nudge waited. `settled` holds the push numbers
 * of messages that will never be answered (settlePush; the running count skips them, #168).
 * @template {{ push: (m: SDKUserMessage) => void }} I @param {I} inbox
 * @returns {I & { readonly pushes: number, readonly settled: readonly number[] }} */
export function countPushes(inbox) {
  let pushes = 0;
  /** @type {number[]} */
  const settled = [];
  const push = inbox.push.bind(inbox);
  // defineProperties, not Object.assign: assign would copy the getter's value once, not the getter.
  return /** @type {I & { readonly pushes: number, readonly settled: readonly number[] }} */ (
    Object.defineProperties(inbox, {
      push: {
        /** @param {SDKUserMessage} m */
        value: (m) => {
          pushes += 1;
          pushedAt.set(m, { settled, index: pushes });
          push(m);
        },
      },
      pushes: { get: () => pushes },
      settled: { value: settled },
    })
  );
}

/** A pushed message that will never be answered (a continue turn dropped by a newer pause, #168):
 * its push number goes on its inbox's `settled` list, once. A message never counted is ignored.
 * @param {object} m */
export function settlePush(m) {
  const at = pushedAt.get(m);
  if (!at) return;
  pushedAt.delete(m);
  at.settled.push(at.index);
}

/**
 * The hook stream.js calls on each main-turn `result`: decide (turnEndNudge; when it sends
 * nothing, the text wait, textWaitDecision, #153), then after `graceMs` push the message as the
 * session's next input, unless any input arrived meanwhile, a turn is running again, the session
 * was aborted, or the project is paused (`paused`, asked at the turn end and again at delivery; a
 * reader that throws counts as paused). `later` is the timer. `textWait` is the session's text-wait
 * record: the turn end sets its `line`, a delivered send-back its `sent`; the owner's message
 * resets both (session-client-messages.js). `buildOutside` reads the project's build setting at
 * each turn end (#191; a reader that throws counts as the hub builds).
 * @param {{ readTasks: () => Task[], pending: { size: number }, runningAgents: () => number,
 *   inbox: { push: (m: SDKUserMessage) => void, readonly pushes: number },
 *   busy: { value: boolean }, abort: AbortController, graceMs?: number,
 *   paused?: () => boolean, later?: (fn: () => void, ms: number) => void,
 *   send?: (obj: { type: "status", text: string }) => void, textWait?: TextWait,
 *   buildOutside?: () => boolean }} deps
 * @returns {(result: SDKMessage) => void}
 */
export function makeTurnEnd({
  readTasks,
  pending,
  runningAgents,
  inbox,
  busy,
  abort,
  graceMs,
  paused = () => false,
  later = setTimeout,
  send,
  textWait = { sent: false, line: "" },
  buildOutside = () => readBuildOutside(PROJECT_DIR),
}) {
  /** Fails open to today's behaviour: a setting reader that throws counts as the hub builds. */
  const outside = () => {
    try {
      return buildOutside();
    } catch {
      return false;
    }
  };
  /** Fails closed: a pause reader that throws counts as paused. */
  const quiet = () => {
    try {
      return paused();
    } catch {
      return true;
    }
  };
  let seenAtLastEnd = inbox.pushes;
  /** @type {Nudged} */
  const nudged = new Map();
  /** The hook's own boundary: an optional nudge never ends the stream; a throw is reported once
   * on the status line and nothing is sent. @param {SDKMessage} result */
  return (result) => {
    try {
      decideAndSchedule(result);
    } catch (e) {
      send?.({ type: "status", text: `turn-end check failed: ${String(e)}` });
    }
  };
  /** @param {SDKMessage} result */
  function decideAndSchedule(result) {
    const now = inbox.pushes;
    // More than the one input that started the turn arrived since the last turn ended: the owner
    // (or another source) typed during the turn, so a next turn is already coming.
    const ownerTyped = now - seenAtLastEnd > 1;
    seenAtLastEnd = now;
    if (quiet()) return; // paused: nothing starts a turn (#159)
    /** @type {Task[]} */
    let tasks;
    try {
      tasks = readTasks();
    } catch {
      return; // no readable board, no decision
    }
    // Bounded: an issue whose flow is no longer open leaves the record.
    const { isOpenFlow, flowIssueOf } = features().tasks;
    const open = new Set(tasks.filter(isOpenFlow).map(flowIssueOf));
    for (const n of nudged.keys()) if (!open.has(n)) nudged.delete(n);
    const ended = turnEndOf(result);
    const seen = {
      pendingCards: pending.size,
      runningAgents: runningAgents(),
      buildOutside: outside(),
    };
    const res = turnEndNudge({ tasks, ...seen, ended, ownerTyped, nudged });
    textWait.line = "";
    if (res) {
      // The flow nudge first: the text wait is not looked at on the same turn end.
      deliver(
        now,
        res.nudge,
        () => nudged.set(res.issue, res.key),
        "mid-work: asked the session to continue",
      );
      return;
    }
    if (ended !== "done" || ownerTyped) return;
    const text = resultText(result);
    const wait = textWaitDecision({ text, tasks, ...seen, sent: textWait.sent });
    if (wait && "line" in wait) textWait.line = wait.line;
    if (wait && "send" in wait) {
      const onSent = () => void (textWait.sent = true);
      deliver(
        now,
        wait.send,
        onSent,
        "a wait was written only in chat: asked the session for a card",
      );
    }
  }
  /** After the grace, push `text` as the next input unless any input came first; `onSent` records it.
   * @param {number} now @param {string} text @param {() => void} onSent @param {string} note */
  function deliver(now, text, onSent, note) {
    // Accepted limit: the send-back is decided at the turn end; a card opened by another session during the grace does not cancel it.
    later(() => {
      if (inbox.pushes !== now || busy.value || abort.signal.aborted) return; // the owner wins
      if (quiet()) return; // paused during the grace
      onSent();
      inbox.push(userTurn(text));
      send?.({ type: "status", text: `turn ended ${note}` });
    }, graceMs ?? NUDGE_GRACE_MS);
  }
}
