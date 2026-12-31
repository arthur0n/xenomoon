// Browser → server message dispatch, extracted from session.js (line cap): user turns,
// approval replies, board mutations, promotions, and session-control (compact / stop /
// stop_task / autonomous toggle). Operates on the per-connection state session.js owns,
// passed as explicit dependencies.
import { randomUUID } from "node:crypto";
import { parseJSON } from "../../lib/json.js";
import { ACCEPT_LABEL, isMoveLabel } from "../../lib/wait-labels.js";
import { issueLabel } from "../../lib/issue-ref.js";
import { REMOVE_PRESET } from "../../lib/question-preset.js";
import { cancelKimiBoardTask } from "../mcp-tools/kimi-tool.js";
import { acceptReview } from "../mcp-tools/publish-accept.js";
import { refusedBanner, userInput } from "./user-input.js";
import { features } from "./feature-port.js";
import { POLICIES, PROJECT_DIR } from "./config.js";
import { applyAnswer, broadcastBoard } from "./connection.js";
import { setupStarted, startSetup } from "./first-boot.js";
import { getLive, liveSessions } from "./registry.js";
import { setOwnerRules } from "./owner-rules.js";
import { noteOwnerText } from "./owner-requests.js";
import { PUBLISH_TASK, stopPublish } from "./publish-runs.js";

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/types.js").ClientMsg} ClientMsg */
/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("./session.js").SessionState} SessionState */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** The inbox surface this dispatcher needs (the full inbox lives in session.js).
 * `closed` is true once the session ended (connection.js createInbox): a push is never read then.
 * @typedef {{ push: (msg: SDKUserMessage) => void, readonly closed?: boolean }} InboxLike */
/** The live session as this dispatcher sees it: its pending interactions, its text wait
 * (turn-end.text-wait.js), which the owner's message resets, and its SDK id and owner switches
 * (owner-rules.js, #222).
 * Its kept bug requests too (owner-requests.js, #319).
 * His newest typed text too (#327, `lastTyped`).
 * @typedef {import("./connection.js").PendingHolder & import("./owner-rules.js").RulesState & import("./owner-requests.js").RequestsHolder & { textWait?: import("./turn-end.text-wait.js").TextWait, lastTyped?: string }} PendingHolder */
/** @typedef {(obj: OutMsg) => void} Send */

/** Execute an approved promotion: move the capability project→plugin and mark it
 * promoted, all server-side, so the user's one click on the board IS the
 * deliberate promotion (no orchestrator round-trip, no raw shell). A skip
 * (already in the plugin, source missing) leaves the entry approved and reports
 * why. @param {string} id @param {Send} send */
function runPromotion(id, send) {
  const { readPromotions, runApproved } = features().promotions;
  const entry = readPromotions().find((p) => p.id === id && p.status === "approved");
  if (!entry) {
    send({ type: "promotions", items: readPromotions() });
    return;
  }
  const result = runApproved(entry, PROJECT_DIR);
  send({ type: "promotions", items: result.items });
  const done = result.pr
    ? `Opened the pull request for lesson "${entry.name}": ${result.pr}`
    : `Promoted ${entry.kind.replace(/s$/, "")} "${entry.name}" → the active domain pack. Start a new session to load it.`;
  send({
    type: "status",
    text: result.ok ? done : `Couldn't promote "${entry.name}": ${result.msg}`,
  });
}

/** The synthetic user turn that pushes a freshly answered async question back to
 * the orchestrator the moment the user replies — so the answer is delivered, not
 * polled (kills the "answered question left unread" stall). Same shape as a real
 * user message / Hermes findingsTurn. @param {Task} task @returns {SDKUserMessage} */
export function answerTurn(task) {
  if (task.preset === REMOVE_PRESET) return removalTurn(task);
  if (task.answer == null && task.other != null) return otherTurn(task);
  if (task.answer == null && task.ownWords != null) return ownWordsTurn(task);
  // A setup preset's note is the outcome of this answer (tasks-store.setup.js recordSetupAnswer).
  const setup =
    (task.preset === "way" || task.preset === "go-live" || task.preset === "base-repo") && task.note
      ? `\n\nSetup: ${task.note}`
      : "";
  const wait = waitLines(task);
  return {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        {
          type: "text",
          text:
            `[User answered question ${task.id} — "${task.title}"]\n\nAnswer: ${task.answer}${setup}${wait}\n\n` +
            "Act on this now: relay/apply it and move dependent work. (Already marked done on the board.)",
        },
      ],
    },
  };
}

