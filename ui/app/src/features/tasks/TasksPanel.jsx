// The inside of the Tasks section: the head with the live count and the board (`rail-tasks`). The
// list rule is boardList (tasks-view.js); useRetire drives the done-task fade; BoardRow adds the
// per-row state of the board (the tick stamp, the answering mark, the answer box).
import { useEffect, useMemo, useState } from "react";
import { appStore, useStore } from "../../core/store.js";
import { boardAskSettled, boardAskStamp } from "../approvals/card-rules.js";
import { NEXT_STATUS, TICK } from "./task-rules.js";
import TaskAnswer from "./TaskAnswer.jsx";
import WeeklyCard from "./WeeklyCard.jsx";
import { PartGuard } from "../../components/PartGuard.jsx";
import TaskRow from "./TaskRow.jsx";
import {
  agentsNowLine,
  boardList,
  makeAnswerLatch,
  otherSessions,
  rowKey,
  rowView,
  tickStamps,
  waitingSessions,
} from "./tasks-view.js";
import { useRetire } from "./useRetire.js";

/** @typedef {import("../../../../lib/types.js").Task} Task */
/** @typedef {import("./tasks-view.js").IssueGroup} IssueGroup */

/** The agent tasks of an issue under its flow row, each a BoardRow, then "N agents now" (#305).
 * @param {{ group: IssueGroup, send: (msg: object) => void, fading: ReadonlySet<string>, others?: ReadonlySet<string> }} props */
function IssueAgents({ group, send, fading, others }) {
  const line = agentsNowLine(group.agentsNow);
  return (
    <div className="task-agents">
      {group.tasks.map((t) => (
        <BoardRow key={rowKey(t)} task={t} send={send} fading={fading.has(t.id)} others={others} />
      ))}
      {line && <div className="task-agents-now">{line}</div>}
    </div>
  );
}

/** One row with the state the board keeps per row: the last status seen (the tick
 * stamps when it turns done, updateRow), and the answer sent but not yet confirmed (submitAnswer).
 * `after`: drawn after the row's slice marks (IssueAgents, #305).
 * @param {{ task: Task, send: (msg: object) => void, fading: boolean, others?: ReadonlySet<string>, after?: import("react").ReactNode }} props */
function BoardRow({ task, send, fading, others, after }) {
  const [prevStatus, setPrevStatus] = useState(task.status);
  const [stamps, setStamps] = useState(0);
  const [answering, setAnswering] = useState(false);
  // State adjusted during render from the previous render's value (no effect, StrictMode-safe).
  if (prevStatus !== task.status) {
    setPrevStatus(task.status);
    if (tickStamps(prevStatus, task.status)) setStamps(stamps + 1);
  }
  if (answering && (task.answer || task.status === "done")) setAnswering(false);
  // The latch decides and latches in one call, so two submits in the same tick cannot both pass;
  // `sent` mirrors it for render. A close after the answer went out unlatches an unsettled row, and
  // so does a refresh of the task (its boardAskStamp moved: a re-ask).
  const [latch] = useState(makeAnswerLatch);
  const [sent, setSent] = useState(false);
  const open = useStore((s) => s.connection.open);
  const settled = boardAskSettled(task);
  const stamp = boardAskStamp(task);
  useEffect(() => {
    if (!latch.onConnection(open, settled)) return;
    setSent(false);
    setAnswering(false);
  }, [latch, open, settled]);
  useEffect(() => {
    if (!latch.onTask(stamp, settled)) return;
    setSent(false);
    setAnswering(false);
  }, [latch, stamp, settled]);
  // The server refused the answer (`task_refused`, e.g. under the pause, #327): the card is still
  // open, so the row gives its controls back.
  const refusals = useStore((s) => s.taskRefusals[task.id] ?? 0);
  const [seenRefusals, setSeenRefusals] = useState(refusals);
  if (seenRefusals !== refusals) {
    setSeenRefusals(refusals);
    latch.release();
    setSent(false);
    setAnswering(false);
  }
  const question = task.kind === "question" ? rowView(task, TICK, NEXT_STATUS).question : null;
  /** Typed words go out with `typed: true`: Other (#288), which closes the card.
   * @param {string} answer @param {boolean} typed */
  const submit = (answer, typed) => {
    const text = latch.take(answer, appStore.getState().connection.open, stamp);
    if (text === null) return;
    send({
      type: "task_update",
      op: "update",
      id: task.id,
      answer: text,
      ...(typed ? { typed } : {}),
    });
    setAnswering(true);
    setSent(true);
  };
  const extra = [];
  if (fading) extra.push("fading");
  if (answering) extra.push("answering");
  return (
    <TaskRow
      task={task}
      send={send}
      others={others}
      extraClasses={extra}
      tickClass={stamps > 0 ? "struck" : ""}
      tickKey={stamps}
      after={after}
    >
      {task.weekly ? (
        // The weekly card (#326): tick boxes and one button, in its own guard.
        <PartGuard part="weekly card">
          <WeeklyCard
            weekly={task.weekly}
            {...(task.answer != null ? { answer: task.answer } : {})}
            onAnswer={submit}
            disabled={sent}
          />
        </PartGuard>
      ) : (
        question && <TaskAnswer question={question} onAnswer={submit} disabled={sent} />
      )}
    </TaskRow>
  );
}

