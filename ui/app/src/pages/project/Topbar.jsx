// The project page's top bar with: side panel toggle,
// brand, project chip, then approvals, autonomous and pulse pills, usage, mode select, session status, the 🧩
// skills and ⚙ settings buttons (both windows mount here, each in its own guard) and activity toggle;
// `send` reaches the two pills. The tab title follows the project.
import { useEffect, useState } from "react";
import { WindowGuard } from "../../components/WindowGuard.jsx";
import { chipPath, homePath, pageTitle } from "../../features/project/header-text.js";
import { PANELS, panelButton } from "../../core/panel-prefs.js";
import { useProject } from "../../core/project-info.js";
import { useStore } from "../../core/store.js";
import { modals } from "../../core/modals.js";
import SettingsModal, { settingsFrame } from "../../features/agents-portal/SettingsModal.jsx";
import ApprovalsPill from "../../features/approvals/ApprovalsPill.jsx";
import AutonomousPill from "../../features/autonomous/AutonomousPill.jsx";
import PulsePill from "../../features/autonomous/PulsePill.jsx";
import ModeSelect from "../../features/sessions/ModeSelect.jsx";
import { SkillsButton, SkillsModal, skillsFrame } from "../../features/settings/SkillsModal.jsx";
import { topbarModelText, usageText } from "../../features/sessions/status-view.js";
import { stuckLabel } from "../../core/format.js";

const MARK = new URL("../../../../assets/mark.webp", import.meta.url).href;

/** The XenomoonForge mark and word; `busy` while the hive works. */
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

/** Project name and path: "—" and no path until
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

/** Session consumption: empty until something was spent. */
function Usage() {
  const usage = useStore((s) => s.usage);
  const u = usageText(usage);
  return (
    <span className="usage" id="usage" title={u?.title}>
      {u?.text ?? ""}
    </span>
  );
}

/** The connection dot and model name: the dot pulses while the socket is open; "disconnected"
 * only after the socket was open once. */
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

/** "stuck since HH:MM" while this project's status (/api/status/stream, #130) is stuck; else nothing. */
function StuckNote() {
  const [status, setStatus] = useState(/** @type {{ state?: string, since?: string }} */ ({}));
  useEffect(() => {
    if (typeof EventSource === "undefined") return undefined;
    const es = new EventSource("/api/status/stream");
    es.onmessage = (e) => {
      const data = /** @type {unknown} */ (JSON.parse(String(e.data)));
      setStatus(/** @type {{ state?: string, since?: string }} */ (data));
    };
    return () => {
      es.close();
    };
  }, []);
  return status.state === "stuck" ? (
    <span className="usage">{stuckLabel(status.since)}</span>
  ) : null;
}

/** The ⚙ button that opens the Settings window. */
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

/** A topbar panel toggle.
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
        <StuckNote />
        <SkillsButton />
        <SettingsButton />
        <WindowGuard name="settings" part="Settings window" frame={settingsFrame}>
          <SettingsModal />
        </WindowGuard>
        <WindowGuard name="skills" part="Skills window" frame={skillsFrame}>
          <SkillsModal />
        </WindowGuard>
        <PanelToggle name="activity" collapsed={panels.activity} onToggle={onToggleActivity} />
      </div>
    </header>
  );
}
