// Pure rules of the tasks board, (rows, the retire machinery, owner chip, slices,
// answer box). Plain data in, plain data out:
// the React board drives the timers and draws; the tick glyph and next-status tables come in as
// arguments (they live in task-rules.js).
import { agentColor, agentInitial, agentLabel, agentRole } from "../../core/agents.js";
import { isSetupPreset } from "../../../../lib/question-preset.js";
import { answerShown, cardParts } from "../approvals/card-rules.js";
import { isAsyncTodo } from "../../../../lib/async-todo.js";
import { flowIssueOf, isOpenFlow } from "../../../../lib/flow-key.js";
import { parseIssueRef } from "../../../../lib/issue-ref.js";
import { pageShows } from "../../../../lib/task-reach.js";

/** @typedef {import("../../../../lib/types.js").Task} Task */
/** @typedef {Readonly<Record<string, string>>} StatusTable */

/** How long a done task stays on the board before its fade starts. */
export const FADE_AFTER_MS = 5000;
/** The fade itself; must match the `.task-row.fading` CSS transition in features/tasks/tasks-board.css. */
export const FADE_MS = 420;

/** The SDK ids of the project's other live sessions, as the page knows them (the board names a
 * session by its id, #327). @typedef {ReadonlySet<string>} OtherSessions */

/** The project's other live sessions: every live id (the status stream's, store.js liveRows) but
 * this page's own. Before the stream's first message, or with one session, none.
 * @param {readonly (string | null)[]} liveIds @param {string | null | undefined} own
 * @returns {OtherSessions} */
export const otherSessions = (liveIds, own) =>
  new Set(/** @type {string[]} */ (liveIds.filter((k) => k && k !== own)));

/** One line per other live session that waits on a card in its chat (#327): its card's text and
 * where Open goes (that session's page, by its key). The owner answers there.
 * @param {readonly import("../../core/state.js").LiveRow[]} rows @param {string | undefined} ownKey
 * @returns {Array<{ key: string, text: string, href: string }>} */
export const waitingSessions = (rows, ownKey) =>
  rows.flatMap((r) =>
    r.key !== ownKey && r.waiting
      ? [{ key: r.key, text: r.waiting, href: `?session=${encodeURIComponent(r.key)}` }]
      : [],
  );

/** A goal another live session set (#271): its `session` is one of `others`. The server's rule: a
 * goal with no session, or whose session is gone, is the shared one, so it is not marked.
 * @param {Task} t @param {OtherSessions} [others] */
export const otherSessionGoal = (t, others) =>
  t.kind === "objective" && !!t.session && !!others?.has(t.session);

/** This page's goal or the shared one, pinned first. @param {Task} t @param {OtherSessions} [others] */
const pinned = (t, others) => t.kind === "objective" && !otherSessionGoal(t, others);

/** The agent tasks drawn under one issue's flow row (#305), in board order, and `agentsNow`: the
 * agents with an open task among them.
 * @typedef {{ tasks: Task[], agentsNow: number }} IssueGroup */

/** The board key of an agent task's issue (#305): a plain agent task (no kind) that names one.
 * @param {Task} t @returns {string | undefined} */
const agentTaskIssue = (t) =>
  t.owner === "agent" && !t.kind && t.issue != null ? parseIssueRef(t.issue)?.key : undefined;

/** The agent tasks of each shown open flow row, keyed by the flow row's id (#305). An agent task
 * whose issue has no shown open flow row is in no group: it stays a row of its own.
 * @param {readonly Task[]} shown @returns {Map<string, IssueGroup>} */
export function issueGroups(shown) {
  /** @type {Map<string, string>} issue key → flow row id */
  const rows = new Map();
  for (const t of shown) {
    const key = isOpenFlow(t) ? flowIssueOf(t) : undefined;
    if (key && !rows.has(key)) rows.set(key, t.id);
  }
  /** @type {Map<string, Task[]>} */
  const found = new Map();
  for (const t of shown) {
    const key = agentTaskIssue(t);
    const row = key ? rows.get(key) : undefined;
    if (row) found.set(row, [...(found.get(row) ?? []), t]);
  }
  /** @type {Map<string, IssueGroup>} */
  const groups = new Map();
  for (const [row, tasks] of found) groups.set(row, { tasks, agentsNow: agentsNow(tasks) });
  return groups;
}

/** The agents with an open task in `tasks`: each helper by its own id (#262), else by its label.
 * @param {readonly Task[]} tasks @returns {number} */
export const agentsNow = (tasks) =>
  new Set(tasks.filter((t) => t.status !== "done").map((t) => t.agentId ?? t.agent ?? "")).size;

