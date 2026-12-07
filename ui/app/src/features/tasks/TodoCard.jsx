// The Plan card of the old page (ui/client/features/tasks/todos.js): the agent's TodoWrite list as a
// progress card in the chat, same structure, id and class names. Pure presentation; ChatList decides
// where it sits and keeps the last non-empty list.

/** @typedef {import("../../../../lib/types.js").Todo} Todo */

/** @param {Todo} todo @returns {string} */
const rowClass = (todo) =>
  "todo" +
  (todo.status === "completed" ? " done" : todo.status === "in_progress" ? " running" : "");

/** @param {{ todos: readonly Todo[] }} props */
export default function TodoCard({ todos }) {
  const done = todos.filter((t) => t.status === "completed").length;
  const pct = todos.length ? (done / todos.length) * 100 : 0;
  return (
    <div className="card" id="todo-card">
      <div className="card-head">
        Plan
        <span className="spacer" />
        <span className="progress-frac">{`${done} / ${todos.length}`}</span>
      </div>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="todo-list">
        {todos.map((t, i) => (
          <div key={i} className={rowClass(t)}>
            <span className="tick">{t.status === "completed" ? "✓" : ""}</span>
            <span>{t.content}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