/** The lines the owner's answer on a wait card adds to the answer turn; "" for any other task.
 * @param {Task} task @returns {string} */
function waitLines(task) {
  if (task.wait !== true || task.issue == null) return "";
  // The owner's answer on a wait card ended the wait (#112 R11c). The pick is the move (#153):
  // the note says what it did (tasks-store.js pickMove); a card from before #153 names the move to make.
  const wait = task.note?.startsWith("The pick ")
    ? `\n\nThe wait is answered. ${task.note}`
    : `\n\nThe wait is answered: move ${issueLabel(task.issue)} with {op:"flow", issue:${JSON.stringify(task.issue)}, to:${JSON.stringify(task.answer)}}.`;
  // "Accept" on a known-problems card (#240, tasks-store.wait.accept.js): the problems accepted
  // unfixed are the card's why, so the agent reads them with the answer.
  const accepted =
    task.answer === ACCEPT_LABEL && task.why ? `\n\nAccepted as they are, not fixed: ${task.why}` : ""; // prettier-ignore
  // A move pick only moves the issue (#269): it is never the owner's yes to what the wait asked.
  const moveOnly = isMoveLabel(task.answer) ? moveOnlyLine(task.why) : "";
  return `${wait}${accepted}${moveOnly}`;
}

/** The line a move pick on a wait card adds to the answer turn (#269): the pick is a move only,
 * not the owner's yes to the wait's why (quoted), a schema change is never asked, and a change of
 * records is asked on its own record card (#333).
 * @param {string | undefined} why @returns {string} */
function moveOnlyLine(why) {
  const asked = why ? ` (${JSON.stringify(why)})` : "";
  return (
    `\n\nThis pick is a move only: it is not the owner's yes to the wait's why${asked}. ` +
    "A schema change is never asked of the owner: his yes to the Design covers it. " +
    'A change of records is asked on its own record card: the tasks tool, op "flow" to "waiting-owner" with `records`.'
  );
}

/** The user turn of `text`. @param {string} text @returns {SDKUserMessage} */
const textTurn = (text) => ({
  type: "user",
  parent_tool_use_id: null,
  message: { role: "user", content: [{ type: "text", text }] },
});

/** The turn for the owner's Other on a question (#288): his words are his answer; Other approves
 * nothing. The card's note says what it did; on a wait card it lists the moves the agent may make.
 * @param {Task} task @returns {SDKUserMessage} */
function otherTurn(task) {
  const note = task.note ? `\n\n${task.note}` : "";
  return textTurn(
    `[User answered question ${task.id} with Other — "${task.title}"]\n\nOwner's answer (Other, his own words): ${JSON.stringify(task.other)}\n\n` +
      `Other approves nothing: no option was picked, so nothing was moved, approved or saved.${note}\n\n` +
      "Act on his words now. (Already marked done on the board.)",
  );
}

/** The turn for the owner's answer on a removal card (#296): the server already did what it says;
 * the agent removes or moves nothing itself and stops the work on each removed issue.
 * @param {Task} task @returns {SDKUserMessage} */
function removalTurn(task) {
  const said = task.answer ?? (task.other != null ? `Other, his own words: ${JSON.stringify(task.other)}` : "none"); // prettier-ignore
  const removed = task.removal?.removed?.length
    ? '\n\nStop all work on each removed issue now and drop its handoffs. Start one again only when the owner asks: the tasks tool, op "restart".'
    : "";
  return textTurn(
    `[The owner answered removal card ${task.id} — "${task.title}"]\n\nAnswer: ${said}\n\n${task.removal?.outcome ?? task.note ?? ""}${removed}\n\n` +
      "The server already did this on the board: do not remove or move these issues yourself.",
  );
}

/** The turn for a click on a preset question that could not be recorded (tasks-store.setup.js
 * keepOwnWords): the question stays open until a click records. @param {Task} task
 * @returns {SDKUserMessage} */
