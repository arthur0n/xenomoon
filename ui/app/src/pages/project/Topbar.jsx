// The project page's top bar with: side panel toggle,
// brand, project chip, then approvals, autonomous and pulse pills, the owner's switches (own guard),
// usage, mode select, session status, the settings button (the Settings window mounts here, in its
// own guard) and activity toggle; `send` reaches the two pills and the switches. The tab title follows the project.
import { useEffect, useState } from "react";
import { WindowGuard } from "../../components/WindowGuard.jsx";
import { chipPath, homePath, pageTitle } from "../../features/project/header-text.js";
import { PANELS, panelButton } from "../../core/panel-prefs.js";
import { useProject } from "../../core/project-info.js";
import { appStore, useStore } from "../../core/store.js";
import { modals } from "../../core/modals.js";
import ApprovalsPill from "../../features/approvals/ApprovalsPill.jsx";
import AutonomousPill from "../../features/autonomous/AutonomousPill.jsx";
import PulsePill from "../../features/autonomous/PulsePill.jsx";
import ModeSelect from "../../features/sessions/ModeSelect.jsx";
import OwnerRules from "../../features/sessions/OwnerRules.jsx";
import SettingsModal, { settingsFrame } from "../../features/settings/SettingsModal.jsx";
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

/** "stuck since HH:MM" while this project's status (/api/status/stream, #130) is stuck; else nothing.
 * The page's one status stream: each message's live session keys also go into the store (#271,
 * the board's "other session" mark). */
export function StuckNote() {
  const [status, setStatus] = useState(/** @type {{ state?: string, since?: string }} */ ({}));
  useEffect(() => {
    if (typeof EventSource === "undefined") return undefined;
    const es = new EventSource("/api/status/stream");
    es.onmessage = (e) => {
      const data = /** @type {unknown} */ (JSON.parse(String(e.data)));
      setStatus(/** @type {{ state?: string, since?: string }} */ (data));
      appStore.markLiveSessions(data);
    };
    return () => {
      es.close();
    };
  }, []);
  return status.state === "stuck" ? (
    <span className="usage">{stuckLabel(status.since)}</span>
  ) : null;
}

/** A gear, drawn in the button's text colour (1.5px stroke). */
const GEAR = (
  <svg
    className="topbar-icon"
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <circle cx="12" cy="12" r="3" />
    <path d="M18.74 9.46L21.27 9.93V14.07L18.74 14.54L18.56 14.97L20.02 17.09L17.09 20.02L14.97 18.56L14.54 18.74L14.07 21.27H9.93L9.46 18.74L9.03 18.56L6.91 20.02L3.98 17.09L5.44 14.97L5.26 14.54L2.73 14.07V9.93L5.26 9.46L5.44 9.03L3.98 6.91L6.91 3.98L9.03 5.44L9.46 5.26L9.93 2.73H14.07L14.54 5.26L14.97 5.44L17.09 3.98L20.02 6.91L18.56 9.03Z" />
  </svg>
);

/** The gear button that opens the Settings window (external agents, skills, tokens). */
function SettingsButton() {
  return (
    <button
      className="icon-btn"
      id="settings-btn"
      type="button"
      title="Settings — external agents, skills, tokens"
      aria-label="Open settings"
      onClick={() => {
        modals.open("settings");
      }}
    >
      {GEAR}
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
        <OwnerRules send={send} />
        <Usage />
        <ModeSelect send={send} />
        <SessionStatus />
        <StuckNote />
        <SettingsButton />
        <WindowGuard name="settings" part="Settings window" frame={settingsFrame}>
          <SettingsModal />
        </WindowGuard>
        <PanelToggle name="activity" collapsed={panels.activity} onToggle={onToggleActivity} />
      </div>
    </header>
  );
}