/** The lines of the other sessions that wait on a card in their chat (#327), each with an Open
 * link to that session's page; the owner answers there.
 * @param {{ rows: Array<{ key: string, text: string, href: string }> }} props */
export function WaitingSessions({ rows }) {
  if (!rows.length) return null;
  return (
    <div className="tasks-waiting">
      {rows.map((r) => (
        <div className="tasks-waiting-row" key={r.key}>
          <span className="tasks-waiting-text">Another session waits: {r.text}</span>
          <a className="tasks-waiting-open" href={r.href}>
            Open
          </a>
        </div>
      ))}
    </div>
  );
}

/** The board of this page's session (#327, tasks-view.js boardList): `others`, the project's other
 * live sessions by SDK id (the Topbar's status stream puts them in the store), `me` this page's
 * session's id. Above it, a line for each other session that waits on a card.
 * @param {{ send: (msg: object) => void }} props */
export default function TasksPanel({ send }) {
  const tasks = useStore((s) => s.tasks);
  const liveRows = useStore((s) => s.liveRows);
  const ownKey = useStore((s) => s.session.key);
  const me = useStore((s) => s.session.id ?? null);
  const others = useMemo(
    () =>
      otherSessions(
        liveRows.map((r) => r.id),
        me,
      ),
    [liveRows, me],
  );
  const waiting = useMemo(() => waitingSessions(liveRows, ownKey), [liveRows, ownKey]);
  const { dismissed, fading } = useRetire(tasks);
  const { visible, live, groups } = useMemo(() => boardList(tasks, dismissed, others, me), [tasks, dismissed, others, me]); // prettier-ignore
  return (
    <>
      <div className="side-head">
        <span className="side-label">Tasks</span>
        <span className="badge" id="tasks-badge">
          {String(live)}
        </span>
      </div>
      <div className="rail-body">
        <PartGuard part="waiting sessions">
          <WaitingSessions rows={waiting} />
        </PartGuard>
        <div id="tasks-list">
          {visible.map((t) => {
            const group = groups.get(t.id);
            return (
              <BoardRow
                key={rowKey(t)}
                task={t}
                send={send}
                fading={fading.has(t.id)}
                others={others}
                after={
                  group && <IssueAgents group={group} send={send} fading={fading} others={others} />
                }
              />
            );
          })}
        </div>
        <div
          className="tree-empty"
          id="tasks-empty"
          style={visible.length ? { display: "none" } : undefined}
        >
          the bench is clear
        </div>
      </div>
    </>
  );
}
