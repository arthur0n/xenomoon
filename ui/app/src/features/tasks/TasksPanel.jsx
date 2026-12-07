// The inside of the Tasks section: the head with the live count and the board, the same elements
// and ids as ui/index.html `rail-tasks` and render() in ui/client/features/tasks/tasks.js. The list
// rule is boardList (tasks-view.js); useRetire drives the done-task fade; BoardRow adds the
// per-row state of the old board (the tick stamp, the answering mark, the answer box).
import { useEffect, useMemo, useState } from "react";
import { appStore, useStore } from "../../core/store.js";
import { NEXT_STATUS, TICK } from "../../../../client/features/tasks/task-rules.js";
import TaskAnswer from "./TaskAnswer.jsx";
import TaskRow from "./TaskRow.jsx";
import { boardList, makeAnswerLatch, rowKey, rowView, tickStamps } from "./tasks-view.js";
import { useRetire } from "./useRetire.js";

/** @typedef {import("../../../../lib/types.js").Task} Task */

/** One row with the state the old board kept on its DOM node: the last status seen (the tick
 * stamps when it turns done, updateRow), and the answer sent but not yet confirmed (submitAnswer).
 * @param {{ task: Task, send: (msg: object) => void, fading: boolean }} props */
function BoardRow({ task, send, fading }) {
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
  // `sent` mirrors it for render. A close after the answer went out unlatches an unsettled row.
  const [latch] = useState(makeAnswerLatch);
  const [sent, setSent] = useState(false);
  const open = useStore((s) => s.connection.open);
  const settled = Boolean(task.answer) || task.status === "done";
  useEffect(() => {
    if (!latch.onConnection(open, settled)) return;
    setSent(false);
    setAnswering(false);
  }, [latch, open, settled]);
  const question = task.kind === "question" ? rowView(task, TICK, NEXT_STATUS).question : null;
  /** @param {string} answer */
  const submit = (answer) => {
    const text = latch.take(answer, appStore.getState().connection.open);
    if (text === null) return;
    send({ type: "task_update", op: "update", id: task.id, answer: text });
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
      extraClasses={extra}
      tickClass={stamps > 0 ? "struck" : ""}
      tickKey={stamps}
    >
      {question && <TaskAnswer question={question} onAnswer={submit} disabled={sent} />}
    </TaskRow>
  );
}

/** @param {{ send: (msg: object) => void }} props */
export default function TasksPanel({ send }) {
  const tasks = useStore((s) => s.tasks);
  const { dismissed, fading } = useRetire(tasks);
  const { visible, live } = useMemo(() => boardList(tasks, dismissed), [tasks, dismissed]);
  return (
    <>
      <div className="side-head">
        <span className="side-label">Tasks</span>
        <span className="badge" id="tasks-badge">
          {String(live)}
        </span>
      </div>
      <div className="rail-body">
        <div id="tasks-list">
          {visible.map((t) => (
            <BoardRow key={rowKey(t)} task={t} send={send} fading={fading.has(t.id)} />
          ))}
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