function ownWordsTurn(task) {
  return textTurn(
    `[The owner's pick on question ${task.id} was not recorded — "${task.title}"]\n\nPick: ${JSON.stringify(task.ownWords)}\n\n${task.note ?? ""}\n\n` +
      "The question is still open: only a click on an option that can be recorded closes it.",
  );
}

/** Starts a closed chat again in the background (session.js sets it; #327). Undefined: the chat is
 * deleted or unknown. @type {(id: string) => import("./connection.js").LiveSession | undefined} */
let reopenChat = () => undefined;
/** Whether reopenChat would start chat `id` (its transcript is known). @type {(id: string) => boolean} */
let reopenable = () => false;

/** Set how a closed chat is started again (session.js, at load; a test gives a double).
 * @param {typeof reopenChat} fn @param {typeof reopenable} [known] */
export function setReopenChat(fn, known = () => false) {
  reopenChat = fn;
  reopenable = known;
}

/** The refusal of the owner's answer on a card whose chat is closed, while the project is paused
 * (#327): no chat starts under the pause, so the answer is not recorded and the card stays open.
 * Undefined when the answer may go. @param {Extract<ClientMsg, { type: "task_update" }>} msg
 * @returns {string | undefined} */
function pausedReopen(msg) {
  if (msg.op !== "update" || msg.answer == null) return undefined;
  const task = features()
    .tasks.readTasks()
    .find((t) => t.id === String(msg.id));
  const id = task?.kind === "question" ? task.askedBy : undefined;
  if (!id || getLive(id) || !reopenable(id) || !features().tasks.isPaused(PROJECT_DIR)) return undefined; // prettier-ignore
  return "The project is paused.\nThis card's chat is closed and does not start under the pause.\nAnswer it again after Continue.";
}

/** Where the owner's answer on a card goes (#156): the live session whose SDK id (#327) is the
 * card's `askedBy`; a closed chat that asked is started again in the background and gets it
 * (#327); else (no `askedBy`, a deleted or unknown chat) the answering page's session.
 * @param {Task | undefined} task @param {InboxLike} inbox the answering page's session inbox
 * @returns {{ asker: import("./connection.js").LiveSession | undefined, to: InboxLike }} */
function answerTarget(task, inbox) {
  const id = task?.askedBy;
  const asker = getLive(id ?? null) ?? (id ? reopenChat(id) : undefined);
  return { asker, to: asker?.inbox ?? inbox };
}

/** An answered board question goes to the session that asked (#156): the session whose SDK id is
 * the task's `askedBy` (live, or its closed chat started again, #327) gets the answer turn and the
 * banner; the page that answered gets the banner too. No such chat (deleted, unknown, or an older
 * task with no `askedBy`): the session of the page that answered gets the turn, as before.
 * @param {Task} task @param {Send} send the answering page's session send @param {InboxLike} inbox its inbox */
function deliverAnswer(task, send, inbox) {
  const { asker, to } = answerTarget(task, inbox);
  /** @type {OutMsg} */
  const banner = {
    type: "status",
    text: `⇠ answer to ${task.id} received — the Hive is resuming…`,
  };
  to.push(answerTurn(task));
  send(banner); // instant banner
  if (asker && asker.inbox !== inbox) asker.send(banner);
}

/** The task_update ops the browser board really sends (tasks.js: a status toggle or an
 * answer is "update", the × button is "remove"). Any other op is ignored on this path. */
const BROWSER_TASK_OPS = new Set(["update", "remove"]);

/** What an accepted board op tells: a removal's status line, and the answer turn of a question.
 * @param {Extract<ClientMsg, { type: "task_update" }>} msg
 * @param {{ list: Task[], info?: string, removal?: { outcome: string }, weekly?: string }} res
 * `weekly`: the weekly card whose button asked to file its ticked findings (#326)
 * @param {Send} send @param {InboxLike} inbox */
