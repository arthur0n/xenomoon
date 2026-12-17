// The project page's side panel, `aside.sidebar`: Session (features/sessions/), Tasks
// (features/tasks/) and the tabbed section (features/project/MoreSection.jsx: Promote, Agents).
import MoreSection from "../../features/project/MoreSection.jsx";
import SessionSection from "../../features/sessions/SessionSection.jsx";
import TasksPanel from "../../features/tasks/TasksPanel.jsx";

/** @param {{ send: (msg: object) => void }} props */
export default function Sidebar({ send }) {
  return (
    <aside className="sidebar">
      <SessionSection send={send} />
      <section className="rail-section rail-tasks">
        <TasksPanel send={send} />
      </section>
      <MoreSection send={send} />
    </aside>
  );
}