/** The line under an issue's agent tasks (#305): "1 agent now", "2 agents now"; null for none.
 * @param {number} n @returns {string | null} */
export const agentsNowLine = (n) => (n > 0 ? `${n} agent${n === 1 ? "" : "s"} now` : null);

/** The tasks shown, this session's objective pinned first (another session's shows in its place,
 * unpinned, #271) and the rest in the given order (a stable sort),
 * and the live count (shown and not done) for the section badge. A setup question (#151) is kept
 * in the store as the record its answer is written to, but shows only as the chat card: never on
 * the board, never in the count. A how-far or ordinary question still shows. An agent task of an
 * issue with a shown open flow row is drawn under that row (`groups`, issueGroups, #305), not in
 * `visible`; it still counts.
 * Only what this page's session `me` may see is shown (#327, ui/lib/task-reach.js pageShows): its
 * own tasks and goal, the shared ones, the issues no other open session holds, and every open card
 * and to-do of any session; no `me` (before the SDK names the session): every task.
 * @param {readonly Task[]} tasks @param {ReadonlySet<string>} dismissed
 * @param {OtherSessions} [others] the project's other live sessions
 * @param {string | null} [me] this page's session's SDK id
 * @returns {{ visible: Task[], live: number, groups: Map<string, IssueGroup> }} */
export function boardList(tasks, dismissed, others, me) {
  const isOpen = (/** @type {string} */ id) => id === me || !!others?.has(id);
  const shown = tasks
    .filter((t) => pageShows(t, me, isOpen))
    .filter((t) => !dismissed.has(t.id) && !isSetupPreset(t.preset))
    .sort((a, b) => Number(pinned(b, others)) - Number(pinned(a, others)));
  const groups = issueGroups(shown);
  const under = new Set([...groups.values()].flatMap((g) => g.tasks.map((t) => t.id)));
  const visible = shown.filter((t) => !under.has(t.id));
  return { visible, live: shown.filter((t) => t.status !== "done").length, groups };
}

/** One retire step on a new snapshot. `revive`: every task not done — leave the dismissed set and
 * cancel its countdown (a reused id or a toggled-back task paints again). `arm`: the shown done
 * tasks that need a countdown (the caller keeps one timer per id).
 * @param {readonly Task[]} tasks @param {ReadonlySet<string>} dismissed
 * @returns {{ revive: string[], arm: string[] }} */
export function retireStep(tasks, dismissed) {
  const revive = tasks.filter((t) => t.status !== "done").map((t) => t.id);
  const arm = tasks.filter((t) => t.status === "done" && !dismissed.has(t.id)).map((t) => t.id);
  return { revive, arm };
}

/** The React key of a board row: the id plus its `created` stamp (set once when the server makes the
 * task), so a new task under a reused id is a new row with fresh state; the id alone when absent.
 * @param {Task} t @returns {string} */
export const rowKey = (t) => (t.created ? `${t.id}@${t.created}` : t.id);

/**
 * @typedef {object} AnswerLatch
 * @property {(answer: string, open: boolean, stamp?: string | null) => string | null} take - the
 *   trimmed text the first time (and latches in the same call, keeping the task's stamp); null
 *   when blank (no latch) or already taken
 * @property {(open: boolean, settled: boolean) => boolean} onConnection - feed every connection
 *   state; true when it released the latch
 * @property {(stamp: string | null, settled: boolean) => boolean} onTask - feed every task
 *   snapshot's stamp; true when it released the latch
 * @property {() => void} release
 * @property {() => boolean} taken
 */

/** One row's answer latch. Release rule: a close releases it only when the answer was on the wire
 * (taken while open, or flushed from the outbox by a later open) and the task is not settled
 * (no answer, not done). A take while closed stays latched until an open has flushed it. The
 * server's answer releases it too: an unsettled task whose stamp (card-rules.js boardAskStamp) is
 * no longer the one taken with the answer was refreshed (a re-ask), so the row
 * may answer again.
 * @returns {AnswerLatch} */
export function makeAnswerLatch() {
  let held = false;
  let onWire = false;
  /** @type {string | null} */
  let takenAt = null;
  return {
    take(answer, open, stamp = null) {
      const text = answer.trim();
      if (held || !text) return null;
      held = true;
      onWire = open;
      takenAt = stamp;
      return text;
    },
    onTask(stamp, settled) {
      if (!held || settled || stamp === takenAt) return false;
      held = false;
      onWire = false;
      return true;
    },
    onConnection(open, settled) {
      if (!held) return false;
      if (open) {
        onWire = true; // sent directly, or flushed by connection.js right after markOpen
        return false;
      }
      if (!onWire || settled) return false;
      held = false;
      onWire = false;
      return true;
    },
    release() {
      held = false;
      onWire = false;
    },
    taken: () => held,
  };
}