function afterBoardOp(msg, { list, info, removal, weekly }, send, inbox) {
  // Removing a flow task names the issues that waited for it and go on (#153).
  if (msg.op === "remove" && info) send({ type: "status", text: info });
  // A removal card (#296): the owner reads what his click did. A card that no longer showed the
  // board removed nothing and gives the agent no answer turn: the new card waits for his answer.
  if (removal && info) send({ type: "status", text: info });
  if (removal?.outcome === "stale") return;
  // Push the answer to the orchestrator instead of relying on it to scan the
  // board. Only on an actual answer submission, and only for async questions,
  // so status toggles / removals / re-clicks don't spawn spurious turns.
  if (msg.answer == null) return;
  const task = list.find((t) => t.id === msg.id);
  // The weekly card (#326) stops and starts no agent: its button files issues on the server.
  if (task?.weekly) {
    if (weekly) void features().tasks.fileWeekly(weekly, broadcastBoard);
    return;
  }
  if (task?.kind === "question") deliverAnswer(task, send, inbox);
}

/** Board mutations that simply mutate a store and rebroadcast: a task status/removal
 * (task_update), a promotion approve/reject (promotion_decide), or running an
 * approved promotion (promotion_run). Split out of handleClientMessage to keep its
 * branch complexity in check. Returns true if handled.
 * @param {ClientMsg} msg @param {Send} send @param {InboxLike} inbox
 * @param {string | null} [key] the page's session's SDK id (#156, #327) @returns {boolean} */
function handleBoardMessage(msg, send, inbox, key) {
  if (msg.type === "task_update") {
    // A hand-made op (flow, add, objective, complete_open…) never reaches the store from here.
    if (!BROWSER_TASK_OPS.has(msg.op)) return true;
    // Removing a Kimi run's board task IS its interrupt — cancel the ACP run first
    // (no-op for every other task id).
    if (msg.op === "remove" && cancelKimiBoardTask(msg.id)) {
      send({ type: "status", text: "cancelling the Kimi run tied to that task…" });
    }
    // The owner's own click: the one origin allowed to remove an open flow task. `typed: true`
    // marks words the owner typed: Other, which closes the card and records nothing (#288).
    const paused = pausedReopen(msg);
    const { list, error, info, accept, removal, weekly } = paused
      ? { list: features().tasks.readTasks(), error: paused }
      : features().tasks.applyTaskOp(msg, new Date().toISOString(), { by: "owner", session: key ?? undefined }); // prettier-ignore
    send({ type: "tasks", tasks: list });
    if (error) {
      // The card is still open: the page gives its buttons back (#164).
      send({ type: "task_refused", id: String(msg.id ?? "") });
      send({ type: "status", text: error });
      return true;
    }
    // "Merge as it is" (#164): the card stays open until the acceptance is posted; the module
    // answers it and tells the orchestrator. No answer turn from here.
    if (accept) {
      // The continuation goes to the session that asked; the feedback stays with this page.
      const { to } = answerTarget(
        list.find((t) => t.id === accept.card),
        inbox,
      );
      acceptReview(accept, {
        send,
        push: (m) => {
          to.push(m);
        },
      });
      return true;
    }
    afterBoardOp(msg, { list, info, removal, weekly }, send, inbox);
    return true;
  }
  if (msg.type === "promotion_decide") {
    send({
      type: "promotions",
      items: features().promotions.decide(msg.id, msg.decision, new Date().toISOString()),
    });
    return true;
  }
  if (msg.type === "promotion_run") {
    runPromotion(msg.id, send);
    return true;
  }
  return false;
}

/** Stop ONE background worker by its task id; the hive turn and the other workers keep running.
 * A `publish:<issue>` id is a running publish's stop button (#345): its run stops and its end
 * message says so. Any other is an SDK task, which then emits a task_notification:stopped.
 * @param {string} taskId @param {SessionState} session @param {Send} send */
function stopTask(taskId, session, send) {
  if (taskId.startsWith(PUBLISH_TASK)) {
    const issue = taskId.slice(PUBLISH_TASK.length);
    const text = stopPublish(issue) ? `stopping the publish of ${issueLabel(issue)}…` : `no publish of ${issueLabel(issue)} is running`; // prettier-ignore
    send({ type: "status", text });
    return;
  }
  void session.query?.stopTask?.(taskId);
  send({ type: "status", text: `stopping background agent ${taskId}…` });
}

/** Session-control messages: compact (trim transcript in place), stop (interrupt
 * the turn), stop_task (kill one background worker). Split out of handleClientMessage
 * to keep its branch complexity in check.
 * @param {ClientMsg} msg
 * @param {{ send: Send, inbox: InboxLike, session: SessionState }} deps */
