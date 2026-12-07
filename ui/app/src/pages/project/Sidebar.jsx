// The project page's side panel, `aside.sidebar` of ui/index.html:104-212. Only the Tasks section is
// built so far (index.html:145-154), its inside the task board of ui/app/src/features/tasks/;
// Session, Paid agents and the tabbed section come later.
import TasksPanel from "../../features/tasks/TasksPanel.jsx";

/** @param {{ send: (msg: object) => void }} props */
export default function Sidebar({ send }) {
  return (
    <aside className="sidebar">
      <section className="rail-section rail-tasks">
        <TasksPanel send={send} />
      </section>
    </aside>
  );
}
