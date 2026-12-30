// One row of the tasks board. What it shows comes from rowView (tasks-view.js; a board question's
// title, why now, findings and note from card-rules.js cardParts, #230); the clicks use
// task-rules.js. The board passes row classes (fading, answering), a tick class (struck) and an
// answer box (children, drawn after the note) without the row knowing them; a new `tickKey` remounts
// the tick so its CSS stamp animation plays again.
import { NEXT_STATUS, TICK, removeClick } from "./task-rules.js";
import { rowView } from "./tasks-view.js";

/** @typedef {import("../../../../lib/types.js").Task} Task */

/** The pin's tip on a task or to-do (#327), or "" on a row that takes no pin: a goal, a question, a
 * flow, a row waiting for the next issue. @param {Task} t @returns {string} */
const pinOf = (t) =>
  t.kind || t.nextIssue
    ? ""
    : t.persistent
      ? "persistent: every session sees it; click to give it back to its session"
      : "make persistent: every session sees it";

/**
 * @param {{
 *   task: Task,
 *   send: (msg: object) => void,
 *   others?: ReadonlySet<string>,
 *   extraClasses?: readonly string[],
 *   tickClass?: string,
 *   tickKey?: number,
 *   children?: import("react").ReactNode,
 *   after?: import("react").ReactNode,
 * }} props `after`: drawn after the slice marks (a flow row's agent tasks, #305)
 */
export default function TaskRow({
  task,
  send,
  others,
  extraClasses = [],
  tickClass = "",
  tickKey = 0,
  children,
  after,
}) {
  // `others`: the project's other live sessions; a goal of one of them is marked (#271, ownerStamp).
  const view = rowView(task, TICK, NEXT_STATUS, others);
  const { owner, tick } = view;
  const pin = pinOf(task);
  // A row with a pin takes a fourth grid column for it (#338, tasks-board.css .has-pin).
  const classes = ["task-row", ...view.classes, ...extraClasses, ...(pin ? ["has-pin"] : [])];
  const style = owner.color
    ? /** @type {import("react").CSSProperties} */ ({ "--agent-color": owner.color })
    : undefined;
  return (
    <div className={classes.join(" ")} data-status={task.status} style={style}>
      {tick ? (
        <button
          key={tickKey}
          className={tickClass ? `task-tick ${tickClass}` : "task-tick"}
          title={tick.title}
          onClick={() => {
            send({ type: "task_update", op: "update", id: task.id, status: tick.next });
          }}
        >
          {tick.glyph}
        </button>
      ) : (
        <span className="task-tick-slot" />
      )}
      <div className="task-body">
        <div className="task-title-row">
          <span className={owner.className} title={owner.title}>
            {owner.sigil !== null && <span className="owner-sigil">{owner.sigil}</span>}
            <span className="owner-label">{owner.label}</span>
          </span>
          <span className="task-title">{view.title}</span>
        </div>
        {view.question?.why ? <div className="task-note task-why">{view.question.why}</div> : null}
        {view.question?.findings ? (
          // The chat card's findings style (BoardAskCard.css): line breaks kept, scrolled when long.
          <pre className="board-ask-findings">{view.question.findings}</pre>
        ) : null}
        <div className="task-note" style={view.note ? undefined : { display: "none" }}>
          {view.note ?? ""}
        </div>
        {children}
        {view.slices.length > 0 && (
          <ul className="task-slices">
            {view.slices.map((s) => (
              <li key={s.n} className={s.className} title={s.tip}>
                <span className="task-slice-mark">{s.mark}</span>
                <span className="task-slice-n">{`${s.n}.`}</span>
                <span className="task-slice-title">{s.title}</span>
              </li>
            ))}
          </ul>
        )}
        {after}
      </div>
      {pin && (
        // The owner's pin (#327): a persistent task is in every session's list; a second click
        // gives it back to its session.
        <button
          className={task.persistent ? "task-pin pinned" : "task-pin"}
          title={pin}
          aria-pressed={task.persistent === true}
          onClick={() => {
            send({ type: "task_update", op: "update", id: task.id, persistent: !task.persistent });
          }}
        >
          {task.persistent ? "◆" : "◇"}
        </button>
      )}
      <button
        className="task-remove"
        title="remove task"
        onClick={() => {
          removeClick(task, (text) => window.confirm(text), send);
        }}
      >
        ×
      </button>
    </div>
  );
}