function handleControlMessage(msg, { send, inbox, session }) {
  if (msg.type === "compact") {
    // Trim the orchestrator's transcript in place: push the /compact slash command
    // as a user turn (the SDK processes slash commands). This summarizes history and
    // sheds the bulk while keeping the SAME session alive — plugin, skills, warm
    // cache and the task board all survive (unlike "+ new", a full cold restart).
    inbox.push({
      type: "user",
      parent_tool_use_id: null,
      message: { role: "user", content: [{ type: "text", text: "/compact" }] },
    });
    send({
      type: "status",
      text: "compacting the session — trimming transcript, keeping context…",
    });
  } else if (msg.type === "stop") {
    // Interrupt the current turn — stops in-flight sub-agents but keeps the
    // session alive for the next input.
    void session.query?.interrupt?.();
    send({ type: "status", text: "stopping the current turn — interrupting running agents…" });
  } else if (msg.type === "stop_task") {
    stopTask(msg.taskId, session, send);
  } else if (msg.type === "pulse_mode") {
    // Pulse toggle. Zero-config by design — no goal to author, unlike Autonomous — so this is
    // just on/off/beat-now. It must NEVER touch session.autonomousActive: that flag auto-allows
    // every tool, and Pulse is a nudge, not a permission escalation.
    const now = new Date().toISOString();
    const { armPulse, disarmPulse, beatNow, publish } = features().pulse;
    if (msg.action === "start") {
      armPulse(now);
      send({ type: "status", text: "Pulse armed — watching for work that hasn't landed." });
      publish();
      void beatNow(); // sweep immediately, don't wait a full interval
    } else if (msg.action === "stop") {
      disarmPulse(now);
      send({ type: "status", text: "Pulse off." });
      publish();
    } else {
      void beatNow();
    }
  } else if (session.autonomousLoop) {
    // Toggle the standing Main Goal (start/stop) — persists, broadcasts the flag, pushes
    // the kickoff turn, and arms/disarms the 5-minute check loop. No-op for any other msg.
    if (
      features().autonomous.handleAutonomousControl(msg, {
        send,
        push: inbox.push,
        loop: session.autonomousLoop,
      })
    )
      session.autonomousActive = /** @type {{ action: string }} */ (msg).action === "start";
  }
}

/** A client turn id the server keeps and acknowledges: 1-64 characters of [A-Za-z0-9_-]
 * (a crypto.randomUUID() fits), not in the server's own `srv-` namespace. */
const CID_RE = /^(?!srv-)[A-Za-z0-9_-]{1,64}$/;

/** The message's client turn id when it is valid, else undefined (the turn is still accepted).
 * A cid starting `srv-` is the server's own and never a client's (it would rewrite an earlier entry).
 * @param {unknown} cid @returns {string | undefined} */
export function validCid(cid) {
  return typeof cid === "string" && CID_RE.test(cid) ? cid : undefined;
}

/** A typed user turn: prune done tasks, queue the turn, acknowledge it with `user_ack` (its valid
 * cid, else an id of the server's own)
 * carrying the turn's text (the server makes the owner's chat entry from it, #176), and note human
 * activity for Pulse.
 * @param {Extract<ClientMsg, { type: "user_input" }>} msg
 * @param {{ send: Send, inbox: InboxLike, holder: PendingHolder, session: SessionState }} deps */
