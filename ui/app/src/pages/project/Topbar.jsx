// The project page's top bar with the ids and classes of ui/index.html:19-101: side panel toggle,
// brand, project chip, then approvals, autonomous and pulse pills, usage, mode select, session status, the 🧩
// skills and ⚙ settings buttons (both windows mount here) and activity toggle; `send` reaches the two
// pills. The tab title follows the project as loadState (project-tree.js:275-288) sets it.
import { useEffect, useState } from "react";
import { chipPath, homePath, pageTitle } from "../../../../client/features/project/header-text.js";
import { PANELS, panelButton } from "../../core/panel-prefs.js";
import { useProject } from "../../core/project-info.js";
import { useStore } from "../../core/store.js";
import { modals } from "../../core/modals.js";
import SettingsModal from "../../features/agents-portal/SettingsModal.jsx";
import ApprovalsPill from "../../features/approvals/ApprovalsPill.jsx";
import AutonomousPill from "../../features/autonomous/AutonomousPill.jsx";
import PulsePill from "../../features/autonomous/PulsePill.jsx";
import ModeSelect from "../../features/sessions/ModeSelect.jsx";
import { SkillsButton, SkillsModal } from "../../features/settings/SkillsModal.jsx";
import { topbarModelText, usageText } from "../../features/sessions/status-view.js";

const MARK = new URL("../../../../assets/mark.webp", import.meta.url).href;

/** The XenomoonForge mark and word (index.html:30-33); `busy` while the hive works (statusbar.js:108). */
function Brand() {
  const busy = useStore((s) => s.busy);
  return (
    <div className={busy ? "brand busy" : "brand"}>
      <img className="brand-mark" src={MARK} alt="" width="26" height="26" />
      <span className="brand-word">
        Xenomoon<b>Forge</b>
      </span>
    </div>
  );
}

/** Project name and path (index.html:34-37, project-tree.js:281-285): "—" and no path until
 * /api/state answered; then the tab title follows the project. */
function ProjectChip() {
  const project = useProject();
  useEffect(() => {
    if (project) document.title = pageTitle(project);
  }, [project]);
  return (
    <div className="project-chip">
      <strong id="proj-name">
        {project ? (project.found ? project.name : "no project") : "—"}
      </strong>
      <span className="path" id="proj-path" title={project ? homePath(project.dir) : undefined}>
        {project ? chipPath(project.dir) : ""}
      </span>
    </div>
  );
}

/** Session consumption (index.html:62, statusbar.js:92-104): empty until something was spent. */
function Usage() {
  const usage = useStore((s) => s.usage);
  const u = usageText(usage);
  return (
    <span className="usage" id="usage" title={u?.title}>
      {u?.text ?? ""}
    </span>
  );
}

/** The connection dot and model name (index.html:68-71), painted as statusbar.js:13-19,77-88 does:
 * the dot pulses while the socket is open; "disconnected" only after the socket was open once. */
function SessionStatus() {
  const open = useStore((s) => s.connection.open);
  const model = useStore((s) => s.session.model);
  const [everOpen, setEverOpen] = useState(false);
  if (open && !everOpen) setEverOpen(true);
  return (
    <span className="session-status">
      <span className={open ? "dot pulse" : "dot"} id="conn-dot" />
      <span className="mono" id="model-name">
        {topbarModelText({ open, model, everOpen })}
      </span>
    </span>
  );
}

/** The ⚙ button (index.html:82-88) that opens the Settings window. */
function SettingsButton() {
  return (
    <button
      className="icon-btn"
      id="settings-btn"
      type="button"
      title="Settings — Hermes researcher, Codex reviewer"
      aria-label="Open settings"
      onClick={() => {
        modals.open("settings");
      }}
    >
      ⚙
    </button>
  );
}

const TOGGLE_LABEL = { sidebar: "Toggle side panel", activity: "Toggle activity panel" };

/** A topbar panel toggle (index.html:20-29 and 89-97), painted as resize.js:57-64 does.
 * @param {{ name: import("../../core/panel-prefs.js").PanelName, collapsed: boolean,
 * onToggle: () => void }} props */
function PanelToggle({ name, collapsed, onToggle }) {
  const b = panelButton(name, collapsed);
  return (
    <button
      className="rail-toggle"
      id={PANELS[name].btnId}
      type="button"
      title={b.title}
      aria-label={TOGGLE_LABEL[name]}
      aria-expanded={b.ariaExpanded}
      onClick={onToggle}
    >
      {b.glyph}
    </button>
  );
}

/** @param {{ send: (msg: object) => void, panels: import("../../core/panel-prefs.js").PanelState,
 * onToggleSidebar: () => void, onToggleActivity: () => void }} props */
export default function Topbar({ send, panels, onToggleSidebar, onToggleActivity }) {
  return (
    <header className="topbar">
      <PanelToggle name="sidebar" collapsed={panels.sidebar} onToggle={onToggleSidebar} />
      <Brand />
      <ProjectChip />
      <div className="topbar-right">
        <ApprovalsPill />
        <AutonomousPill send={send} />
        <PulsePill send={send} />
        <Usage />
        <ModeSelect send={send} />
        <SessionStatus />
        <SkillsButton />
        <SettingsButton />
        <SettingsModal />
        <SkillsModal />
        <PanelToggle name="activity" collapsed={panels.activity} onToggle={onToggleActivity} />
      </div>
    </header>
  );
}