/** True when the tick stamps in: the row's status flips to done from a known status that was not
 * done (never on first load or a re-render). @param {string | undefined} prevStatus @param {string} status */
export const tickStamps = (prevStatus, status) =>
  status === "done" && Boolean(prevStatus) && prevStatus !== "done";

/** @typedef {{ className: string, title: string, sigil: string | null, label: string, color: string | null }} OwnerStamp */

/** The owner stamp: flow → plain "Flow"; agent → sigil + role tinted by its color when the creator
 * is known, else a generic "A"/"Agent"; user → "Objective" ("Objective · other session" for
 * another session's goal, #271), "ASYNC TODO" (an owner to-do, #216) or "You" (a question).
 * @param {Task} t @param {OtherSessions} [others] @returns {OwnerStamp} */
export function ownerStamp(t, others) {
  if (t.kind === "flow")
    return {
      className: "owner-chip owner-flow",
      title: "",
      sigil: null,
      label: "Flow",
      color: null,
    };
  if (t.owner === "agent") {
    const agent = t.agent;
    if (!agent)
      return {
        className: "owner-chip owner-agent",
        title: "",
        sigil: "A",
        label: "Agent",
        color: null,
      };
    return {
      className: "owner-chip owner-agent identified",
      title: agentLabel(agent),
      sigil: agentInitial(agent),
      label: agentRole(agent),
      color: agentColor(agent),
    };
  }
  const goal = otherSessionGoal(t, others) ? "Objective · other session" : "Objective";
  const label = t.kind === "objective" ? goal : isAsyncTodo(t) ? "ASYNC TODO" : "You";
  return { className: "owner-chip owner-user", title: "", sigil: null, label, color: null };
}

/** @typedef {{ n: number, title: string, mark: string, className: string, tip: string }} SliceView */

/** A flow row's approved Design slices sorted by n; empty for any other row. @param {Task} t
 * @returns {SliceView[]} */
export function sliceViews(t) {
  const slices = t.kind === "flow" ? (t.flow?.design?.slices ?? []) : [];
  return [...slices]
    .sort((a, b) => a.n - b.n)
    .map((s) => ({
      n: s.n,
      title: s.title,
      mark: s.done ? "✓" : "○",
      className: `task-slice ${s.done ? "slice-done" : "slice-open"}`,
      tip: `Slice ${s.n}: ${s.done ? "finished" : "open"}`,
    }));
}

/**
 * @typedef {object} RowView
 * @property {string[]} classes - row classes besides `task-row`
 * @property {{ glyph: string, title: string, next: string } | null} tick - null: a flow row (empty slot)
 * @property {OwnerStamp} owner
 * @property {string} title
 * @property {string | null} note
 * @property {SliceView[]} slices
 * @property {QuestionView | null} question
 */
/** A board question's part of a row (#230, cardParts): its options with their meanings, why it
 * is asked now, its findings, the fixed line on the typed answer, and the answer once given.
 * @typedef {{ options: import("../approvals/card-rules.js").ShownOption[], why?: string | null, findings?: string | null, typedLine?: string, answered: string | null }} QuestionView
 */

/** What one row shows. `tickTable`/`nextStatus` are task-rules.js TICK and NEXT_STATUS.
 * @param {Task} t @param {StatusTable} tickTable @param {StatusTable} nextStatus
 * @param {OtherSessions} [others] the project's other live sessions (ownerStamp) @returns {RowView} */
export function rowView(t, tickTable, nextStatus, others) {
  const owner = ownerStamp(t, others);
  const classes = [`status-${t.status}`, `owner-${t.owner}`];
  if (t.kind === "objective") classes.push("kind-objective");
  if (t.kind === "flow") classes.push("kind-flow");
  if (t.kind !== "flow" && t.owner === "agent" && t.agent) classes.push("identified");
  const next = nextStatus[t.status] ?? "pending";
  // A board question draws the one view the chat card draws (#230, card-rules.js cardParts).
  const parts = cardParts(t);
  return {
    classes,
    tick:
      t.kind === "flow" ? null : { glyph: tickTable[t.status] ?? "○", title: `mark ${next}`, next },
    owner,
    title: parts.title,
    note: parts.note,
    slices: sliceViews(t),
    question:
      t.kind === "question"
        ? {
            options: parts.options,
            why: parts.why,
            findings: parts.findings,
            typedLine: parts.typedLine,
            answered: answerShown(t) ? `✓ ${answerShown(t)}` : null,
          }
        : null,
  };
}
