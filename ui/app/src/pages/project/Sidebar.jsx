// The project page's side panel, `aside.sidebar` of ui/index.html:104-212. Built so far: Session
// (index.html:107-142, ui/app/src/features/sessions/) and Tasks (index.html:145-154,
// ui/app/src/features/tasks/) and the tabbed section (index.html:171-211, ui/app/src/features/
// project/MoreSection.jsx), with Paid agents (index.html:159-167, features/agents-portal/) between.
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
