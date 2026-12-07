// The project page's side panel, `aside.sidebar`: Session
// (features/sessions/) and Tasks (features/tasks/) and the tabbed section
// (features/project/MoreSection.jsx), with Paid agents (features/agents-portal/) between.
import PaidAgents from "../../features/agents-portal/PaidAgents.jsx";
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
      <PaidAgents />
      <MoreSection send={send} />
    </aside>
  );
}