function handleUserInput(msg, { send, inbox, holder, session }) {
  // A new user turn — prune completed agent tasks so the board reflects live
  // work instead of accumulating a graveyard of done items across the session.
  const pruned = features().tasks.pruneDoneTasks(holder.id ?? undefined); // its own tasks only (#327)
  if (pruned) send({ type: "tasks", tasks: pruned });
  // The owner spoke: a text wait no longer stands, and the next one may be sent back again (#153).
  if (holder.textWait) Object.assign(holder.textWait, { sent: false, line: "" });
  // Pasted images ride along as base64 image blocks ahead of the text, dropped files as document
  // blocks; a file the server refuses is left out, named to the agent and in one banner line.
  const { turn, refused } = userInput(msg);
  inbox.push(turn);
  // The owner's own typed words that say bug or outage are kept for the bug route (#319); a text
  // the page built itself (`built`) is not his request.
  // His newest typed words are kept too (#327): the tasks tool's `persistent` asks them for the word.
  if (msg.built !== true) {
    noteOwnerText(holder, msg.text);
    holder.lastTyped = msg.text;
  }
  if (refused.length) send({ type: "status", text: refusedBanner(refused) });
  // The page shows this turn as pending until the ack; the ack's chat entry (stamped in deliver)
  // takes its place in the chat. An image-only turn has no text, so no history item. A turn with no
  // valid cid gets an id of the server's own, so its owner entry is made the same way.
  const cid = validCid(msg.cid) ?? `srv-${randomUUID()}`;
  const text = msg.text.trim();
  send(/** @type {import("../../lib/types.js").UserAckMsg} */ ({ type: "user_ack", cid, text }));
  // Any human turn makes THIS session the Pulse delivery target and silently wakes a sleeping
  // Pulse — sleep is not off, so nobody has to remember to switch it back on.
  if (session.pulseId != null) features().pulse.noteHumanActivity(session.pulseId);
}

/**
 * @param {import("ws").RawData} raw
 * @param {{ log: (dir: string, obj: OutMsg) => void, send: Send, inbox: InboxLike, holder: PendingHolder, session: SessionState, key?: string }} deps
 *   the origin of the page's board ops is its session's SDK id, `holder.id` (#156, #327)
 */
export function handleClientMessage(raw, { log, send, inbox, holder, session }) {
  /** @type {ClientMsg} */
  let msg;
  try {
    msg = /** @type {ClientMsg} */ (parseJSON(raw));
  } catch {
    return;
  }
  log("in", msg);
  if (msg.type === "user_input") {
    handleUserInput(msg, { send, inbox, holder, session });
  } else if (msg.type === "reply") {
    // applyAnswer is the one path that resolves a card from a reply (#132): it checks the boot (ids
    // restart from 1 after a server restart, #115), resolves the card once through removePending
    // (activity stamp, #60) and keeps a receipt. Every reply gets exactly one reply_result back.
    // An applied answer carries the boot applyAnswer verified, so deliver finds its card's chat entry
    // and settles it: with the reply's note when it carried one, else ANSWERED_CARD_NOTE (#176).
    const result = applyAnswer(holder, msg);
    const note = typeof msg.note === "string" ? { note: msg.note } : {};
    const settle = result.applied ? { boot: msg.boot, ...note } : {};
    send({ type: "reply_result", ...result, ...settle });
  } else if (msg.type === "policy") {
    // Echo the policy now in force (the applied value, or the current one for a refused value), so
    // a page that showed its own pick converges to the server's in every order (a queued pick
    // applied after a reconnect's resync included).
    if (POLICIES.includes(msg.value)) session.policy = msg.value;
    send({ type: "policy", value: session.policy });
  } else if (msg.type === "owner_rules") {
    // The owner's switch click (#222): only booleans are taken; the snapshot goes back.
    setOwnerRules(holder, msg, send);
  } else if (msg.type === "start_setup") {
    // The owner's click on the page's setup notice: the onboarding turn goes into THIS session,
    // once per project (startSetup); every page of the project is told, so each hides its notice.
    // Like user_input it queues behind a running turn rather than being refused while busy.
    // An ended session's inbox is closed: nothing is marked and nothing sent, so the page keeps
    // its button. A click on a notice whose setup another page already started gets the answer
    // alone (no second turn, no broadcast), so its button does not stay disabled.
    /** @type {import("../../lib/types.js").SetupStartedMsg} */
    const started = { type: "setup_started" };
    if (inbox.closed) return;
    if (startSetup(inbox.push, { chat: /** @type {{ id?: string | null }} */ (holder) })) {
      for (const ls of liveSessions()) ls.send(started);
    } else if (setupStarted()) {
      send(started);
    }
  } else if (handleBoardMessage(msg, send, inbox, holder.id)) {
    // A board mutation (task status/removal, or a promotion approve/reject) —
    // handled and rebroadcast inside the helper.
  } else {
    handleControlMessage(msg, { send, inbox, session });
  }
}
